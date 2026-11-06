use std::{collections::BTreeMap, fs, path::Path};
use serde::{Deserialize, Serialize};
use crate::errors::AppError;
use super::{library::{guarded_library_path, read_text}, constants::MAX_TEXT_FILE_BYTES, filesystem::replace_file_atomically};

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ArchiveState { pub entries: BTreeMap<String, ArchiveEntry> }
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ArchiveEntry { pub archived_at: String }

// 仅保存显示偏好，不修改资源及其引用。 / Store visibility only; never mutate resources or references.
pub(crate) fn read(home: &Path) -> Result<ArchiveState, AppError> {
    let path = guarded_library_path(home, "archive.json")?;
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(ArchiveState::default()),
        Err(_) => return Err(AppError::operation_failed()),
        Ok(_) => {}
    }
    let mut budget = MAX_TEXT_FILE_BYTES;
    serde_json::from_str(&read_text(&path, &mut budget)?).map_err(|_| AppError::invalid_request())
}
pub(crate) fn set(home: &Path, id: &str, archived: bool) -> Result<ArchiveState, AppError> {
    let (kind, name) = id.split_once('/').ok_or_else(AppError::invalid_request)?;
    if !["skill", "instruction", "plugin", "mcp", "preset", "apiKey"].contains(&kind) || name.is_empty() || id.len() > 2048 || id.chars().any(char::is_control) {
        return Err(AppError::invalid_request());
    }
    let mut state = read(home)?;
    if archived {
        let exists = if kind == "apiKey" {
            super::api_key_registry::list_api_keys_at_home(home)?.iter().any(|key| key.record_id == name)
        } else {
            // Preset 只在完整目录中登记，不属于实体路径索引。 / Presets belong to the full catalog, not the entity path index.
            super::library::discover_library(home)?.catalog.resources.iter().any(|resource| resource.id == id)
        };
        if !exists { return Err(AppError::not_found()); }
        state.entries.entry(id.to_owned()).or_insert_with(|| ArchiveEntry { archived_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true) });
    } else if state.entries.remove(id).is_none() { return Ok(state); }
    let path = guarded_library_path(home, "archive.json")?;
    fs::create_dir_all(path.parent().ok_or_else(AppError::operation_failed)?).map_err(|_| AppError::operation_failed())?;
    let bytes = serde_json::to_vec_pretty(&state).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    replace_file_atomically(&path, &bytes)?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Home(std::path::PathBuf);
    impl Home {
        fn new() -> Self {
            let home = Self(std::env::temp_dir().join(format!("archive-test-{}", uuid::Uuid::new_v4())));
            fs::create_dir_all(home.0.join(".ageneat/library/instructions")).unwrap();
            fs::write(home.0.join(".ageneat/library/instructions/example.md"), "---\nresourceId: instruction/example\ntype: instruction\n---\nHello").unwrap();
            home
        }
    }
    impl Drop for Home { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
    #[test]
    fn archive_roundtrip_preserves_files_and_catalog() {
        let home = Home::new();
        let path = home.0.join(".ageneat/library/instructions/example.md");
        let original = fs::read(&path).unwrap();
        assert!(read(&home.0).unwrap().entries.is_empty());
        let first = set(&home.0, "instruction/example", true).unwrap();
        let timestamp = &first.entries["instruction/example"].archived_at;
        assert_eq!(&set(&home.0, "instruction/example", true).unwrap().entries["instruction/example"].archived_at, timestamp);
        assert_eq!(fs::read(path).unwrap(), original);
        assert!(super::super::library::discover_library(&home.0).unwrap().path("instruction/example").unwrap().is_some());
        assert!(set(&home.0, "instruction/example", false).unwrap().entries.is_empty());
        assert!(read(&home.0).unwrap().entries.is_empty());
    }
    #[test]
    fn archives_preset_without_changing_definition_or_references() {
        let home = Home::new();
        let path = home.0.join(".ageneat/library/presets/initial-codex.json");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let original = serde_json::to_vec(&serde_json::json!({
            "resourceId": "preset/initial-codex", "type": "preset", "name": "Previous setup · Codex",
            "agentId": "codex", "resources": [{"resourceId": "instruction/example", "order": 0}]
        })).unwrap();
        fs::write(&path, &original).unwrap();
        let inventory = super::super::library::discover_library(&home.0).unwrap();
        assert!(inventory.catalog.resources.iter().any(|item| item.id == "preset/initial-codex"));
        assert!(set(&home.0, "preset/initial-codex", true).unwrap().entries.contains_key("preset/initial-codex"));
        assert_eq!(fs::read(&path).unwrap(), original);
        assert!(set(&home.0, "preset/initial-codex", false).unwrap().entries.is_empty());
        assert_eq!(fs::read(path).unwrap(), original);
    }
    #[test]
    fn refuses_missing_resources_and_corrupt_state() {
        let home = Home::new();
        assert!(set(&home.0, "instruction/missing", true).is_err());
        assert!(set(&home.0, "unknown/example", true).is_err());
        fs::write(home.0.join(".ageneat/library/archive.json"), "broken").unwrap();
        assert!(set(&home.0, "instruction/example", true).is_err());
        assert_eq!(fs::read_to_string(home.0.join(".ageneat/library/archive.json")).unwrap(), "broken");
    }
    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_archive() {
        let home = Home::new();
        let outside = home.0.join("outside.json");
        fs::write(&outside, "{\"entries\":{}}").unwrap();
        std::os::unix::fs::symlink(&outside, home.0.join(".ageneat/library/archive.json")).unwrap();
        assert!(read(&home.0).is_err());
        assert!(set(&home.0, "instruction/example", true).is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), "{\"entries\":{}}");
    }
}
