use std::{collections::BTreeSet, path::Path};
use serde::Deserialize;
use serde_json::{json, Value};
use crate::{errors::AppError, models::project::ProjectFile};
use super::{constants::MAX_TEXT_FILE_BYTES, path_guard::boundary, project, project_plugin::save_verified};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AgentSettingChange { pub path: Vec<String>, pub value: Value }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AgentSettingsWrite {
    pub agent_id: String,
    pub expected_hash: Option<String>,
    pub changes: Vec<AgentSettingChange>,
}

pub(crate) fn read(home: &Path, agent: &str) -> Result<ProjectFile, AppError> {
    let config = boundary(agent)?;
    let path = config.user_settings_path.as_deref().ok_or_else(AppError::unsupported)?;
    if !config.user_files.iter().any(|file| file == path) { return Err(AppError::invalid_request()); }
    project::read_native_file(home, path, agent, project::WriteScope::User)
}

pub(crate) fn write(home: &Path, request: &AgentSettingsWrite) -> Result<ProjectFile, AppError> {
    let config = boundary(&request.agent_id)?;
    let path = config.user_settings_path.as_deref().ok_or_else(AppError::unsupported)?;
    if !config.user_files.iter().any(|file| file == path) || request.changes.is_empty() || request.changes.len() > config.user_setting_fields.len() { return Err(AppError::invalid_request()); }
    if project::pending_agent(home, &request.agent_id)?.is_some() { return Err(AppError::precondition_failed()); }
    let before = project::read_file(home, path)?;
    if before.hash != request.expected_hash { return Err(AppError::precondition_failed()); }
    let mut value = project::entry_document(path, before.bytes.as_deref())?;
    let mut seen = BTreeSet::new();
    for change in &request.changes {
        // 字段和值均须匹配受信任声明，拒绝额外字段及重复修改。 / Require declared fields and values; reject extra or duplicate edits.
        if !seen.insert(&change.path) || !config.user_setting_fields.iter().any(|field| field.path == change.path && field.values.contains(&change.value)) { return Err(AppError::invalid_request()); }
        let (leaf, parents) = change.path.split_last().ok_or_else(AppError::invalid_request)?;
        let mut target = &mut value;
        for part in parents {
            target = target.as_object_mut().ok_or_else(AppError::precondition_failed)?.entry(part).or_insert_with(|| json!({}));
        }
        target.as_object_mut().ok_or_else(AppError::precondition_failed)?.insert(leaf.clone(), change.value.clone());
    }
    let mut bytes = serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?;
    bytes.push(b'\n');
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let file = ProjectFile { direct_target: None, path: path.into(), bytes: Some(bytes), hash: None, content_hash: None, target: None, directory: false };
    save_verified(home, home, &request.agent_id, &before, &file, ".ageneat/tmp/agent-settings")?;
    project::read_file(home, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    fn fixture() -> std::path::PathBuf {
        let home = std::env::temp_dir().join(format!("ageneat-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".claude")).unwrap();
        home
    }
    fn request(hash: Option<String>, changes: Value) -> AgentSettingsWrite {
        serde_json::from_value(json!({"agentId":"claude","expectedHash":hash,"changes":changes})).unwrap()
    }
    #[test]
    fn pi_trust_toggle_preserves_packages_and_rejects_other_changes() {
        let home = fixture();
        fs::create_dir_all(home.join(".pi/agent")).unwrap();
        fs::write(home.join(".pi/agent/settings.json"), br#"{"packages":["npm:demo"],"defaultProjectTrust":"never"}"#).unwrap();
        for mode in ["always", "ask"] {
            let before = read(&home, "piAgent").unwrap();
            let req: AgentSettingsWrite = serde_json::from_value(json!({"agentId":"piAgent","expectedHash":before.hash,"changes":[{"path":["defaultProjectTrust"],"value":mode}]})).unwrap();
            let result = write(&home, &req).unwrap();
            let value = project::entry_document(&result.path, result.bytes.as_deref()).unwrap();
            assert_eq!(value["defaultProjectTrust"], mode);
            assert_eq!(value["packages"], json!(["npm:demo"]));
            assert!(write(&home, &req).is_err());
        }
        for change in [json!({"path":["defaultProjectTrust"],"value":true}), json!({"path":["packages"],"value":null})] {
            let before = read(&home, "piAgent").unwrap();
            let req: AgentSettingsWrite = serde_json::from_value(json!({"agentId":"piAgent","expectedHash":before.hash,"changes":[change]})).unwrap();
            assert!(write(&home, &req).is_err());
        }
        assert!(!home.join(".pi/agent/trust.json").exists());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn saves_only_declared_settings_and_preserves_other_fields_with_backup() {
        let home = fixture();
        let original = br#"{"permissions":{"allow":["Read"],"defaultMode":"plan"},"env":{"KEEP":"value"},"enabledPlugins":{"demo":true}}"#;
        fs::write(home.join(".claude/settings.json"), original).unwrap();
        let before = project::read_file(&home, ".claude/settings.json").unwrap();
        let request = request(before.hash, json!([
            {"path":["permissions","defaultMode"],"value":"bypassPermissions"},
            {"path":["skipDangerousModePermissionPrompt"],"value":true}
        ]));
        let result = write(&home, &request).unwrap();
        let value = project::entry_document(&result.path, result.bytes.as_deref()).unwrap();
        assert_eq!(value["permissions"], json!({"allow":["Read"],"defaultMode":"bypassPermissions"}));
        assert_eq!(value["env"], json!({"KEEP":"value"}));
        assert_eq!(value["enabledPlugins"], json!({"demo":true}));
        assert_eq!(fs::read_dir(home.join(".ageneat/tmp/agent-settings")).unwrap().count(), 0);
        assert!(write(&home, &request).is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn creates_missing_config_and_rejects_invalid_fields_values_and_agents() {
        let home = fixture();
        for changes in [json!([{"path":["env","DISABLE_AUTOUPDATER"],"value":"0"}]), json!([{"path":["env","SECRET"],"value":"1"}]), json!([{"path":["autoUpdatesChannel"],"value":"preview"}]), json!([{"path":["autoUpdatesChannel"],"value":"stable"},{"path":["autoUpdatesChannel"],"value":"latest"}])] {
            assert!(write(&home, &request(None, changes)).is_err());
            assert!(!home.join(".claude/settings.json").exists());
        }
        let mut valid = request(None, json!([{"path":["autoUpdatesChannel"],"value":"stable"}]));
        valid.agent_id = "codex".into();
        assert!(write(&home, &valid).is_err());
        valid.agent_id = "claude".into();
        write(&home, &valid).unwrap();
        let bytes = fs::read(home.join(".claude/settings.json")).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), json!({"autoUpdatesChannel":"stable"}));
        fs::write(home.join(".claude/settings.json"), b"{broken").unwrap();
        valid.expected_hash = project::read_file(&home, ".claude/settings.json").unwrap().hash;
        assert!(write(&home, &valid).is_err());
        assert_eq!(fs::read(home.join(".claude/settings.json")).unwrap(), b"{broken");
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    #[cfg(unix)]
    fn rejects_symlinked_config_without_touching_target() {
        let home = fixture();
        let outside = home.join("outside.json");
        fs::write(&outside, b"{}").unwrap();
        std::os::unix::fs::symlink(&outside, home.join(".claude/settings.json")).unwrap();
        assert!(write(&home, &request(None, json!([{"path":["autoUpdatesChannel"],"value":"stable"}]))).is_err());
        assert_eq!(fs::read(&outside).unwrap(), b"{}");
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    #[cfg(unix)]
    fn reads_external_settings_but_rejects_writes() {
        let home = fixture();
        let outside = home.join("outside.json");
        fs::write(&outside, "{}").unwrap();
        std::os::unix::fs::symlink(&outside, home.join(".claude/settings.json")).unwrap();
        let before = read(&home, "claude").unwrap();
        assert!(before.bytes.is_some());
        assert!(super::super::project_plugin::read_user(&home, "claude").is_ok());
        assert!(write(&home, &request(before.hash, json!([{"path":["autoUpdatesChannel"],"value":"stable"}]))).is_err());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "{}");
        fs::remove_dir_all(home).unwrap();
    }

}
