use crate::{errors::AppError, models::project::ProjectFile};
use super::{constants::MAX_TEXT_FILE_BYTES, filesystem::{replace_file_atomically_with_mode, sha256}, path_guard::boundary, project::{self, guard, project_root}};
use std::{fs, io::Read, path::Path};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectPluginWrite {
    pub path: String,
    pub agent_id: String,
    pub identifier: String,
    pub enabled: bool,
    pub expected_hash: String,
    pub file: ProjectFile,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UserPluginConfiguration {
    home: String,
    config_root: String,
    file: ProjectFile,
}

pub(crate) fn read_user(home: &Path, agent: &str) -> Result<UserPluginConfiguration, AppError> {
    let config = boundary(agent)?;
    let path = config.plugin_config_path.as_deref().ok_or_else(AppError::unsupported)?;
    if !config.user_files.contains(&path.to_string()) { return Err(AppError::invalid_request()); }
    let file = project::read_native_file(home, path, agent, project::WriteScope::User)?;
    Ok(UserPluginConfiguration {
        home: home.to_string_lossy().into_owned(),
        config_root: home.join(path).parent().ok_or_else(AppError::invalid_request)?.to_string_lossy().into_owned(),
        file,
    })
}

pub(crate) fn write_user(home: &Path, request: &ProjectPluginWrite) -> Result<(), AppError> {
    let config = boundary(&request.agent_id)?;
    if !request.path.is_empty() || !config.user_files.contains(&request.file.path) { return Err(AppError::invalid_request()); }
    if project::pending_agent(home, &request.agent_id)?.is_some() { return Err(AppError::precondition_failed()); }
    write_at(home, home, request)
}

pub(crate) fn write(home: &Path, request: &ProjectPluginWrite) -> Result<(), AppError> {
    let root = project_root(home, &request.path)?;
    let config = boundary(&request.agent_id)?;
    if !config.project_files.contains(&request.file.path) { return Err(AppError::invalid_request()); }
    if project::pending(home, &request.path)?.is_some() { return Err(AppError::precondition_failed()); }
    write_at(home, &root, request)
}

fn write_at(home: &Path, root: &Path, request: &ProjectPluginWrite) -> Result<(), AppError> {
    if request.path.is_empty() { super::resource_policy::ensure_managed(&request.agent_id, "plugin", &request.identifier)?; }
    let config = boundary(&request.agent_id)?;
    if config.plugin_config_path.as_deref() != Some(&request.file.path) || request.identifier.is_empty() || request.identifier.len() > 2048 {
        return Err(AppError::invalid_request());
    }
    let before = project::read_file(&root, &request.file.path)?;
    if before.hash.as_deref() != Some(&request.expected_hash) { return Err(AppError::precondition_failed()); }
    let bytes = request.file.bytes.as_deref().ok_or_else(AppError::invalid_request)?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let mut expected = project::entry_document(&request.file.path, before.bytes.as_deref())?;
    let key = config.plugin_config_key.as_ref().ok_or_else(AppError::unsupported)?;
    let mut target = expected.get_mut(key).and_then(|value| value.get_mut(&request.identifier)).ok_or_else(AppError::precondition_failed)?;
    for part in &config.plugin_enabled_path { target = target.get_mut(part).ok_or_else(AppError::precondition_failed)?; }
    if !target.is_boolean() { return Err(AppError::precondition_failed()); }
    *target = serde_json::json!(request.enabled);
    if expected != project::entry_document(&request.file.path, Some(bytes))? { return Err(AppError::invalid_request()); }
    save_verified(home, root, &request.agent_id, &before, &request.file, ".ageneat/plugin-switch-backups")
}

pub(super) fn save_verified(home: &Path, root: &Path, agent: &str, before: &ProjectFile, file: &ProjectFile, backup_directory: &str) -> Result<(), AppError> {
    let bytes = file.bytes.as_deref().ok_or_else(AppError::invalid_request)?;
    if root == home { super::resource_policy::ensure_config_unchanged(&file.path, before.bytes.as_deref(), file.bytes.as_deref())?; }
    // 写入前备份并重新检查基准，新增条目与开关共享同一安全边界。 / Additions and switches share backup and freshness safeguards.
    let backup_relative = format!("{backup_directory}/{}.json", super::filesystem::sha256_path_component(format!("{}:{}", root.display(), agent).as_bytes()));
    let backup = guard(home, &backup_relative)?;
    fs::create_dir_all(backup.parent().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::operation_failed())?;
    let saved = serde_json::to_vec(&serde_json::json!({ "path": root.join(&file.path), "checksum": before.hash, "bytes": before.bytes })).map_err(|_| AppError::operation_failed())?;
    replace_file_atomically_with_mode(&backup, &saved, Some(0o600))?;
    let mut verified = Vec::new();
    fs::File::open(guard(home, &backup_relative)?).map_err(|_| AppError::operation_failed())?.take(saved.len() as u64 + 1).read_to_end(&mut verified).map_err(|_| AppError::operation_failed())?;
    if verified != saved { return Err(AppError::precondition_failed()); }
    if project::read_file(root, &file.path)?.hash != before.hash { return Err(AppError::precondition_failed()); }
    let target = guard(root, &file.path)?;
    fs::create_dir_all(target.parent().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::operation_failed())?;
    replace_file_atomically_with_mode(&guard(root, &file.path)?, bytes, Some(0o600))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AddMissingUserPlugins {
    pub agent_id: String,
    pub identifiers: Vec<String>,
    pub expected_hash: Option<String>,
    pub file: ProjectFile,
}

pub(crate) fn add_missing_user(home: &Path, request: &AddMissingUserPlugins) -> Result<(), AppError> {
    let config = boundary(&request.agent_id)?;
    if !config.allow_user_plugin_entry_addition || !config.plugin_enabled_path.is_empty() || config.plugin_config_path.as_deref() != Some(&request.file.path) || !config.user_files.contains(&request.file.path) {
        return Err(AppError::invalid_request());
    }
    if request.identifiers.is_empty() || request.identifiers.len() > 512 || request.identifiers.iter().any(|id| {
        let parts: Vec<_> = id.split('@').collect();
        id.len() > 2048 || parts.len() != 2 || parts.iter().any(|part| part.is_empty() || [".", "..", "__proto__", "constructor", "prototype"].contains(part) || part.chars().any(|c| c.is_whitespace() || c.is_control() || c == '/' || c == '\\'))
    }) { return Err(AppError::invalid_request()); }
    if project::pending_agent(home, &request.agent_id)?.is_some() { return Err(AppError::precondition_failed()); }
    let before = project::read_file(home, &request.file.path)?;
    if before.hash != request.expected_hash { return Err(AppError::precondition_failed()); }
    let bytes = request.file.bytes.as_deref().ok_or_else(AppError::invalid_request)?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let mut expected = project::entry_document(&request.file.path, before.bytes.as_deref())?;
    let object = expected.as_object_mut().ok_or_else(AppError::invalid_request)?;
    let key = config.plugin_config_key.as_ref().ok_or_else(AppError::unsupported)?;
    let entries = object.entry(key).or_insert_with(|| serde_json::json!({})).as_object_mut().ok_or_else(AppError::invalid_request)?;
    for identifier in &request.identifiers {
        if entries.contains_key(identifier) { return Err(AppError::precondition_failed()); }
        entries.insert(identifier.clone(), serde_json::json!(false));
    }
    if expected != project::entry_document(&request.file.path, Some(bytes))? { return Err(AppError::invalid_request()); }
    save_verified(home, home, &request.agent_id, &before, &request.file, ".ageneat/plugin-switch-backups")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protected_plugin_switch_is_rejected_without_writing() {
        let home = std::env::temp_dir().join(format!("ageneat-protected-switch-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".codex")).unwrap();
        let original = "[plugins.\"browser@openai-bundled\"]\nenabled = true\n";
        fs::write(home.join(".codex/config.toml"), original).unwrap();
        let request = ProjectPluginWrite { path: String::new(), agent_id: "codex".into(), identifier: "browser@openai-bundled".into(), enabled: false,
            expected_hash: sha256(original.as_bytes()), file: ProjectFile { direct_target: None, content_hash: None, path: ".codex/config.toml".into(), bytes: Some(original.replace("true", "false").into_bytes()), hash: None, target: None, directory: false } };
        assert!(write_user(&home, &request).is_err());
        assert_eq!(fs::read_to_string(home.join(".codex/config.toml")).unwrap(), original);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn missing_user_entries_require_exact_additions_and_fresh_config() {
        let home = std::env::temp_dir().join(format!("ageneat-plugin-add-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".claude")).unwrap();
        let path = ".claude/settings.json";
        let original = r#"{"enabledPlugins":{"keep@market":true},"mcpServers":{"keep":{}}}"#;
        fs::write(home.join(path), original).unwrap();
        let next = r#"{"enabledPlugins":{"keep@market":true,"demo@market":false},"mcpServers":{"keep":{}}}"#;
        let mut request = AddMissingUserPlugins { agent_id: "claude".into(), identifiers: vec!["demo@market".into()], expected_hash: Some(sha256(original.as_bytes())), file: ProjectFile { direct_target: None, content_hash: None, path: path.into(), bytes: Some(next.as_bytes().to_vec()), hash: None, target: None, directory: false } };
        for bad in [r#"{"enabledPlugins":{"keep@market":false,"demo@market":false},"mcpServers":{"keep":{}}}"#, r#"{"enabledPlugins":{"keep@market":true,"demo@market":true},"mcpServers":{"keep":{}}}"#, r#"{"enabledPlugins":{"keep@market":true,"demo@market":false}}"#] {
            request.file.bytes = Some(bad.as_bytes().to_vec());
            assert!(add_missing_user(&home, &request).is_err());
            assert_eq!(fs::read_to_string(home.join(path)).unwrap(), original);
        }
        request.file.bytes = Some(next.as_bytes().to_vec());
        request.agent_id = "codex".into();
        assert!(add_missing_user(&home, &request).is_err());
        request.agent_id = "claude".into();
        request.file.path = "../settings.json".into();
        assert!(add_missing_user(&home, &request).is_err());
        request.file.path = path.into();
        add_missing_user(&home, &request).unwrap();
        assert_eq!(fs::read_to_string(home.join(path)).unwrap(), next);
        let backups: Vec<_> = fs::read_dir(home.join(".ageneat/plugin-switch-backups")).unwrap().map(|entry| entry.unwrap().path()).collect();
        assert_eq!(backups.len(), 1);
        assert!(!backups[0].file_name().unwrap().to_string_lossy().contains(':'));
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&backups[0]).unwrap()).unwrap();
        assert_eq!(saved["checksum"], sha256(original.as_bytes()));
        assert!(add_missing_user(&home, &request).is_err());
        request.expected_hash = Some(sha256(next.as_bytes()));
        assert!(add_missing_user(&home, &request).is_err());
        fs::remove_file(home.join(path)).unwrap();
        request.expected_hash = None;
        request.file.bytes = Some(br#"{"enabledPlugins":{"demo@market":false}}"#.to_vec());
        add_missing_user(&home, &request).unwrap();
        assert!(!home.join(".ageneat/agents").exists());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn user_switch_preserves_mcp_and_lock_and_rejects_other_changes() {
        for (agent, path, original, next, malicious) in [
            ("claude", ".claude/settings.json", r#"{"enabledPlugins":{"demo":false},"mcpServers":{"keep":{}}}"#, r#"{"enabledPlugins":{"demo":true},"mcpServers":{"keep":{}}}"#, r#"{"enabledPlugins":{"demo":true},"mcpServers":{}}"#),
            ("codex", ".codex/config.toml", "[plugins.demo]\nenabled = false\n[mcp_servers.keep]\ncommand = 'keep'\n", "[plugins.demo]\nenabled = true\n[mcp_servers.keep]\ncommand = 'keep'\n", "[plugins.demo]\nenabled = true\n"),
        ] {
            let home = std::env::temp_dir().join(format!("ageneat-user-plugin-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(home.join(path).parent().unwrap()).unwrap();
            fs::write(home.join(path), original).unwrap();
            let snapshot = read_user(&home, agent).unwrap();
            assert_eq!(snapshot.file.hash.as_deref(), Some(sha256(original.as_bytes()).as_str()));
            let mut request = ProjectPluginWrite { path: String::new(), agent_id: agent.into(), identifier: "demo".into(), enabled: true, expected_hash: sha256(original.as_bytes()), file: ProjectFile { direct_target: None, content_hash: None, path: path.into(), bytes: Some(malicious.as_bytes().to_vec()), hash: None, target: None, directory: false } };
            assert!(write_user(&home, &request).is_err());
            request.file.bytes = Some(next.as_bytes().to_vec());
            write_user(&home, &request).unwrap();
            assert_eq!(fs::read_to_string(home.join(path)).unwrap(), next);
            assert!(write_user(&home, &request).is_err());
            assert!(!home.join(".ageneat/agents").exists());
            fs::remove_file(home.join(path)).unwrap();
            assert!(read_user(&home, agent).unwrap().file.hash.is_none());
            assert!(write_user(&home, &request).is_err());
            fs::remove_dir_all(home).unwrap();
        }
    }

    #[test]
    fn switch_only_changes_enabled_and_rejects_stale_or_extra_edits() {
        for (agent, path, original, next, malicious) in [
            ("claude", ".claude/settings.json", r#"{"enabledPlugins":{"demo":true},"other":42}"#, r#"{"enabledPlugins":{"demo":false},"other":42}"#, r#"{"enabledPlugins":{"demo":false},"other":0}"#),
            ("codex", ".codex/config.toml", "model = 'keep'\n[plugins.demo]\nenabled = true\ncustom = 42\n", "model = 'keep'\n[plugins.demo]\nenabled = false\ncustom = 42\n", "model = 'changed'\n[plugins.demo]\nenabled = false\ncustom = 42\n"),
        ] {
            let home = std::env::temp_dir().join(format!("ageneat-plugin-{}", uuid::Uuid::new_v4()));
            let root = home.join("project");
            fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
            fs::write(root.join(path), original).unwrap();
            let mut request = ProjectPluginWrite { path: root.to_string_lossy().into_owned(), agent_id: agent.into(), identifier: "demo".into(), enabled: false, expected_hash: sha256(original.as_bytes()), file: ProjectFile { direct_target: None, content_hash: None, path: path.into(), bytes: Some(malicious.as_bytes().to_vec()), hash: None, target: None, directory: false } };
            assert!(write(&home, &request).is_err());
            assert_eq!(fs::read_to_string(root.join(path)).unwrap(), original);
            request.file.bytes = Some(next.as_bytes().to_vec());
            write(&home, &request).unwrap();
            assert_eq!(fs::read_to_string(root.join(path)).unwrap(), next);
            assert!(!root.join(".ageneat").exists());
            assert_eq!(fs::read_dir(home.join(".ageneat/plugin-switch-backups")).unwrap().count(), 1);
            assert!(write(&home, &request).is_err());
            fs::remove_dir_all(home).unwrap();
        }
    }
}
