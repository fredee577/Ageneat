use crate::errors::AppError;
use serde::Serialize;
use serde_json::Value;
use std::{fs, path::Path, time::Duration};
use super::{filesystem::{sha256_path_component as sha256, replace_file_atomically_with_mode}, project::guard};

const MAX_BYTES: usize = 4 * 1024 * 1024;
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogResult { source: String, hash: Option<String>, model_ids: Vec<String>, failure: Option<String> }

pub(crate) fn service_rule(agent: &str, service: &str) -> Result<Value, AppError> {
    super::api_configuration::native_service_rule(agent, service)
}
fn cache_path(agent: &str, service: &str, suffix: &str) -> String {
    format!(".ageneat/cache/model-catalog/{}-{suffix}.json", sha256(format!("{agent}:{service}").as_bytes()))
}
fn validate(value: Value, rule: &Value) -> Result<Vec<Value>, AppError> {
    let entries = value.as_object().ok_or_else(AppError::invalid_request)?;
    if entries.is_empty() || entries.len() > 2000 { return Err(AppError::invalid_request()); }
    let mut models = Vec::new();
    let api = match rule["protocol"].as_str() {
        Some("openaiChat") => "openai-completions", Some("openaiResponses") => "openai-responses",
        Some("anthropicMessages") => "anthropic-messages", Some("googleGenerateContent") => "google-generative-ai",
        _ => return Err(AppError::unsupported()),
    };
    for (id, raw) in entries {
        if raw["type"].as_str().is_some_and(|kind| kind != "chat") { continue; }
        if id.is_empty() || id.len() > 256 || id.chars().any(char::is_control) || raw["id"] != *id
            || raw["provider"] != rule["nativeProviderId"] || raw["baseUrl"] != rule["officialCatalog"]["baseUrl"] || raw["api"] != api
            || !raw["contextWindow"].as_u64().is_some_and(|v| v > 0 && v <= 100_000_000)
            || !raw["maxTokens"].as_u64().is_some_and(|v| v > 0 && v <= 100_000_000)
            || !raw["input"].as_array().is_some_and(|a| !a.is_empty() && a.iter().all(|v| v == "text" || v == "image"))
        { return Err(AppError::invalid_request()); }
        // 原生适配参数保留；凭据、请求头和可执行字段永不从目录导入。 / Preserve native compatibility, never import credentials, headers or executable fields.
        let mut model = serde_json::Map::new();
        for key in ["id", "name", "api", "baseUrl", "reasoning", "input", "cost", "contextWindow", "maxTokens", "thinkingLevelMap", "compat", "inputLimits", "type"] {
            if let Some(value) = raw.get(key) { model.insert(key.into(), value.clone()); }
        }
        models.push(Value::Object(model));
    }
    if models.is_empty() { return Err(AppError::invalid_request()); }
    Ok(models)
}
fn read_cache(home: &Path, agent: &str, service: &str, suffix: &str, rule: &Value) -> Result<(String, Vec<Value>), AppError> {
    let path = guard(home, &cache_path(agent, service, suffix))?;
    let meta = fs::symlink_metadata(&path).map_err(|_| AppError::operation_failed())?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_BYTES as u64 { return Err(AppError::invalid_request()); }
    let bytes = fs::read(path).map_err(|_| AppError::operation_failed())?;
    let hash = sha256(&bytes);
    if suffix != "latest" && suffix != hash { return Err(AppError::invalid_request()); }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| AppError::invalid_request())?;
    Ok((hash, validate(data["catalog"].clone(), rule)?))
}
pub(crate) fn snapshot(home: &Path, agent: &str, service: &str, hash: &str) -> Result<Vec<Value>, AppError> {
    if !hash.strip_prefix("sha256-").is_some_and(|digest| digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit())) { return Err(AppError::invalid_request()); }
    read_cache(home, agent, service, hash, &service_rule(agent, service)?).map(|(_, models)| models)
}
async fn download(rule: &Value) -> Result<Vec<u8>, String> {
    let url = rule["officialCatalog"]["url"].as_str().ok_or("invalidData")?;
    let client = reqwest::Client::builder().timeout(Duration::from_secs(90)).connect_timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| "network")?;
    let mut response = client.get(url).send().await.map_err(|e| if e.is_timeout() { "timeout" } else { "network" })?;
    if !response.status().is_success() { return Err("http".into()); }
    if response.content_length().is_some_and(|n| n > MAX_BYTES as u64) { return Err("invalidData".into()); }
    let last_modified = response.headers().get("last-modified").and_then(|h| h.to_str().ok()).and_then(|s| chrono::DateTime::parse_from_rfc2822(s).ok()).map(|d| d.timestamp_millis()).unwrap_or(0);
    let etag = response.headers().get("etag").and_then(|h| h.to_str().ok()).map(str::to_owned);
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| if e.is_timeout() { "timeout" } else { "network" })? {
        if bytes.len() + chunk.len() > MAX_BYTES { return Err("invalidData".into()); }
        bytes.extend_from_slice(&chunk);
    }
    let catalog: Value = serde_json::from_slice(&bytes).map_err(|_| "invalidData")?;
    serde_json::to_vec(&serde_json::json!({"catalog":catalog,"lastModified":last_modified,"etag":etag,"checkedAt":chrono::Utc::now().timestamp_millis()})).map_err(|_| "invalidData".into())
}
pub(crate) fn store(home: &Path, agent: &str, service: &str, bytes: &[u8], hash: &str) -> Result<(), AppError> {
    for suffix in [hash, "latest"] {
        let path = guard(home, &cache_path(agent, service, suffix))?;
        fs::create_dir_all(path.parent().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::operation_failed())?;
        let path = guard(home, &cache_path(agent, service, suffix))?;
        replace_file_atomically_with_mode(&path, bytes, Some(0o600))?;
    }
    Ok(())
}
pub async fn fetch(agent: String, service: String) -> Result<CatalogResult, AppError> {
    let rule = service_rule(&agent, &service)?;
    if !rule["officialCatalog"].is_object() { return Err(AppError::unsupported()); }
    let home = crate::platform::current_user_home()?;
    let fetched = download(&rule).await;
    resolve_download(&home, &agent, &service, &rule, fetched)
}
fn resolve_download(home: &Path, agent: &str, service: &str, rule: &Value, fetched: Result<Vec<u8>, String>) -> Result<CatalogResult, AppError> {
    let result = fetched.and_then(|bytes| {
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| "invalidData".to_owned())?;
        let models = validate(value["catalog"].clone(), &rule).map_err(|_| "invalidData".to_owned())?;
        let hash = sha256(&bytes);
        super::with_write_lock(|| store(&home, &agent, &service, &bytes, &hash)).map_err(|_| "cacheWrite".to_owned())?;
        Ok((hash, models))
    });
    let (source, data, failure) = match result {
        Ok(data) => ("official", Some(data), None),
        Err(reason) => ("cache", read_cache(&home, &agent, &service, "latest", &rule).ok(), Some(reason)),
    };
    let Some((hash, models)) = data else { return Ok(CatalogResult { source: "missing".into(), hash: None, model_ids: vec![], failure }); };
    Ok(CatalogResult { source: source.into(), hash: Some(hash), model_ids: models.iter().filter_map(|m| m["id"].as_str().map(str::to_owned)).collect(), failure })
}

pub(crate) fn native_entry(home: &Path, agent: &str, service: &str, hash: &str) -> Result<Value, AppError> {
    let mut models = snapshot(home, agent, service, hash)?;
    let rule = service_rule(agent, service)?;
    for model in &mut models { model["provider"] = rule["nativeProviderId"].clone(); }
    let bytes = fs::read(guard(home, &cache_path(agent, service, hash))?).map_err(|_| AppError::operation_failed())?;
    if sha256(&bytes) != hash { return Err(AppError::invalid_request()); }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| AppError::invalid_request())?;
    Ok(serde_json::json!({"models":models,"lastModified":value["lastModified"],"etag":value["etag"],"checkedAt":value["checkedAt"]}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn data() -> Vec<u8> { serde_json::to_vec(&json!({"catalog":{"sample":{"id":"sample","provider":"deepseek","api":"openai-completions","baseUrl":"https://api.deepseek.com","type":"chat","contextWindow":1000000,"maxTokens":1000,"input":["text"],"compat":{"thinkingFormat":"deepseek"},"apiKey":"never-import"}},"lastModified":1234,"checkedAt":5678})).unwrap() }
    #[test]
    fn download_cache_fallback_and_corruption() {
        let home = std::env::temp_dir().join(format!("catalog-{}",uuid::Uuid::new_v4())); fs::create_dir_all(&home).unwrap();
        let rule=service_rule("piAgent","deepseek-payg").unwrap();
        let absent=resolve_download(&home,"piAgent","deepseek-payg",&rule,Err("timeout".into())).unwrap(); assert_eq!(absent.source,"missing");
        let fresh=resolve_download(&home,"piAgent","deepseek-payg",&rule,Ok(data())).unwrap(); assert_eq!(fresh.source,"official");
        let cached=resolve_download(&home,"piAgent","deepseek-payg",&rule,Err("http".into())).unwrap(); assert_eq!(cached.source,"cache"); assert_eq!(cached.failure.as_deref(),Some("http"));
        let entry=native_entry(&home,"piAgent","deepseek-payg",fresh.hash.as_ref().unwrap()).unwrap(); assert_eq!(entry["lastModified"],1234); assert!(entry["models"][0].get("apiKey").is_none()); assert_eq!(entry["models"][0]["compat"]["thinkingFormat"],"deepseek");
        fs::write(home.join(cache_path("piAgent","deepseek-payg","latest")),"broken").unwrap();
        assert_eq!(resolve_download(&home,"piAgent","deepseek-payg",&rule,Err("network".into())).unwrap().source,"missing");
        assert!(snapshot(&home,"piAgent","openai-payg",fresh.hash.as_ref().unwrap()).is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn mismatched_provider_or_endpoint_is_rejected() {
        let rule=service_rule("piAgent","deepseek-payg").unwrap();
        let value:Value=serde_json::from_slice(&data()).unwrap();
        let mut raw=value["catalog"].clone(); raw["sample"]["baseUrl"]=json!("https://evil.invalid"); assert!(validate(raw,&rule).is_err());
        let mut raw=value["catalog"].clone(); raw["sample"]["provider"]=json!("openai"); assert!(validate(raw,&rule).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_cache() {
        let home=std::env::temp_dir().join(format!("catalog-{}",uuid::Uuid::new_v4()));fs::create_dir_all(&home).unwrap();
        let outside=home.join("outside");fs::create_dir_all(&outside).unwrap(); std::os::unix::fs::symlink(&outside,home.join(".ageneat")).unwrap();
        assert!(store(&home,"piAgent","deepseek-payg",&data(),&sha256(&data())).is_err());
        assert_eq!(fs::read_dir(outside).unwrap().count(),0);fs::remove_dir_all(home).unwrap();
    }
}
