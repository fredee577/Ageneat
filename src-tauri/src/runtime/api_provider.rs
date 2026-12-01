use crate::errors::AppError;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiService {
    pub id: String,
    pub provider_id: String,
    #[serde(default)]
    pub models_url: String,
    #[serde(default)]
    model_list_format: String,
    #[serde(default)]
    model_list_auth: String,
    #[serde(default)]
    model_list_headers: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    model_details_url: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog { services: Vec<ApiService> }

pub(crate) fn service(id: &str) -> Result<ApiService, AppError> {
    // 与界面共用编译期预设，不接受前端传入请求地址。 / Share bundled presets; never accept a client-provided URL.
    let catalog: Catalog = serde_json::from_str(include_str!("../../../src/domain/providers/provider-catalog.json"))
        .map_err(|_| AppError::operation_failed())?;
    catalog.services.into_iter().find(|service| service.id == id).ok_or_else(AppError::invalid_request)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchApiModelsRequest { pub service_id: String, pub value: String }
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiModel {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<serde_json::Value>,
}

fn failure(reason: &str) -> AppError { AppError::operation_failed().with_reason(reason) }

fn valid_id(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

// 只保留模型公开资料，不向界面透传响应正文。 / Keep public model metadata, never forward raw response bodies.
fn parse_page(bytes: &[u8], format: &str) -> Result<(Vec<ApiModel>, Option<String>), AppError> {
    use serde_json::{json, Value};
    let body: Value = serde_json::from_slice(bytes).map_err(|_| failure("invalidResponse"))?;
    if format == "dashscope" && body["success"].as_bool() != Some(true) { return Err(failure("invalidResponse")); }
    let container = if format == "dashscope" { &body["output"] } else { &body };
    let data = container.get(if format == "google" || format == "xaiLanguage" || format == "dashscope" { "models" } else { "data" }).and_then(Value::as_array).ok_or_else(|| failure("invalidResponse"))?;
    let mut models = Vec::new();
    for item in data {
        let raw_id = item.get(if format == "google" { "name" } else if format == "dashscope" { "model" } else { "id" }).and_then(Value::as_str).ok_or_else(|| failure("invalidResponse"))?;
        let id = if format == "google" { raw_id.strip_prefix("models/").ok_or_else(|| failure("invalidResponse"))? } else { raw_id };
        if !valid_id(id) { return Err(failure("invalidResponse")); }
        let name = item.get("displayName").or_else(|| item.get("display_name")).or_else(|| item.get("name")).and_then(Value::as_str).filter(|name| valid_id(name)).unwrap_or(id);
        let mut meta = serde_json::Map::new();
        for (source, target) in [("inputTokenLimit", "maxInputTokens"), ("max_input_tokens", "maxInputTokens"), ("outputTokenLimit", "maxOutputTokens"), ("max_tokens", "maxOutputTokens"), ("context_length", "contextWindow")] {
            if let Some(value) = item[source].as_u64().filter(|v| *v > 0 && *v <= 1_000_000_000) { meta.insert(target.into(), json!(value)); }
        }
        for (source, target) in [("input_modalities", "inputModalities"), ("output_modalities", "outputModalities"), ("supportedGenerationMethods", "generationMethods")] {
            if let Some(values) = item[source].as_array() {
                let values: Vec<_> = values.iter().filter_map(Value::as_str).filter(|v| valid_id(v)).take(32).collect();
                if !values.is_empty() { meta.insert(target.into(), json!(values)); }
            }
        }
        for (source, target) in [("line", "line"), ("lifecycle", "lifecycle"), ("shutdown_date", "shutdownDate"), ("retires_at", "retiresAt"), ("owned_by", "ownedBy"), ("version", "version")] {
            if let Some(value) = item[source].as_str().filter(|v| valid_id(v)) { meta.insert(target.into(), json!(value)); }
        }
        if format == "dashscope" {
            for (source, target) in [("context_window", "contextWindow"), ("max_input_tokens", "maxInputTokens"), ("max_output_tokens", "maxOutputTokens")] {
                if let Some(value) = item["model_info"][source].as_u64().filter(|v| *v > 0 && *v <= 1_000_000_000) { meta.insert(target.into(), json!(value)); }
            }
            for (source, target) in [("request_modality", "inputModalities"), ("response_modality", "outputModalities")] {
                if let Some(values) = item["inference_metadata"][source].as_array() {
                    let values: Vec<_> = values.iter().filter_map(Value::as_str).filter(|v| valid_id(v)).take(32).map(str::to_lowercase).collect();
                    if !values.is_empty() { meta.insert(target.into(), json!(values)); }
                }
            }
            if let Some(values) = item["capabilities"].as_array() { meta.insert("reasoning".into(), json!(values.iter().any(|v| v.as_str() == Some("Reasoning")))); }
        }
        let capabilities = &item["capabilities"];
        let supported = |value: &Value| value.as_bool().or_else(|| value["supported"].as_bool());
        if let Some(value) = item["thinking"].as_bool().or_else(|| supported(&capabilities["thinking"])) { meta.insert("reasoning".into(), json!(value)); }
        if let Some(value) = supported(&capabilities["image"]) { if value { meta.insert("inputModalities".into(), json!(["text", "image"])); } }
        let efforts: Vec<String> = if let Some(values) = capabilities["reasoning_effort"].as_array() {
            values.iter().filter_map(Value::as_str).filter(|v| valid_id(v)).take(16).map(String::from).collect()
        } else { ["none", "minimal", "low", "medium", "high", "xhigh", "max"].into_iter().filter(|key| supported(&capabilities["effort"][key]) == Some(true)).map(String::from).collect() };
        if !efforts.is_empty() { meta.insert("effortLevels".into(), json!(efforts)); }
        if let Some(value) = capabilities["default_reasoning_effort"].as_str().filter(|v| valid_id(v)) { meta.insert("defaultEffort".into(), json!(value)); }
        let thinking: Vec<_> = ["adaptive", "enabled", "disabled", "between_tools"].into_iter().filter(|key| supported(&capabilities["thinking"]["types"][key]) == Some(true)).collect();
        if !thinking.is_empty() { meta.insert("thinkingTypes".into(), json!(thinking)); }
        models.push(ApiModel { id: id.into(), name: name.into(), metadata: (!meta.is_empty()).then_some(Value::Object(meta)) });
        if models.len() > 2000 { return Err(failure("invalidResponse")); }
    }
    let next = if format == "dashscope" {
        let page = container["page_no"].as_u64().filter(|v| *v > 0 && *v <= 20).ok_or_else(|| failure("invalidResponse"))?;
        let size = container["page_size"].as_u64().filter(|v| *v > 0 && *v <= 2000).ok_or_else(|| failure("invalidResponse"))?;
        let total = container["total"].as_u64().filter(|v| *v <= 2000).ok_or_else(|| failure("invalidResponse"))?;
        if page * size < total { if data.is_empty() { return Err(failure("invalidResponse")); } Some((page + 1).to_string()) } else { None }
    } else if format == "google" { body["nextPageToken"].as_str().filter(|v| !v.is_empty()).map(String::from) }
        else if format == "anthropic" && body["has_more"].as_bool() == Some(true) { Some(body["last_id"].as_str().filter(|v| !v.is_empty()).ok_or_else(|| failure("invalidResponse"))?.into()) } else { None };
    if next.as_ref().is_some_and(|value| value.len() > 4096 || value.chars().any(char::is_control)) { return Err(failure("invalidResponse")); }
    Ok((models, next))
}

#[cfg(test)]
pub(crate) fn parse_models(bytes: &[u8]) -> Result<Vec<ApiModel>, AppError> {
    let (models, _) = parse_page(bytes, "")?;
    let mut seen = std::collections::HashSet::new();
    Ok(models.into_iter().filter(|model| seen.insert(model.id.clone())).collect())
}

fn model_request_failure(reason: &str, service: &ApiService, secret: &str, status: u16) -> AppError {
    // 仅记录请求上下文与字符类别，绝不记录密钥、请求头或响应正文。 / Record context and character classes only, never credentials, headers or bodies.
    failure(reason).with_diagnostic(|| format!(
        "HTTP {status} · {} · {} · keyLength={} · whitespace={} · nonAscii={} · maskCharacters={}",
        service.id, service.models_url, secret.chars().count(),
        secret.chars().any(char::is_whitespace), !secret.is_ascii(),
        secret.contains('•') || secret.contains('*')
    ))
}

pub(crate) async fn fetch_models(request: FetchApiModelsRequest) -> Result<Vec<ApiModel>, AppError> {
    let service = service(&request.service_id)?;
    if service.models_url.is_empty() { return Err(failure("unsupported")); }
    let secret = super::api_key_registry::validate_secret_value(&request.value)?;
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20))
        .connect_timeout(std::time::Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("Ageneat/", env!("CARGO_PKG_VERSION")))
        .build().map_err(|_| failure("network"))?;
    let mut models = fetch_pages(&client, &service, &secret, &service.models_url, &service.model_list_format).await?;
    if let Some(url) = &service.model_details_url {
        // 补充资料失败不丢弃已取得的模型列表。 / Optional metadata failure preserves the successful model list.
        if let Ok(details) = fetch_pages(&client, &service, &secret, url, "xaiLanguage").await {
            for detail in details {
                if let Some(model) = models.iter_mut().find(|model| model.id == detail.id) {
                    let meta = model.metadata.get_or_insert_with(|| serde_json::json!({})).as_object_mut().unwrap();
                    if let Some(extra) = detail.metadata.and_then(|v| v.as_object().cloned()) { meta.extend(extra); }
                }
            }
        }
    }
    Ok(models)
}

async fn fetch_pages(client: &reqwest::Client, service: &ApiService, secret: &str, url: &str, format: &str) -> Result<Vec<ApiModel>, AppError> {
    let mut models = Vec::new();
    let mut ids = std::collections::HashSet::new();
    let mut cursors = std::collections::HashSet::new();
    let mut cursor: Option<String> = None;
    for _ in 0..20 {
        let mut request = client.get(url);
        request = match service.model_list_auth.as_str() {
            "googleKey" => request.header("x-goog-api-key", secret),
            "apiKey" => request.header("x-api-key", secret),
            _ => request.bearer_auth(secret),
        };
        for (key, value) in &service.model_list_headers { request = request.header(key, value); }
        if format == "google" { request = request.query(&[("pageSize", "1000")]); }
        if format == "anthropic" { request = request.query(&[("limit", "1000")]); }
        if format == "dashscope" {
            request = request.query(&[("page_size", "100"), ("page_no", cursor.as_deref().unwrap_or("1")), ("providers", "qwen"), ("capabilities", "TG")]);
        }
        if let Some(value) = cursor.as_ref().filter(|_| format != "dashscope") { request = request.query(&[(if format == "google" { "pageToken" } else { "after_id" }, value)]); }
        let mut response = request.send().await.map_err(|error| failure(if error.is_timeout() { "timeout" } else { "network" }))?;
        if !response.status().is_success() {
            let reason = match response.status().as_u16() { 401 => "unauthorized", 402 | 403 => "forbidden", 429 => "rateLimited", 404 | 405 => "unsupported", _ => "server" };
            return Err(model_request_failure(reason, service, secret, response.status().as_u16()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| failure("network"))? {
            if bytes.len() + chunk.len() > 1024 * 1024 { return Err(failure("invalidResponse")); }
            bytes.extend_from_slice(&chunk);
        }
        let (page, next) = parse_page(&bytes, format)?;
        for model in page { if ids.insert(model.id.clone()) { models.push(model); } }
        if models.len() > 2000 { return Err(failure("invalidResponse")); }
        match next { None => return Ok(models), Some(next) => { if !cursors.insert(next.clone()) { return Err(failure("invalidResponse")); } cursor = Some(next); } }
    }
    Err(failure("invalidResponse"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bundled_services_reject_unknown_destinations() {
        assert!(service("https://attacker.example/models").is_err());
        assert_eq!(service("kimi-coding-china").unwrap().models_url, "https://api.kimi.com/coding/v1/models");
    }
    #[test]
    fn request_diagnostic_excludes_credentials() {
        let secret = "sk-diagnostic-private-value";
        let error = model_request_failure("unauthorized", &service("deepseek-payg").unwrap(), secret, 401);
        let serialized = serde_json::to_string(&error).unwrap();
        assert!(!serialized.contains(secret));
        assert!(!serialized.contains("Authorization"));
        #[cfg(debug_assertions)]
        {
            let diagnostic = error.diagnostic.unwrap();
            assert!(diagnostic.contains("HTTP 401"));
            assert!(diagnostic.contains("deepseek-payg"));
            assert!(diagnostic.contains("nonAscii=false"));
            assert!(diagnostic.contains("maskCharacters=false"));
        }
    }

    #[test]
    fn models_are_validated_and_deduplicated() {
        let result = parse_models(br#"{"data":[{"id":"one","name":"One"},{"id":"one"},{"id":"two"}]}"#).unwrap();
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].name, "One");
        assert_eq!(result[1].name, "two");
        assert!(parse_models(br#"{"error":"secret"}"#).is_err());
        assert!(parse_models(br#"{"data":[{"id":""}]}"#).is_err());
        assert!(parse_models(br#"{"data":[]}"#).unwrap().is_empty());
    }
    #[test]
    fn native_metadata_and_pagination_are_preserved() {
        let (google, next) = parse_page(br#"{"models":[{"name":"models/gemini-test","displayName":"Gemini","inputTokenLimit":1000,"outputTokenLimit":500,"thinking":true}],"nextPageToken":"next"}"#, "google").unwrap();
        assert_eq!(google[0].id, "gemini-test");
        assert_eq!(google[0].metadata.as_ref().unwrap()["maxInputTokens"], 1000);
        assert!(google[0].metadata.as_ref().unwrap().get("contextWindow").is_none());
        assert_eq!(next.as_deref(), Some("next"));
        let (claude, next) = parse_page(br#"{"data":[{"id":"claude-test","display_name":"Claude","max_input_tokens":200000,"capabilities":{"effort":{"low":{"supported":true},"max":{"supported":false}},"thinking":{"supported":true,"types":{"adaptive":{"supported":true}}}}}],"has_more":true,"last_id":"claude-test"}"#, "anthropic").unwrap();
        let metadata = claude[0].metadata.as_ref().unwrap();
        assert_eq!(metadata["effortLevels"], serde_json::json!(["low"]));
        assert_eq!(metadata["thinkingTypes"], serde_json::json!(["adaptive"]));
        assert_eq!(next.as_deref(), Some("claude-test"));
        assert!(parse_page(br#"{"data":[],"has_more":true}"#, "anthropic").is_err());
        let (models, _) = parse_page(br#"{"models":[{"id":"grok-test","input_modalities":["text","image"],"output_modalities":["text"],"capabilities":{"reasoning_effort":["low","high"]}}]}"#, "xaiLanguage").unwrap();
        assert_eq!(models[0].metadata.as_ref().unwrap()["inputModalities"], serde_json::json!(["text", "image"]));
    }

    #[test]
    fn dashscope_metadata_and_page_numbers_are_validated() {
        let response = br#"{"success":true,"output":{"page_no":1,"page_size":1,"total":2,"models":[{"model":"qwen-current","name":"Qwen","model_info":{"context_window":200000,"max_input_tokens":150000,"max_output_tokens":50000},"inference_metadata":{"request_modality":["Text","Image"],"response_modality":["Text"]},"capabilities":["TG","Reasoning"]}]}}"#;
        let (models, next) = parse_page(response, "dashscope").unwrap();
        assert_eq!(next.as_deref(), Some("2"));
        assert_eq!(models[0].id, "qwen-current");
        assert_eq!(models[0].metadata.as_ref().unwrap()["contextWindow"], 200000);
        assert_eq!(models[0].metadata.as_ref().unwrap()["inputModalities"], serde_json::json!(["text", "image"]));
        assert_eq!(models[0].metadata.as_ref().unwrap()["reasoning"], true);
        assert!(parse_page(br#"{"success":false,"output":{"models":[]}}"#, "dashscope").is_err());
        assert!(parse_page(br#"{"success":true,"output":{"page_no":0,"page_size":100,"total":0,"models":[]}}"#, "dashscope").is_err());
        let (_, next) = parse_page(br#"{"success":true,"output":{"page_no":1,"page_size":100,"total":0,"models":[]}}"#, "dashscope").unwrap();
        assert!(next.is_none());
    }

    #[tokio::test]
    async fn services_without_discovery_do_not_issue_requests() {
        for id in ["zhipu-payg-china", "zhipu-payg-global"] {
            let error = fetch_models(FetchApiModelsRequest { service_id: id.into(), value: "fixture-key".into() }).await.err().unwrap();
            assert_eq!(error.params.get("reason").and_then(serde_json::Value::as_str), Some("unsupported"));
        }
    }

    #[tokio::test]
    async fn request_headers_pages_and_repeated_cursors() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/models", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for index in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
                let mut request = vec![];
                let mut buffer = [0; 1024];
                while !request.windows(4).any(|part| part == b"\r\n\r\n") {
                    let n = stream.read(&mut buffer).unwrap(); if n == 0 { break; } request.extend_from_slice(&buffer[..n]);
                }
                let request = String::from_utf8(request).unwrap().to_lowercase();
                assert!(request.contains("x-goog-api-key: test-key"));
                assert!(!request.lines().next().unwrap().contains("test-key"));
                if index == 1 { assert!(request.contains("pagetoken=repeat")); }
                let body = r#"{"models":[{"name":"models/gemini-test"}],"nextPageToken":"repeat"}"#;
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            }
        });
        let service = service("google-payg").unwrap();
        assert!(fetch_pages(&reqwest::Client::new(), &service, "test-key", &url, "google").await.is_err());
        server.join().unwrap();
    }

}
