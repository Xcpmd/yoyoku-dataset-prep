use crate::error::{AppError, AppResult};
use reqwest::blocking::{Client, Response};
use reqwest::header::{ACCEPT_ENCODING, CONTENT_RANGE, RANGE};
use reqwest::StatusCode;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::{Duration, Instant};

pub fn client() -> AppResult<Client> {
    Client::builder()
        .tls_backend_native()
        .https_only(true)
        .user_agent("Yoyoku-Dataset-Prep/1.0")
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| failure("无法初始化模型下载的网络连接", false))
}

fn failure(message: impl Into<String>, retryable: bool) -> AppError {
    AppError::new("MODEL_DOWNLOAD_FAILED", message).retryable(retryable)
}

fn open_response(client: &Client, url: &str, downloaded: u64) -> AppResult<Response> {
    let mut request = client.get(url).header(ACCEPT_ENCODING, "identity");
    if downloaded > 0 {
        request = request.header(RANGE, format!("bytes={downloaded}-"));
    }
    let response = request.send().map_err(|error| {
        let message = if error.is_timeout() {
            "模型下载连接超时，请检查到 Hugging Face 及其文件服务器的网络连接"
        } else {
            "无法连接 Hugging Face 或其文件服务器，请检查网络和代理设置"
        };
        failure(message, true)
    })?;
    let status = response.status();
    if !matches!(status, StatusCode::OK | StatusCode::PARTIAL_CONTENT) {
        return Err(failure(
            format!("模型文件服务器返回 HTTP {}", status.as_u16()),
            status.is_server_error()
                || matches!(
                    status,
                    StatusCode::TOO_MANY_REQUESTS | StatusCode::REQUEST_TIMEOUT
                ),
        ));
    }
    Ok(response)
}

pub fn file_matches(path: &Path, expected: u64) -> bool {
    path.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() == expected)
}

fn write_response(
    mut response: Response,
    output: &mut std::fs::File,
    expected: u64,
    downloaded: &mut u64,
    progress: &mut impl FnMut(u64),
) -> AppResult<()> {
    if response.status() == StatusCode::PARTIAL_CONTENT {
        let expected_range = format!("bytes {}-{}/{expected}", *downloaded, expected - 1);
        let range = response
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|value| value.to_str().ok());
        if range != Some(expected_range.as_str()) {
            return Err(failure("文件服务器返回了不同的下载范围，请重试", true));
        }
    } else if *downloaded > 0 {
        output
            .set_len(0)
            .and_then(|_| output.seek(SeekFrom::Start(0)))
            .map_err(|error| AppError::io("无法重置模型临时文件", error))?;
        *downloaded = 0;
        progress(0);
    }

    if response
        .content_length()
        .is_some_and(|length| length != expected - *downloaded)
    {
        return Err(failure("模型文件大小与发布版本不一致，请重试", true));
    }

    let mut buffer = vec![0; 128 * 1024];
    let mut last_progress = Instant::now();
    loop {
        let bytes = response
            .read(&mut buffer)
            .map_err(|_| failure("模型文件传输中断，请检查网络后重试", true))?;
        if bytes == 0 {
            break;
        }
        if bytes as u64 > expected - *downloaded {
            return Err(failure("收到的模型文件超过发布版本的大小", false));
        }
        output
            .write_all(&buffer[..bytes])
            .map_err(|error| AppError::io("无法写入模型文件，请检查磁盘空间和写入权限", error))?;
        *downloaded += bytes as u64;
        if last_progress.elapsed() >= Duration::from_millis(350) && *downloaded < expected {
            progress(*downloaded);
            last_progress = Instant::now();
        }
    }
    if *downloaded != expected {
        return Err(failure("模型文件下载不完整，请检查网络后重试", true));
    }
    Ok(())
}

pub fn download_file(
    client: &Client,
    url: &str,
    target: &Path,
    expected: u64,
    mut progress: impl FnMut(u64),
) -> AppResult<()> {
    if file_matches(target, expected) {
        progress(expected);
        return Ok(());
    }

    let directory = target.parent().unwrap_or_else(|| Path::new("."));
    let mut temp = tempfile::Builder::new()
        .prefix(".download-")
        .suffix(".part")
        .tempfile_in(directory)
        .map_err(|error| AppError::io("无法创建模型临时文件", error))?;
    let mut downloaded = 0;
    progress(downloaded);
    for attempt in 0..3 {
        let result = open_response(client, url, downloaded).and_then(|response| {
            write_response(
                response,
                temp.as_file_mut(),
                expected,
                &mut downloaded,
                &mut progress,
            )
        });
        match result {
            Ok(()) => break,
            Err(error)
                if attempt < 2 && error.retryable && error.code == "MODEL_DOWNLOAD_FAILED" =>
            {
                // A transport error can arrive while checking the end of a complete-length response.
                if downloaded == expected {
                    temp.as_file_mut()
                        .set_len(0)
                        .and_then(|_| temp.as_file_mut().seek(SeekFrom::Start(0)))
                        .map_err(|error| AppError::io("无法重置模型临时文件", error))?;
                    downloaded = 0;
                }
                progress(downloaded);
                std::thread::sleep(Duration::from_millis(500 << attempt));
            }
            Err(error) => return Err(error),
        }
    }
    temp.as_file()
        .sync_all()
        .map_err(|error| AppError::io("无法保存模型文件", error))?;
    temp.persist(target)
        .map_err(|error| AppError::io("无法安装模型文件", error.error))?;
    progress(expected);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    fn test_client() -> Client {
        Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap()
    }

    fn serve(responses: &[(&str, &'static str)]) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/model", listener.local_addr().unwrap());
        let responses = responses
            .iter()
            .map(|(range, body)| (range.to_string(), *body))
            .collect::<Vec<_>>();
        let thread = std::thread::spawn(move || {
            for (range, response) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut request_range = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("range:") {
                        request_range = value.trim().to_string();
                    }
                }
                assert_eq!(request_range, range);
                stream.write_all(response.as_bytes()).unwrap();
            }
        });
        (url, thread)
    }

    #[test]
    fn resumes_interrupted_transfer_before_installing() {
        let (url, server) = serve(&[
            ("", "HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nabc"),
            ("bytes=3-", "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 3-5/6\r\nContent-Length: 3\r\nConnection: close\r\n\r\ndef"),
        ]);
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("模型.onnx");
        let mut progress = Vec::new();
        download_file(&test_client(), &url, &target, 6, |bytes| {
            progress.push(bytes)
        })
        .unwrap();
        server.join().unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"abcdef");
        assert_eq!(progress, vec![0, 3, 6]);
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }

    #[test]
    fn wrong_length_does_not_replace_an_existing_file() {
        let response = (
            "",
            "HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc",
        );
        let (url, server) = serve(&[response; 3]);
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("model.onnx");
        std::fs::write(&target, b"old model").unwrap();
        assert!(download_file(&test_client(), &url, &target, 6, |_| {}).is_err());
        server.join().unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"old model");
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }
}
