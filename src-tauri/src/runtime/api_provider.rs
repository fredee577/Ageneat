use crate::errors::AppError;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiService {
    pub id: String,
    pub provider_id: String,
    pub models_url: String,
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
pub struct ApiModel { pub id: String, pub name: String }

fn failure(reason: &str) -> AppError { AppError::operation_failed().with_reason(reason) }

pub(crate) fn parse_models(bytes: &[u8]) -> Result<Vec<ApiModel>, AppError> {
    let body: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| failure("invalidResponse"))?;
    let data = body.get("data").and_then(|value| value.as_array()).ok_or_else(|| failure("invalidResponse"))?;
    let mut seen = std::collections::HashSet::new();
    let mut models = Vec::new();
    for item in data {
        let id = item.get("id").and_then(|value| value.as_str()).filter(|id| !id.trim().is_empty() && id.len() <= 256 && !id.chars().any(char::is_control)).ok_or_else(|| failure("invalidResponse"))?;
        if seen.insert(id.to_owned()) {
            let name = item.get("name").or_else(|| item.get("display_name")).and_then(|value| value.as_str()).filter(|name| !name.trim().is_empty() && name.len() <= 256 && !name.chars().any(char::is_control)).unwrap_or(id);
            models.push(ApiModel { id: id.into(), name: name.into() });
        }
        if models.len() > 2000 { return Err(failure("invalidResponse")); }
    }
    Ok(models)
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
    let secret = super::api_key_registry::validate_secret_value(&request.value)?;
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20))
        .connect_timeout(std::time::Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("Ageneat/", env!("CARGO_PKG_VERSION")))
        .build().map_err(|_| failure("network"))?;
    let mut response = client.get(&service.models_url).bearer_auth(&secret).send().await
        .map_err(|error| failure(if error.is_timeout() { "timeout" } else { "network" }))?;
    if !response.status().is_success() {
        // 不回传服务端正文，避免错误响应回显密钥。 / Never return server bodies that may echo credentials.
        let reason = match response.status().as_u16() {
            401 => "unauthorized", 402 | 403 => "forbidden", 429 => "rateLimited",
            404 | 405 => "unsupported", _ => "server",
        };
        return Err(model_request_failure(reason, &service, &secret, response.status().as_u16()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| failure(if error.is_timeout() { "timeout" } else { "network" }))? {
        if bytes.len() + chunk.len() > 1024 * 1024 { return Err(failure("invalidResponse")); }
        bytes.extend_from_slice(&chunk);
    }
    parse_models(&bytes)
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
}
