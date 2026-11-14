use std::fs;
use std::path::{Path, PathBuf};

use chrono::{SecondsFormat, Utc};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::api_key_registry::{
    ApiKeyRegistry, ApiKeyRegistryEntry, CreateManualApiKeyRequest,
};
use crate::runtime::filesystem::replace_file_atomically_with_mode;

const REGISTRY_SCHEMA_VERSION: &str = "1.2";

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
    let service = super::api_provider::service(&request.service_id)?;
    if service.provider_id != provider_id || request.display_name.len() > 128 || request.note.len() > 2000
        || request.display_name.chars().any(char::is_control) || request.note.chars().any(char::is_control) {
        return Err(AppError::invalid_request());
    }
    let value = validate_secret_value(&request.value)?;
    let mut registry = read_registry_at_home(user_home)?;

    if let Some(entry) = registry.entries.iter().find(|entry| entry.value == value && entry.service_id == service.id) {
        return Ok(entry.clone());
    }

    let requested_name = if request.display_name.trim().is_empty() { provider_display_name(&provider_id) } else { request.display_name.trim().to_owned() };
    let display_name = unique_display_name(&requested_name, &registry.entries);
    let record_id = next_record_id(&registry.entries);
    let entry = ApiKeyRegistryEntry {
        display_name,
        service_id: service.id,
        note: request.note.trim().to_owned(),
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

// 写入锁内分配名称，避免并发添加产生重名。 / Allocate names under the write lock to avoid concurrent collisions.
fn unique_display_name(name: &str, entries: &[ApiKeyRegistryEntry]) -> String {
    let exists = |candidate: &str| entries.iter().any(|entry| entry.display_name.trim().eq_ignore_ascii_case(candidate));
    if !exists(name) { return name.to_owned(); }
    let base = name.rsplit_once('-').filter(|(_, suffix)| suffix.len() >= 2 && suffix.bytes().all(|b| b.is_ascii_digit())).map_or(name, |(base, _)| base);
    for index in 1.. {
        let suffix = format!("-{index:02}");
        let mut end = base.len().min(128 - suffix.len());
        while !base.is_char_boundary(end) { end -= 1; }
        let candidate = format!("{}{}", &base[..end], suffix);
        if !exists(&candidate) { return candidate; }
    }
    unreachable!()
}

pub(crate) fn read_api_key_value(record_id: &str) -> Result<String, AppError> {
    if record_id.is_empty() || record_id.len() > 128 { return Err(AppError::invalid_request()); }
    let home = crate::platform::current_user_home()?;
    read_api_key_value_at_home(&home, record_id)
}

fn read_api_key_value_at_home(home: &Path, record_id: &str) -> Result<String, AppError> {
    read_registry_at_home(home)?.entries.into_iter().find(|entry| entry.record_id == record_id)
        .map(|entry| entry.value).ok_or_else(AppError::invalid_request)
}

pub(crate) fn update_api_key_name(record_id: &str, name: &str) -> Result<String, AppError> {
    let home = crate::platform::current_user_home()?;
    update_api_key_name_at_home(&home, record_id, name)
}

fn update_api_key_name_at_home(home: &Path, record_id: &str, name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if record_id.is_empty() || record_id.len() > 128 || name.is_empty() || name.len() > 128 || name.chars().any(char::is_control) {
        return Err(AppError::invalid_request());
    }
    let mut registry = read_registry_at_home(home)?;
    let index = registry.entries.iter().position(|entry| entry.record_id == record_id).ok_or_else(AppError::invalid_request)?;
    // 排除自身后复用重名后缀规则，记录标识及关联保持不变。 / Exclude self and reuse name suffix rules without changing identity or associations.
    let others = registry.entries.iter().filter(|entry| entry.record_id != record_id).cloned().collect::<Vec<_>>();
    let name = unique_display_name(name, &others);
    registry.entries[index].display_name = name.clone();
    write_registry_at_home(home, &registry)?;
    Ok(name)
}

pub(crate) fn update_api_key_note(record_id: &str, note: &str) -> Result<String, AppError> {
    let home = crate::platform::current_user_home()?;
    update_api_key_note_at_home(&home, record_id, note)
}

fn update_api_key_note_at_home(home: &Path, record_id: &str, note: &str) -> Result<String, AppError> {
    if record_id.is_empty() || record_id.len() > 128 || note.len() > 2000 || note.chars().any(char::is_control) {
        return Err(AppError::invalid_request());
    }
    let mut registry = read_registry_at_home(home)?;
    let entry = registry.entries.iter_mut().find(|entry| entry.record_id == record_id).ok_or_else(AppError::invalid_request)?;
    // 仅修改备注，保留密钥、服务及使用记录。 / Update only the note, preserving credentials, service and usages.
    let note = note.trim().to_owned();
    entry.note = note.clone();
    write_registry_at_home(home, &registry)?;
    Ok(note)
}

pub(crate) fn api_key_exists(value: &str) -> Result<bool, AppError> {
    let home = crate::platform::current_user_home()?;
    api_key_exists_at_home(&home, value)
}

fn api_key_exists_at_home(home: &Path, value: &str) -> Result<bool, AppError> {
    let value = validate_secret_value(value)?;
    // 仅返回存在性，Library 的明文密钥不传回界面。 / Return existence only; never expose stored credentials to the UI.
    Ok(read_registry_at_home(home)?.entries.iter().any(|entry| entry.value == value))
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

// 密钥文件及父目录不能通过链接重定向。 / Credentials and their parents must not redirect through symlinks.
fn validate_registry_path(home: &Path) -> Result<(), AppError> {
    for path in [home.join(".ageneat"), home.join(".ageneat/secrets"), registry_path(home)] {
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_symlink() => return Err(AppError::path_out_of_bounds()),
            Ok(_) => {},
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
            Err(error) => return Err(AppError::filesystem(FilesystemOperation::Read, &path, &error)),
        }
    }
    Ok(())
}

fn read_registry_at_home(user_home: &Path) -> Result<ApiKeyRegistry, AppError> {
    validate_registry_path(user_home)?;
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
    validate_registry_path(user_home)?;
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

pub(crate) fn validate_secret_value(value: &str) -> Result<String, AppError> {
    let value = value.trim().to_owned();
    if value.is_empty() || value.len() > 8 * 1024 || value.chars().any(char::is_control) {
        return Err(AppError::invalid_request());
    }
    Ok(value)
}

fn next_record_id(_entries: &[ApiKeyRegistryEntry]) -> String {
    // 不复用已删除记录的标识，避免 Lock 关联到另一把密钥。 / Never reuse deleted IDs referenced by locks.
    format!("api-key-{}", uuid::Uuid::new_v4())
}
pub(crate) fn read_entry_at_home(home: &Path, record_id: &str) -> Result<ApiKeyRegistryEntry, AppError> {
    read_registry_at_home(home)?.entries.into_iter().find(|entry| entry.record_id == record_id).ok_or_else(AppError::invalid_request)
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
                service_id: "deepseek-payg".into(), ..Default::default()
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
        let manual = CreateManualApiKeyRequest { provider_id: "deepseek".into(), value: "fixture-dedup-secret".into(), service_id: "deepseek-payg".into(), ..Default::default() };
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
    pub(crate) record_id: String,
    display_name: String,
    provider_id: String,
    service_id: String,
    masked_value: String,
    note: String,
    usages: Vec<crate::models::api_key_registry::ApiKeyUsage>,
}

// 列表仅返回展示信息及掩码，不传输密钥正文。 / Return display metadata and masks only, never plaintext keys.
pub(crate) fn list_api_keys() -> Result<Vec<ApiKeySummary>, AppError> {
    let home = crate::platform::current_user_home()?;
    list_api_keys_at_home(&home)
}

pub(crate) fn list_api_keys_at_home(home: &Path) -> Result<Vec<ApiKeySummary>, AppError> {
    Ok(read_registry_at_home(home)?.entries.into_iter().map(|entry| ApiKeySummary {
        record_id: entry.record_id, display_name: entry.display_name,
        provider_id: entry.provider_id, service_id: entry.service_id,
        masked_value: mask_api_key(&entry.value), note: entry.note, usages: entry.usages,
    }).collect())
}

#[cfg(test)]
#[test]
fn list_summaries_omits_values_and_does_not_create_missing_registry() {
    let home = std::env::temp_dir().join(format!("ageneat-key-list-{}", uuid::Uuid::new_v4()));
    assert!(list_api_keys_at_home(&home).unwrap().is_empty());
    assert!(!home.exists());
    create_manual_api_key_at_home(&home, &CreateManualApiKeyRequest { provider_id: "deepseek".into(), value: "test-secret-12345678".into(), service_id: "deepseek-payg".into(), ..Default::default() }).unwrap();
    let bytes = fs::read(registry_path(&home)).unwrap();
    let summaries = serde_json::to_value(list_api_keys_at_home(&home).unwrap()).unwrap();
    assert_eq!(summaries[0]["displayName"], "Deepseek");
    assert!(summaries[0].get("value").is_none());
    assert_eq!(summaries[0]["providerId"], "deepseek");
    assert_eq!(summaries[0]["serviceId"], "deepseek-payg");
    assert!(!summaries.to_string().contains("test-secret-12345678"));
    assert_eq!(bytes, fs::read(registry_path(&home)).unwrap());
    fs::remove_dir_all(home).unwrap();
}

#[cfg(test)]
mod import_tests {
    use super::*;
    fn request() -> CreateManualApiKeyRequest {
        CreateManualApiKeyRequest { provider_id: "kimi".into(), service_id: "kimi-payg-china".into(), display_name: " Personal Kimi ".into(), note: " note ".into(), value: "test-only-key".into() }
    }
    #[test]
    fn persists_service_fields_and_deduplicates_within_service_only() {
        let home = std::env::temp_dir().join(format!("ageneat-key-service-{}", uuid::Uuid::new_v4()));
        let mut input = request();
        let first = create_manual_api_key_at_home(&home, &input).unwrap();
        assert_eq!(first.display_name, "Personal Kimi");
        assert_eq!(first.note, "note");
        assert_eq!(first.service_id, input.service_id);
        assert_eq!(create_manual_api_key_at_home(&home, &input).unwrap().record_id, first.record_id);
        input.service_id = "kimi-coding-china".into();
        assert_ne!(create_manual_api_key_at_home(&home, &input).unwrap().record_id, first.record_id);
        let dto = serde_json::to_value(crate::models::api_key_registry::ApiKeyCreated::from(first)).unwrap();
        assert!(dto.get("value").is_none());
        assert!(!dto.to_string().contains("test-only-key"));
        assert_eq!(read_registry_at_home(&home).unwrap().entries.len(), 2);
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(registry_path(&home)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn reads_only_requested_key_without_modifying_registry() {
        let home = std::env::temp_dir().join(format!("ageneat-key-reveal-{}", uuid::Uuid::new_v4()));
        let entry = create_manual_api_key_at_home(&home, &request()).unwrap();
        let before = fs::read(registry_path(&home)).unwrap();
        assert_eq!(read_api_key_value_at_home(&home, &entry.record_id).unwrap(), entry.value);
        assert!(read_api_key_value_at_home(&home, "missing").is_err());
        assert_eq!(before, fs::read(registry_path(&home)).unwrap());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn duplicate_check_compares_full_key_without_writing() {
        let home = std::env::temp_dir().join(format!("ageneat-key-exists-{}", uuid::Uuid::new_v4()));
        let input = request();
        assert!(!api_key_exists_at_home(&home, &input.value).unwrap());
        assert!(!home.exists());
        create_manual_api_key_at_home(&home, &input).unwrap();
        let before = fs::read(registry_path(&home)).unwrap();
        assert!(api_key_exists_at_home(&home, &format!(" {} ", input.value)).unwrap());
        assert!(!api_key_exists_at_home(&home, "different-key").unwrap());
        assert_eq!(before, fs::read(registry_path(&home)).unwrap());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn duplicate_names_receive_incrementing_suffixes() {
        let home = std::env::temp_dir().join(format!("ageneat-key-names-{}", uuid::Uuid::new_v4()));
        let mut input = request();
        input.display_name = "deepseek".into();
        for (index, expected) in ["deepseek", "deepseek-01", "deepseek-02", "deepseek-03"].iter().enumerate() {
            input.value = format!("test-key-{index}");
            let entry = create_manual_api_key_at_home(&home, &input).unwrap();
            assert_eq!(&entry.display_name, expected);
            assert_eq!(create_manual_api_key_at_home(&home, &input).unwrap().record_id, entry.record_id);
        }
        input.display_name = "deepseek-01".into();
        input.value = "another-key".into();
        assert_eq!(create_manual_api_key_at_home(&home, &input).unwrap().display_name, "deepseek-04");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn invalid_service_or_secret_never_creates_registry() {
        let home = std::env::temp_dir().join(format!("ageneat-key-invalid-{}", uuid::Uuid::new_v4()));
        let mut input = request(); input.provider_id = "deepseek".into();
        assert!(create_manual_api_key_at_home(&home, &input).is_err());
        input = request(); input.service_id = "arbitrary".into();
        assert!(create_manual_api_key_at_home(&home, &input).is_err());
        input = request(); input.value = "invalid\nkey".into();
        assert!(create_manual_api_key_at_home(&home, &input).is_err());
        assert!(!home.exists());
    }
    #[cfg(unix)]
    #[test]
    fn registry_rejects_redirected_secrets_directory() {
        let home = std::env::temp_dir().join(format!("ageneat-key-link-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::create_dir(home.join("outside")).unwrap();
        std::os::unix::fs::symlink(home.join("outside"), home.join(".ageneat/secrets")).unwrap();
        assert!(create_manual_api_key_at_home(&home, &request()).is_err());
        assert!(!home.join("outside/api-registry.json").exists());
        fs::remove_dir_all(home).unwrap();
    }
}

#[cfg(test)]
#[test]
fn note_updates_preserve_credentials_and_reject_invalid_writes() {
    let home = std::env::temp_dir().join(format!("ageneat-note-{}", uuid::Uuid::new_v4()));
    let entry = create_manual_api_key_at_home(&home, &CreateManualApiKeyRequest { provider_id: "deepseek".into(), service_id: "deepseek-payg".into(), value: "fixture-note-key".into(), ..Default::default() }).unwrap();
    let mut expected = serde_json::to_value(&entry).unwrap();
    assert_eq!(update_api_key_note_at_home(&home, &entry.record_id, " Updated note ").unwrap(), "Updated note");
    expected["note"] = serde_json::json!("Updated note");
    assert_eq!(serde_json::to_value(&read_registry_at_home(&home).unwrap().entries[0]).unwrap(), expected);
    let before = fs::read(registry_path(&home)).unwrap();
    for (id, note) in [("missing", "note"), (entry.record_id.as_str(), "bad\nnote"), (entry.record_id.as_str(), "测".repeat(700).as_str())] {
        assert!(update_api_key_note_at_home(&home, id, note).is_err());
        assert_eq!(fs::read(registry_path(&home)).unwrap(), before);
    }
    assert_eq!(update_api_key_note_at_home(&home, &entry.record_id, "").unwrap(), "");
    assert!(list_api_keys_at_home(&home).unwrap()[0].note.is_empty());
    fs::remove_dir_all(home).unwrap();
}

#[cfg(test)]
#[test]
fn name_updates_preserve_identity_and_handle_collisions() {
    let home = std::env::temp_dir().join(format!("ageneat-name-{}", uuid::Uuid::new_v4()));
    let mut input = CreateManualApiKeyRequest { provider_id: "deepseek".into(), service_id: "deepseek-payg".into(), display_name: "Work".into(), value: "fixture-name-key".into(), ..Default::default() };
    let entry = create_manual_api_key_at_home(&home, &input).unwrap();
    input.value = "other-fixture-key".into();
    input.display_name = "Personal".into();
    let other = create_manual_api_key_at_home(&home, &input).unwrap();
    assert_eq!(update_api_key_name_at_home(&home, &entry.record_id, " Work ").unwrap(), "Work");
    assert_eq!(update_api_key_name_at_home(&home, &entry.record_id, "Personal").unwrap(), "Personal-01");
    let mut expected = serde_json::to_value(&entry).unwrap();
    expected["displayName"] = serde_json::json!("Personal-01");
    let registry = read_registry_at_home(&home).unwrap();
    assert_eq!(serde_json::to_value(&registry.entries[0]).unwrap(), expected);
    assert_eq!(serde_json::to_value(&registry.entries[1]).unwrap(), serde_json::to_value(other).unwrap());
    let before = fs::read(registry_path(&home)).unwrap();
    for (id, name) in [("missing", "Name"), (entry.record_id.as_str(), " "), (entry.record_id.as_str(), "bad\nname"), (entry.record_id.as_str(), "测".repeat(43).as_str())] {
        assert!(update_api_key_name_at_home(&home, id, name).is_err());
        assert_eq!(fs::read(registry_path(&home)).unwrap(), before);
    }
    assert_eq!(list_api_keys_at_home(&home).unwrap()[0].display_name, "Personal-01");
    fs::remove_dir_all(home).unwrap();
}

pub(crate) fn remove_api_key_at_home(home: &Path, record_id: &str) -> Result<(), AppError> {
    if record_id.is_empty() || record_id.len() > 128 { return Err(AppError::invalid_request()); }
    let mut registry = read_registry_at_home(home)?;
    let index = registry.entries.iter().position(|entry| entry.record_id == record_id).ok_or_else(AppError::not_found)?;
    // 只删除本地管理记录，不修改已配置的 Agent。 / Remove only the registry entry, preserving configured agents.
    super::library_archive::set(home, &format!("apiKey/{record_id}"), false)?;
    registry.entries.remove(index);
    write_registry_at_home(home, &registry)
}

#[cfg(test)]
mod deletion_tests {
    use super::*;
    #[test]
    fn direct_delete_preserves_other_keys_and_rejects_missing_ids() {
        let home = std::env::temp_dir().join(format!("key-delete-{}", uuid::Uuid::new_v4()));
        let first = create_manual_api_key_at_home(&home, &CreateManualApiKeyRequest { provider_id: "deepseek".into(), service_id: "deepseek-payg".into(), value: "sk-first-test-secret".into(), ..Default::default() }).unwrap();
        let second = create_manual_api_key_at_home(&home, &CreateManualApiKeyRequest { provider_id: "deepseek".into(), service_id: "deepseek-payg".into(), value: "sk-second-test-secret".into(), ..Default::default() }).unwrap();
        super::super::library_archive::set(&home, &format!("apiKey/{}", first.record_id), true).unwrap();
        remove_api_key_at_home(&home, &first.record_id).unwrap();
        assert!(super::super::library_archive::read(&home).unwrap().entries.is_empty());
        let registry = read_registry_at_home(&home).unwrap();
        assert_eq!(registry.entries.len(), 1);
        assert_eq!(registry.entries[0].value, second.value);
        let before = fs::read(registry_path(&home)).unwrap();
        assert!(remove_api_key_at_home(&home, &first.record_id).is_err());
        assert_eq!(fs::read(registry_path(&home)).unwrap(), before);
        fs::remove_dir_all(home).unwrap();
    }
}
