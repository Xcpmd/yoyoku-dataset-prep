use crate::error::{AppError, AppResult};
use crate::state::AppState;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::time::Duration;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationSettings {
    pub use_index: bool,
    pub base_url: String,
    pub model: String,
}

impl Default for TranslationSettings {
    fn default() -> Self {
        Self {
            use_index: false,
            base_url: "https://tokenflux.dev/v1".into(),
            model: "Index-Translate-9B".into(),
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredSettings {
    #[serde(flatten)]
    settings: TranslationSettings,
    protected_key: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicSettings {
    #[serde(flatten)]
    settings: TranslationSettings,
    has_key: bool,
}

fn failure(message: impl Into<String>) -> AppError {
    AppError::new("TRANSLATE_FAILED", message)
}

fn settings_path(state: &AppState) -> std::path::PathBuf {
    state.data_dir.join("prompt-translation.json")
}

fn load(state: &AppState) -> AppResult<StoredSettings> {
    match std::fs::read(settings_path(state)) {
        Ok(data) => Ok(serde_json::from_slice(&data)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(StoredSettings::default()),
        Err(error) => Err(AppError::io("无法读取提示词翻译设置", error)),
    }
}

pub fn get(state: &AppState) -> AppResult<PublicSettings> {
    let stored = load(state)?;
    Ok(PublicSettings { settings: stored.settings, has_key: stored.protected_key.is_some() })
}

pub fn save(state: &AppState, mut settings: TranslationSettings, key: Option<String>) -> AppResult<PublicSettings> {
    let previous = load(state)?;
    settings.base_url = settings.base_url.trim().trim_end_matches('/').to_string();
    settings.model = settings.model.trim().to_string();
    if settings.use_index {
        endpoint(&settings.base_url)?;
        if settings.model.is_empty() || settings.model.len() > 200 {
            return Err(failure("请输入中转站提供的 Index-Translate 模型 ID"));
        }
    }
    let protected_key = match key {
        Some(key) if key.trim().is_empty() => None,
        #[cfg(windows)]
        Some(key) => crate::vlm::protect(key.trim())?,
        #[cfg(not(windows))]
        Some(_) => return Err(failure("当前平台无法保存翻译 API 密钥")),
        None if previous.settings.base_url == settings.base_url => previous.protected_key,
        None => None,
    };
    if settings.use_index && protected_key.is_none() {
        return Err(failure("请输入中转站的 API 密钥"));
    }
    let stored = StoredSettings { settings, protected_key };
    crate::util::write_atomic(&settings_path(state), &serde_json::to_vec_pretty(&stored)?)?;
    Ok(PublicSettings { settings: stored.settings, has_key: stored.protected_key.is_some() })
}

fn endpoint(base_url: &str) -> AppResult<Url> {
    let url = Url::parse(base_url).map_err(|_| failure("请输入有效的 HTTPS API 地址"))?;
    if url.scheme() != "https" || url.host_str().is_none() || url.query().is_some()
        || url.fragment().is_some() || !url.username().is_empty() || url.password().is_some()
    {
        return Err(failure("请输入有效的 HTTPS API 地址"));
    }
    Url::parse(&format!("{}/chat/completions", url.as_str().trim_end_matches('/')))
        .map_err(|_| failure("API 地址无效"))
}

pub struct IndexTranslator {
    endpoint: Url,
    model: String,
    key: String,
}

pub fn configured(state: &AppState) -> AppResult<Option<IndexTranslator>> {
    let stored = load(state)?;
    if !stored.settings.use_index {
        return Ok(None);
    }
    #[cfg(windows)]
    {
        let protected = stored.protected_key.ok_or_else(|| failure("请在设置中填写 API 密钥"))?;
        Ok(Some(IndexTranslator {
            endpoint: endpoint(&stored.settings.base_url)?,
            model: stored.settings.model,
            key: crate::vlm::unprotect(&protected)?,
        }))
    }
    #[cfg(not(windows))]
    Err(failure("当前平台无法读取翻译 API 密钥"))
}

impl IndexTranslator {
    pub fn cache_provider(&self) -> String {
        format!("index-translate|{}|{}", self.endpoint, self.model)
    }

    pub fn translate(&self, texts: &[String], to: &str) -> AppResult<Vec<String>> {
        let client = reqwest::blocking::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|_| failure("无法初始化翻译网络连接"))?;
        let target = if to == "en" { "英文" } else { "简体中文" };
        let mut results = Vec::with_capacity(texts.len());
        for batch in texts.chunks(8) {
            let input = serde_json::to_string(batch)?;
            let prompt = format!("请将以下 JSON 字符串数组中的每一项翻译为{target}。只翻译字符串内容，保持数组顺序和长度，只输出合法 JSON 数组，不要解释或代码围栏。保留提示词中的括号、分隔符和权重。\n\n{input}");
            let response = client.post(self.endpoint.clone()).bearer_auth(&self.key)
                .json(&json!({
                    "model": self.model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0,
                    "max_tokens": 3072,
                    "chat_template_kwargs": {"enable_thinking": false}
                }))
                .send()
                .map_err(|_| failure("无法连接提示词翻译服务").retryable(true))?;
            if !response.status().is_success() {
                return Err(failure(format!("提示词翻译服务返回 HTTP {}，请检查密钥和模型 ID", response.status().as_u16())));
            }
            let value: Value = serde_json::from_reader(response.take(256 * 1024))
                .map_err(|_| failure("无法读取翻译服务返回的结果"))?;
            results.extend(parse_batch(&value, batch.len())?);
        }
        Ok(results)
    }
}

fn parse_batch(value: &Value, count: usize) -> AppResult<Vec<String>> {
    let content = value.pointer("/choices/0/message/content").and_then(Value::as_str)
        .ok_or_else(|| failure("翻译服务未返回文本"))?.trim();
    let content = if let Some(fenced) = content.strip_prefix("```") {
        fenced.split_once('\n').and_then(|(_, text)| text.strip_suffix("```")).unwrap_or(content)
    } else {
        content
    };
    let mut translated: Vec<String> = serde_json::from_str(content)
        .map_err(|_| failure("翻译模型未返回有效的 JSON 数组，请重试").retryable(true))?;
    if translated.len() != count || translated.iter().any(|text| text.trim().is_empty()) {
        return Err(failure("翻译结果缺项，请重试").retryable(true));
    }
    translated.iter_mut().for_each(|text| *text = text.trim().to_string());
    Ok(translated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_prompt_translations_in_input_order_and_rejects_missing_items() {
        let value = json!({"choices": [{"message": {"content": "```json\n[\"Red jacket\", \"(Rainy street:1.2)\"]\n```"}}]});
        assert_eq!(parse_batch(&value, 2).unwrap(), ["Red jacket", "(Rainy street:1.2)"]);
        assert!(parse_batch(&value, 3).is_err());
    }
}
