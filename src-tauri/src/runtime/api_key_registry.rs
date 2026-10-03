use std::fs;
use std::path::{Path, PathBuf};

use chrono::{SecondsFormat, Utc};
#[cfg(not(test))]
use keyring::Entry;

use crate::errors::{AppError, FilesystemOperation};
use crate::models::api_key_registry::{
    ApiKeyRegistry, ApiKeyRegistryEntry, ApiKeySecretRef, ApiKeyUsage, CreateManualApiKeyRequest,
};
use crate::models::resource_organize::{OrganizedApiKey, PreparedApiKeyCandidate};
use crate::runtime::filesystem::replace_file_atomically_with_mode;

const KEYCHAIN_SERVICE: &str = "ageneat.api-key";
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

    if let Some(entry) = find_entry_by_value(&registry.entries, &value)? {
        return Ok(entry.clone());
    }

    let record_id = next_record_id(&registry.entries);
    let entry = ApiKeyRegistryEntry {
        display_name: provider_display_name(&provider_id),
        masked_value: mask_api_key(&value),
        origin: "manual".to_owned(),
        provider_id,
        record_id: record_id.clone(),
        secret_ref: secret_ref(&record_id),
        usages: Vec::new(),
    };
    write_secret(&entry.secret_ref, &value)?;
    registry.entries.push(entry.clone());
    if let Err(error) = write_registry_at_home(user_home, &registry) {
        let _ = delete_secret(&entry.secret_ref);
        return Err(error);
    }
    Ok(entry)
}

pub(crate) fn collect_scanned_api_keys(
    user_home: &Path,
    candidates: &[PreparedApiKeyCandidate],
) -> Result<Vec<OrganizedApiKey>, AppError> {
    if candidates.is_empty() {
        return Ok(Vec::new());
    }
    let mut registry = read_registry_at_home(user_home)?;
    let mut changed = false;
    let mut organized = Vec::new();

    for candidate in candidates
        .iter()
        .filter(|candidate| candidate.library_status == "new")
    {
        let value = validate_secret_value(&candidate.candidate.value)?;
        let base_url = candidate.candidate.base_url.clone();
        let entry = match find_entry_by_value(&registry.entries, &value)? {
            Some(existing) => existing.clone(),
            None => {
                let record_id = next_record_id(&registry.entries);
                let entry = ApiKeyRegistryEntry {
                    display_name: scanned_display_name(
                        base_url.as_deref(),
                        &candidate.candidate.key_name,
                    ),
                    masked_value: mask_api_key(&value),
                    origin: "scanned".to_owned(),
                    provider_id: scanned_provider_id(
                        base_url.as_deref(),
                        &candidate.candidate.key_name,
                    ),
                    record_id: record_id.clone(),
                    secret_ref: secret_ref(&record_id),
                    usages: Vec::new(),
                };
                write_secret(&entry.secret_ref, &value)?;
                registry.entries.push(entry.clone());
                changed = true;
                entry
            }
        };
        let usage = ApiKeyUsage {
            agent_id: candidate.candidate.agent_id.clone(),
            base_url: base_url.clone(),
            env_var: candidate.candidate.key_name.clone(),
            scope: "user".to_owned(),
            source_path: candidate.candidate.original_path.clone(),
        };
        if let Some(stored) = registry
            .entries
            .iter_mut()
            .find(|item| item.record_id == entry.record_id)
        {
            if !stored.usages.iter().any(|item| item == &usage) {
                stored.usages.push(usage);
                changed = true;
            }
        }
        organized.push(OrganizedApiKey {
            base_url,
            key_name: candidate.candidate.key_name.clone(),
            masked_value: candidate.masked_value.clone(),
            record_id: entry.record_id,
        });
    }
    if changed {
        write_registry_at_home(user_home, &registry)?;
    }
    Ok(organized)
}

pub(crate) fn scanned_api_key_exists(user_home: &Path, value: &str) -> Result<bool, AppError> {
    let value = validate_secret_value(value)?;
    let registry = read_registry_at_home(user_home)?;
    Ok(find_entry_by_value(&registry.entries, &value)?.is_some())
}

/// 清理初始化生成的注册信息及其 Keychain 项，避免留下不可见密钥。 / Cleans initialization-generated registry and Keychain entries to avoid orphaned secrets.
pub(crate) fn clear_api_key_registry(user_home: &Path) -> Result<(), AppError> {
    let path = registry_path(user_home);
    if !path.exists() {
        return Ok(());
    }
    let registry = read_registry_at_home(user_home)?;
    for entry in &registry.entries {
        delete_secret(&entry.secret_ref)?;
    }
    fs::remove_file(&path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Remove, &path, &error))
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

fn find_entry_by_value<'a>(
    entries: &'a [ApiKeyRegistryEntry],
    value: &str,
) -> Result<Option<&'a ApiKeyRegistryEntry>, AppError> {
    for entry in entries {
        // 无法读取已有密钥时不能判为新密钥，否则会重复入库。 / Unreadable stored secrets must not be treated as new keys.
        let secret = read_secret(&entry.secret_ref)?;
        if secret == value {
            return Ok(Some(entry));
        }
    }
    Ok(None)
}

fn secret_ref(record_id: &str) -> ApiKeySecretRef {
    ApiKeySecretRef {
        store: "macosKeychain".to_owned(),
        service: KEYCHAIN_SERVICE.to_owned(),
        account: record_id.to_owned(),
    }
}

fn write_secret(secret_ref: &ApiKeySecretRef, value: &str) -> Result<(), AppError> {
    #[cfg(test)]
    {
        test_secrets()
            .lock()
            .map_err(|_| AppError::operation_failed())?
            .insert(
                (secret_ref.service.clone(), secret_ref.account.clone()),
                value.to_owned(),
            );
        return Ok(());
    }
    #[cfg(not(test))]
    keychain_entry(secret_ref)?
        .set_password(value)
        .map_err(|_| AppError::operation_failed())
}

fn read_secret(secret_ref: &ApiKeySecretRef) -> Result<String, AppError> {
    #[cfg(test)]
    {
        return test_secrets()
            .lock()
            .map_err(|_| AppError::operation_failed())?
            .get(&(secret_ref.service.clone(), secret_ref.account.clone()))
            .cloned()
            .ok_or_else(AppError::not_found);
    }
    #[cfg(not(test))]
    keychain_entry(secret_ref)?
        .get_password()
        .map_err(|_| AppError::operation_failed())
}

fn delete_secret(secret_ref: &ApiKeySecretRef) -> Result<(), AppError> {
    #[cfg(test)]
    {
        test_secrets()
            .lock()
            .map_err(|_| AppError::operation_failed())?
            .remove(&(secret_ref.service.clone(), secret_ref.account.clone()));
        return Ok(());
    }
    #[cfg(not(test))]
    // 部分清理后允许重试；已不存在的条目视为删除成功。 / Allow retry after partial cleanup; absent credentials are already cleared.
    match keychain_entry(secret_ref)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(AppError::operation_failed()),
    }
}

#[cfg(not(test))]
fn keychain_entry(secret_ref: &ApiKeySecretRef) -> Result<Entry, AppError> {
    if secret_ref.store != "macosKeychain"
        || secret_ref.service != KEYCHAIN_SERVICE
        || !valid_record_id(&secret_ref.account)
    {
        return Err(AppError::invalid_request());
    }
    Entry::new(&secret_ref.service, &secret_ref.account).map_err(|_| AppError::operation_failed())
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

#[cfg(not(test))]
fn valid_record_id(value: &str) -> bool {
    value.len() <= 64
        && value.starts_with("api-key-")
        && value
            .bytes()
            .all(|item| item.is_ascii_alphanumeric() || item == b'-')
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

fn scanned_provider_id(base_url: Option<&str>, fallback: &str) -> String {
    let host = base_url
        .and_then(|url| url.split("://").nth(1))
        .and_then(|value| value.split('/').next())
        .unwrap_or("");
    let segments = host.split('.').collect::<Vec<_>>();
    if segments.len() >= 2 && !segments[segments.len() - 2].is_empty() {
        normalize_provider_id(segments[segments.len() - 2]).unwrap_or_else(|_| "unknown".to_owned())
    } else {
        normalize_provider_id(fallback).unwrap_or_else(|_| "unknown".to_owned())
    }
}

fn scanned_display_name(base_url: Option<&str>, fallback: &str) -> String {
    let provider_id = scanned_provider_id(base_url, fallback);
    if provider_id == "unknown" {
        "Imported key".to_owned()
    } else {
        provider_display_name(&provider_id)
    }
}

#[cfg(test)]
fn test_secrets() -> &'static std::sync::Mutex<std::collections::BTreeMap<(String, String), String>>
{
    static SECRETS: std::sync::OnceLock<
        std::sync::Mutex<std::collections::BTreeMap<(String, String), String>>,
    > = std::sync::OnceLock::new();
    SECRETS.get_or_init(|| std::sync::Mutex::new(std::collections::BTreeMap::new()))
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
    fn manual_entry_persists_only_a_keychain_reference() {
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
        assert_eq!(entry.secret_ref.store, "macosKeychain");
        assert!(registry["entries"][0].get("value").is_none());
        assert_eq!(registry["entries"][0]["maskedValue"], "sk-t••••••cret");
        fs::remove_dir_all(home).expect("应清理临时 Registry");
    }
    #[test]
    fn repeated_collection_reuses_record_and_missing_secret_blocks_writes() {
        let home = std::env::temp_dir().join(format!("ageneat-key-dedup-{}", uuid::Uuid::new_v4()));
        let id = format!("api-key-{}", uuid::Uuid::new_v4());
        let value = "fixture-dedup-secret";
        let entry = ApiKeyRegistryEntry {
            record_id: id.clone(), secret_ref: secret_ref(&id), display_name: "Fixture".into(),
            masked_value: mask_api_key(value), origin: "scanned".into(), provider_id: "fixture".into(), usages: vec![],
        };
        write_secret(&entry.secret_ref, value).unwrap();
        write_registry_at_home(&home, &ApiKeyRegistry { entries: vec![entry.clone()], schema_version: REGISTRY_SCHEMA_VERSION.into(), updated_at: String::new() }).unwrap();
        let candidate = PreparedApiKeyCandidate {
            candidate: crate::models::resource_organize::NativeApiKeyOrganizeCandidate {
                source: None, value: value.into(), base_url: None, agent_id: "claude".into(),
                base_url_key: None, key_name: "ANTHROPIC_AUTH_TOKEN".into(), original_path: ".claude/settings.json".into(),
            }, masked_value: mask_api_key(value), library_status: "new".into(),
        };
        assert!(scanned_api_key_exists(&home, &format!(" {value} ")).unwrap());
        for _ in 0..2 {
            let result = collect_scanned_api_keys(&home, &[candidate.clone()]).unwrap();
            assert_eq!(result[0].record_id, id);
        }
        let stored = read_registry_at_home(&home).unwrap();
        assert_eq!(stored.entries.len(), 1);
        assert_eq!(stored.entries[0].usages.len(), 1);
        let manual = CreateManualApiKeyRequest { provider_id: "fixture".into(), value: value.into() };
        assert_eq!(create_manual_api_key_at_home(&home, &manual).unwrap().record_id, id);
        delete_secret(&entry.secret_ref).unwrap();
        let before = fs::read(registry_path(&home)).unwrap();
        assert!(scanned_api_key_exists(&home, value).is_err());
        assert!(collect_scanned_api_keys(&home, &[candidate]).is_err());
        assert!(create_manual_api_key_at_home(&home, &manual).is_err());
        assert_eq!(fs::read(registry_path(&home)).unwrap(), before);
        fs::remove_dir_all(home).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn production_keyring_backend_is_persistent() {
        use keyring::credential::CredentialPersistence;
        assert!(matches!(keyring::default::default_credential_builder().persistence(), CredentialPersistence::UntilDelete));
    }

    #[test]
    fn cleanup_removes_referenced_secrets_and_allows_missing_entries() {
        let home = std::env::temp_dir().join(format!("ageneat-clear-{}", uuid::Uuid::new_v4()));
        let id = format!("api-key-{}", uuid::Uuid::new_v4());
        let reference = secret_ref(&id);
        let missing_id = format!("api-key-{}", uuid::Uuid::new_v4());
        let mut entry = ApiKeyRegistryEntry {
            record_id: id, secret_ref: reference.clone(), display_name: "Fixture".into(),
            masked_value: "***".into(), origin: "manual".into(), provider_id: "fixture".into(), usages: vec![],
        };
        write_secret(&reference, "cleanup-fixture").unwrap();
        let existing = entry.clone();
        entry.record_id = missing_id.clone();
        entry.secret_ref = secret_ref(&missing_id);
        write_registry_at_home(&home, &ApiKeyRegistry { entries: vec![existing, entry], schema_version: REGISTRY_SCHEMA_VERSION.into(), updated_at: String::new() }).unwrap();
        clear_api_key_registry(&home).unwrap();
        assert!(!registry_path(&home).exists());
        assert!(read_secret(&reference).is_err());
        clear_api_key_registry(&home).unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn cleanup_preserves_unreadable_registry() {
        let home = std::env::temp_dir().join(format!("ageneat-clear-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat/secrets")).unwrap();
        fs::write(registry_path(&home), "invalid json").unwrap();
        assert!(clear_api_key_registry(&home).is_err());
        assert_eq!(fs::read_to_string(registry_path(&home)).unwrap(), "invalid json");
        fs::remove_dir_all(home).unwrap();
    }

}
