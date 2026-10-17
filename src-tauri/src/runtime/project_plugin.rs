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
    let file = project::read_file(home, path)?;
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
    // 单文件原子替换，先保留并验证最近一次原文备份，不改变 Lock。 / Back up and verify originals before atomically replacing one file; leave the lock unchanged.
    let backup_relative = format!(".ageneat/plugin-switch-backups/{}.json", sha256(format!("{}:{}", root.display(), request.agent_id).as_bytes()));
    let backup = guard(home, &backup_relative)?;
    fs::create_dir_all(backup.parent().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::operation_failed())?;
    let saved = serde_json::to_vec(&serde_json::json!({ "path": root.join(&request.file.path), "checksum": before.hash, "bytes": before.bytes })).map_err(|_| AppError::operation_failed())?;
    replace_file_atomically_with_mode(&backup, &saved, Some(0o600))?;
    let mut verified = Vec::new();
    fs::File::open(guard(home, &backup_relative)?).map_err(|_| AppError::operation_failed())?.take(saved.len() as u64 + 1).read_to_end(&mut verified).map_err(|_| AppError::operation_failed())?;
    if verified != saved { return Err(AppError::precondition_failed()); }
    if project::read_file(&root, &request.file.path)?.hash.as_deref() != Some(&request.expected_hash) { return Err(AppError::precondition_failed()); }
    replace_file_atomically_with_mode(&guard(&root, &request.file.path)?, bytes, Some(0o600))
}

#[cfg(test)]
mod tests {
    use super::*;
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
            let mut request = ProjectPluginWrite { path: String::new(), agent_id: agent.into(), identifier: "demo".into(), enabled: true, expected_hash: sha256(original.as_bytes()), file: ProjectFile { path: path.into(), bytes: Some(malicious.as_bytes().to_vec()), hash: None, target: None, directory: false } };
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
            let mut request = ProjectPluginWrite { path: root.to_string_lossy().into_owned(), agent_id: agent.into(), identifier: "demo".into(), enabled: false, expected_hash: sha256(original.as_bytes()), file: ProjectFile { path: path.into(), bytes: Some(malicious.as_bytes().to_vec()), hash: None, target: None, directory: false } };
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
