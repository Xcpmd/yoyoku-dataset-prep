use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::util;
use parking_lot::Mutex;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

static ENVIRONMENT_INSTALL: Mutex<()> = Mutex::new(());
const PYPI: (&str, &str) = ("PyPI", "https://pypi.org/simple");
const MIRRORS: [(&str, &str); 3] = [
    ("清华", "https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple"),
    ("南京大学", "https://mirror.nju.edu.cn/pypi/web/simple"),
    ("阿里云", "https://mirrors.aliyun.com/pypi/simple"),
];
const PACKAGES: &[&str] = &[
    "Pillow", "numpy", "onnxruntime", "torch>=2.6", "torchvision",
    "transformers>=4.49,<4.52", "einops",
];
const CHECK_IMPORTS: &str = "import numpy, onnxruntime, torch, einops; from PIL import Image, ImageCms; from transformers import AutoModelForCausalLM, AutoProcessor";

fn canonical_python(path: &Path) -> Option<PathBuf> {
    if !path.is_file() {
        return None;
    }
    #[cfg(windows)]
    let result = dunce::canonicalize(path);
    #[cfg(not(windows))]
    let result = path.canonicalize();
    result.ok()
}

pub fn discover() -> Vec<String> {
    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        let names = if cfg!(windows) { ["python.exe", "python3.exe"] } else { ["python3", "python"] };
        for folder in std::env::split_paths(&path) {
            if folder.ends_with("WindowsApps") {
                continue;
            }
            candidates.extend(names.iter().map(|name| folder.join(name)));
        }
    }
    if cfg!(windows) {
        if let Ok(output) = util::hidden_command("py").args(["-0p"])
            .stdin(Stdio::null()).output()
        {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                if let Some((_, path)) = line.trim_start().split_once(char::is_whitespace) {
                    let path = path.trim().trim_start_matches('*').trim().trim_matches('"');
                    candidates.push(PathBuf::from(path));
                }
            }
        }
    }
    let mut result = Vec::new();
    for path in candidates {
        if path.is_absolute() && path.is_file() {
            let path = path.to_string_lossy().into_owned();
            if !result.contains(&path) {
                result.push(path);
            }
        }
    }
    result
}

pub fn select(state: &AppState, path: Option<String>) -> AppResult<()> {
    let path = path.map(|path| {
        let executable = Path::new(&path);
        if !executable.is_absolute() || !executable.is_file() {
            return Err(failure("Python 解释器文件不存在"));
        }
        let probe = util::hidden_command(executable)
            .args(["-I", "-c", "import sys; print('yoyoku-python'); sys.exit(sys.version_info < (3, 10))"])
            .output()
            .map_err(|_| failure("无法启动所选 Python 解释器"))?;
        if !probe.status.success() || !probe.stdout.starts_with(b"yoyoku-python") {
            return Err(failure("请选择 Python 3.10 或更新版本的解释器"));
        }
        Ok(path)
    }).transpose()?;
    state.update_settings(|settings| settings.python_path = path)?;
    crate::tagging::end_batch(state);
    Ok(())
}

fn failure(message: impl Into<String>) -> AppError {
    AppError::new("PYTHON_ENVIRONMENT", message)
}

fn pip(python: &Path) -> Command {
    let mut command = util::hidden_command(python);
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().to_ascii_uppercase().starts_with("PIP_") {
            command.env_remove(name);
        }
    }
    command.env("PIP_CONFIG_FILE", if cfg!(windows) { "nul" } else { "/dev/null" });
    command.args(["-I", "-X", "utf8", "-m", "pip", "--isolated", "--disable-pip-version-check"]);
    command
}

pub fn install(state: &AppState, expected_python: &str, confirmed: bool, locale: &str) -> AppResult<String> {
    let _install = ENVIRONMENT_INSTALL.try_lock().ok_or_else(|| failure("正在安装打标环境"))?;
    let selected = state.selected_python();
    if selected != expected_python {
        return Err(failure("Python 解释器已切换，请重新发起安装"));
    }
    let python = Path::new(&selected);
    let canonical = canonical_python(python).ok_or_else(|| failure("请先选择有效的 Python 解释器"))?;
    let bundled = canonical_python(&state.bundled_python).as_ref() == Some(&canonical);
    if !confirmed {
        return Err(failure("请确认后再下载并安装打标依赖"));
    }
    let pip_available = pip(python).arg("--version").output()?.status.success();
    if !pip_available {
        let bootstrapped = !bundled && util::hidden_command(python)
            .args(["-I", "-m", "ensurepip", "--default-pip"]).output()?.status.success();
        if !bootstrapped {
            return Err(failure("所选 Python 缺少 pip。应用自带 Python 请重新安装应用，外部 Python 请检查 pip 和写入权限。"));
        }
    }
    let mut indexes = MIRRORS.to_vec();
    let locale = locale.to_ascii_lowercase();
    if locale == "zh-cn" || locale == "zh-hans" || locale.starts_with("zh-hans-cn") {
        indexes.push(PYPI);
    } else {
        indexes.insert(0, PYPI);
    }
    // Both ONNX Runtime distributions expose the same module; installing both breaks GPU setups.
    let has_gpu_runtime = pip(python).args(["show", "onnxruntime-gpu", "onnxruntime-directml"])
        .output().is_ok_and(|output| output.status.success());
    let packages = PACKAGES.iter().copied().filter(|name| *name != "onnxruntime" || !has_gpu_runtime);
    let work_dir = if bundled {
        let parent = python.parent().expect("bundled Python has a runtime directory");
        Some(tempfile::Builder::new().prefix(".pip-").tempdir_in(parent)
            .map_err(|error| AppError::io("无法写入自带 Python 目录", error))?)
    } else {
        None
    };
    let mut log = String::new();
    for (name, index) in indexes {
        let mut command = pip(python);
        if let Some(work_dir) = &work_dir {
            command.env("TEMP", work_dir.path()).env("TMP", work_dir.path());
            command.arg("--cache-dir").arg(work_dir.path().join("cache"));
        }
        let output = command
            .args(["install", "--no-user", "--no-input"])
            .args(["--progress-bar", "off", "--only-binary=:all:", "--timeout", "12", "--retries", "1", "--index-url", index])
            .args(packages.clone())
            .output()?;
        log.push_str(&format!("\n{name} ({index})\n{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr)));
        if output.status.success() {
            let check = util::hidden_command(python).args(["-I", "-X", "utf8", "-c", CHECK_IMPORTS]).output()?;
            log.push_str(&String::from_utf8_lossy(&check.stderr));
            let _ = std::fs::write(state.data_dir.join("logs/tagging-install.log"), &log);
            if !check.status.success() {
                return Err(failure("依赖已安装，但无法导入。请在日志目录查看 tagging-install.log。"));
            }
            crate::tagging::end_batch(state);
            return Ok(name.into());
        }
    }
    let _ = std::fs::write(state.data_dir.join("logs/tagging-install.log"), &log);
    Err(failure("各软件源均未能安装依赖，请检查网络、Python 版本和写入权限。详情见 tagging-install.log。"))
}
