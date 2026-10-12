use std::fs;
use std::path::{Path, PathBuf};

use chrono::{SecondsFormat, Utc};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::api_key_registry::{
    ApiKeyRegistry, ApiKeyRegistryEntry, CreateManualApiKeyRequest,
};
use crate::runtime::filesystem::replace_file_atomically_with_mode;

const REGISTRY_SCHEMA_VERSION: &str = "1.1";

pub(crate) fn create_manual_api_key(
    request: &CreateManualApiKeyRequest,
) -> Result<ApiKeyRegistryEntry, AppError> {
    let user_home = crate::platform::current_user_home()?;
    create_manual_api_key_at_home(&user_home, request)
}

pub(crate) fn create_manual_api_key_at_home(
    user_home: &Path,
    request: &CreateManualApiKeyRequest,
) -> Result<ApiKeyRegistryEntry, AppError> {
    let provider_id = normalize_provider_id(&request.provider_id)?;
    let value = validate_secret_value(&request.value)?;
    let mut registry = read_registry_at_home(user_home)?;

    if let Some(entry) = find_entry_by_value(&registry.entries, &value) {
        return Ok(entry.clone());
    }

    let record_id = next_record_id(&registry.entries);
    let entry = ApiKeyRegistryEntry {
        display_name: provider_display_name(&provider_id),
        masked_value: mask_api_key(&value),
        origin: "manual".to_owned(),
        provider_id,
        record_id: record_id.clone(),
        value: value.clone(),
        usages: Vec::new(),
    };
    registry.entries.push(entry.clone());
    write_registry_at_home(user_home, &registry)?;
    Ok(entry)
}

pub(crate) fn mask_api_key(value: &str) -> String {
    let characters = value.chars().collect::<Vec<_>>();
    if characters.len() <= 4 {
        return "•".repeat(characters.len());
    }
    let visible_length = usize::min(4, (characters.len() - 1) / 2);
    let hidden_length = characters.len() - visible_length * 2;
    format!(
        "{}{}{}",
        characters[..visible_length].iter().collect::<String>(),
        "•".repeat(hidden_length),
        characters[characters.len() - visible_length..]
            .iter()
            .collect::<String>()
    )
}

fn registry_path(user_home: &Path) -> PathBuf {
    user_home.join(".ageneat/secrets/api-registry.json")
}

fn read_registry_at_home(user_home: &Path) -> Result<ApiKeyRegistry, AppError> {
    let path = registry_path(user_home);
    if !path.exists() {
        return Ok(ApiKeyRegistry {
            entries: Vec::new(),
            schema_version: REGISTRY_SCHEMA_VERSION.to_owned(),
            updated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        });
    }
    let mut registry: ApiKeyRegistry = serde_json::from_slice(
        &fs::read(&path)
            .map_err(|error| AppError::filesystem(FilesystemOperation::Read, &path, &error))?,
    )
    .map_err(|_| AppError::precondition_failed())?;
    for entry in &mut registry.entries {
        for usage in &mut entry.usages {
            usage.scope = normalize_usage_scope(&usage.scope)?;
        }
    }
    Ok(registry)
}

fn normalize_usage_scope(value: &str) -> Result<String, AppError> {
    match value {
        "user" => Ok("user".to_owned()),
        "project" => Ok("project".to_owned()),
        _ => Err(AppError::precondition_failed()),
    }
}

fn write_registry_at_home(user_home: &Path, registry: &ApiKeyRegistry) -> Result<(), AppError> {
    let path = registry_path(user_home);
    let parent = path.parent().ok_or_else(AppError::operation_failed)?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, parent, &error))?;
    #[cfg(unix)]
    fs::set_permissions(parent, std::os::unix::fs::PermissionsExt::from_mode(0o700))
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, parent, &error))?;
    let mut next = registry.clone();
    next.schema_version = REGISTRY_SCHEMA_VERSION.to_owned();
    next.updated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
    replace_file_atomically_with_mode(
        &path,
        &serde_json::to_vec_pretty(&next).map_err(|_| AppError::operation_failed())?,
        Some(0o600),
    )
}

fn find_entry_by_value<'a>(entries: &'a [ApiKeyRegistryEntry], value: &str) -> Option<&'a ApiKeyRegistryEntry> {
    entries.iter().find(|entry| entry.value == value)
}

fn normalize_provider_id(value: &str) -> Result<String, AppError> {
    let normalized = value.trim().to_ascii_lowercase();
    if normalized.is_empty()
        || normalized.len() > 64
        || !normalized
            .bytes()
            .all(|item| item.is_ascii_alphanumeric() || item == b'-')
    {
        return Err(AppError::invalid_request());
    }
    Ok(normalized)
}

fn validate_secret_value(value: &str) -> Result<String, AppError> {
    let value = value.trim().to_owned();
    if value.is_empty() || value.len() > 8 * 1024 || value.chars().any(char::is_control) {
        return Err(AppError::invalid_request());
    }
    Ok(value)
}

fn next_record_id(entries: &[ApiKeyRegistryEntry]) -> String {
    let next = entries
        .iter()
        .filter_map(|entry| {
            entry
                .record_id
                .strip_prefix("api-key-")?
                .parse::<u64>()
                .ok()
        })
        .max()
        .unwrap_or_default()
        + 1;
    format!("api-key-{next:06}")
}

fn provider_display_name(provider_id: &str) -> String {
    provider_id
        .split('-')
        .map(|part| {
            let mut characters = part.chars();
            match characters.next() {
                Some(first) => first.to_uppercase().collect::<String>() + characters.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_api_key_without_retaining_plaintext() {
        assert_eq!(mask_api_key("secret-value"), "secr••••alue");
        assert_eq!(mask_api_key("abcd"), "••••");
    }

    #[test]
    fn normalizes_manual_provider_id() {
        assert_eq!(normalize_provider_id(" DeepSeek ").unwrap(), "deepseek");
        assert!(normalize_provider_id("Deep Seek").is_err());
    }

    #[test]
    fn manual_entry_persists_plaintext_value() {
        let home =
            std::env::temp_dir().join(format!("ageneat-api-key-registry-{}", uuid::Uuid::new_v4()));
        let entry = create_manual_api_key_at_home(
            &home,
            &CreateManualApiKeyRequest {
                provider_id: "deepseek".to_owned(),
                value: "sk-test-secret".to_owned(),
            },
        )
        .expect("手动 Key 应可入库");
        let bytes = fs::read(home.join(".ageneat/secrets/api-registry.json"))
            .expect("应写入 API Key Registry");
        let registry: serde_json::Value =
            serde_json::from_slice(&bytes).expect("Registry 应为 JSON");
        assert_eq!(entry.value, "sk-test-secret");
        assert_eq!(registry["entries"][0]["value"], "sk-test-secret");
        assert_eq!(registry["entries"][0]["maskedValue"], "sk-t••••••cret");
        fs::remove_dir_all(home).expect("应清理临时 Registry");
    }
    #[test]
    fn repeated_manual_import_reuses_record_and_invalid_registry_blocks_writes() {
        let home = std::env::temp_dir().join(format!("ageneat-key-dedup-{}", uuid::Uuid::new_v4()));
        let manual = CreateManualApiKeyRequest { provider_id: "fixture".into(), value: "fixture-dedup-secret".into() };
        let entry = create_manual_api_key_at_home(&home, &manual).unwrap();
        for _ in 0..2 {
            assert_eq!(create_manual_api_key_at_home(&home, &manual).unwrap().record_id, entry.record_id);
        }
        let registry = read_registry_at_home(&home).unwrap();
        assert_eq!(registry.entries.len(), 1);
        assert_eq!(registry.entries[0].origin, "manual");
        assert!(registry.entries[0].usages.is_empty());
        fs::write(registry_path(&home), "invalid json").unwrap();
        let before = fs::read(registry_path(&home)).unwrap();
        assert!(create_manual_api_key_at_home(&home, &manual).is_err());
        assert_eq!(fs::read(registry_path(&home)).unwrap(), before);
        fs::remove_dir_all(home).unwrap();
    }

}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApiKeySummary {
    record_id: String,
    display_name: String,
}

// 列表仅返回身份和名称，不传输密钥正文。
pub(crate) fn list_api_keys() -> Result<Vec<ApiKeySummary>, AppError> {
    let home = crate::platform::current_user_home()?;
    list_api_keys_at_home(&home)
}

fn list_api_keys_at_home(home: &Path) -> Result<Vec<ApiKeySummary>, AppError> {
    Ok(read_registry_at_home(home)?.entries.into_iter().map(|entry| ApiKeySummary {
        record_id: entry.record_id, display_name: entry.display_name,
    }).collect())
}

#[cfg(test)]
#[test]
fn list_summaries_omits_values_and_does_not_create_missing_registry() {
    let home = std::env::temp_dir().join(format!("ageneat-key-list-{}", uuid::Uuid::new_v4()));
    assert!(list_api_keys_at_home(&home).unwrap().is_empty());
    assert!(!home.exists());
    create_manual_api_key_at_home(&home, &CreateManualApiKeyRequest { provider_id: "example".into(), value: "test-secret-12345678".into() }).unwrap();
    let bytes = fs::read(registry_path(&home)).unwrap();
    let summaries = serde_json::to_value(list_api_keys_at_home(&home).unwrap()).unwrap();
    assert_eq!(summaries[0]["displayName"], "Example");
    assert!(summaries[0].get("value").is_none());
    assert_eq!(summaries[0].as_object().unwrap().len(), 2);
    assert_eq!(bytes, fs::read(registry_path(&home)).unwrap());
    fs::remove_dir_all(home).unwrap();
}
