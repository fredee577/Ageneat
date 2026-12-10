use std::path::{Path, PathBuf};
use serde::Deserialize;
use crate::{errors::AppError, models::project::ProjectFile};
use super::{project, path_guard::boundary, instruction_overview::InstructionTarget};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct McpTarget {
    #[serde(flatten)]
    pub target: InstructionTarget,
    pub name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct McpWrite {
    #[serde(flatten)]
    pub target: McpTarget,
    pub expected_checksum: String,
    pub file: ProjectFile,
}
fn location(home: &Path, request: &McpTarget) -> Result<(PathBuf, String, String), AppError> {
    let target = &request.target;
    let scope = match target.scope.as_str() { "user" => project::WriteScope::User, "project" => project::WriteScope::Project, _ => return Err(AppError::invalid_request()) };
    let root = if target.scope == "user" { home.to_path_buf() } else { project::project_root(home, &target.path)? };
    let relative = if Path::new(&target.file_path).is_absolute() { crate::platform::relative_path(&root, Path::new(&target.file_path)).ok_or_else(AppError::invalid_request)? } else { target.file_path.clone() };
    let config = boundary(&target.agent_id)?;
    if !config.mcp_config_paths.contains(&relative) || !(if scope == project::WriteScope::User { &config.user_files } else { &config.project_files }).contains(&relative) { return Err(AppError::invalid_request()); }
    super::resource_policy::ensure_managed(&target.agent_id, "mcp", &request.name)?;
    project::guard(&root, &relative)?;
    Ok((root, relative, config.mcp_config_key.clone().ok_or_else(AppError::unsupported)?))
}
pub(crate) fn read(home: &Path, request: &McpTarget) -> Result<ProjectFile, AppError> {
    let (root, path, key) = location(home, request)?;
    let file = project::read_file(&root, &path)?;
    let doc = project::entry_document(&path, file.bytes.as_deref())?;
    if !doc.get(&key).and_then(|v| v.get(&request.name)).is_some_and(|v| v.is_object()) { return Err(AppError::invalid_request()); }
    Ok(file)
}
pub(crate) fn save(home: &Path, request: &McpWrite) -> Result<ProjectFile, AppError> {
    let (root, path, key) = location(home, &request.target)?;
    let target = &request.target.target;
    let pending = if target.scope == "user" { project::pending_agent(home, &target.agent_id)? } else { project::pending(home, &target.path)? };
    if pending.is_some() { return Err(AppError::precondition_failed()); }
    let before = read(home, &request.target)?;
    if before.hash.as_deref() != Some(&request.expected_checksum) { return Err(AppError::precondition_failed()); }
    if request.file.path != path || request.file.bytes.as_ref().is_none_or(|b| b.len() as u64 > super::constants::MAX_TEXT_FILE_BYTES) { return Err(AppError::invalid_request()); }
    let after = project::entry_document(&path, request.file.bytes.as_deref())?;
    let value = after.get(&key).and_then(|v| v.get(&request.target.name)).filter(|v| v.is_object()).ok_or_else(AppError::invalid_request)?;
    // 仅允许替换指定 MCP；保留宿主扩展字段，不执行认证脚本。 / Replace only this MCP; preserve host fields without executing auth helpers.
    if !value.get("command").or_else(|| value.get("url")).is_some_and(|v| v.as_str().is_some_and(|s| !s.trim().is_empty())) { return Err(AppError::invalid_request()); }
    let mut expected = project::entry_document(&path, before.bytes.as_deref())?;
    expected[&key][&request.target.name] = value.clone();
    if expected != after { return Err(AppError::invalid_request()); }
    let mut file = before.clone();
    file.bytes = request.file.bytes.clone();
    super::project_plugin::save_verified(home, &root, &target.agent_id, &before, &file, ".ageneat/tmp/mcp-edit")?;
    read(home, &request.target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use serde_json::json;
    #[test]
    fn edits_only_selected_entry_in_both_scopes_and_rejects_stale_writes() {
        let home = std::env::temp_dir().join(format!("native-mcp-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join("project")).unwrap();
        let home = fs::canonicalize(home).unwrap();
        let original = json!({"keep":true,"mcpServers":{"github":{"url":"https://example.com/old","headersHelper":"do-not-execute"},"other":{"command":"node"}}});
        for (scope, path) in [("user", ".claude.json"), ("project", ".mcp.json")] {
            let root = if scope == "user" { home.clone() } else { home.join("project") };
            fs::write(root.join(path), serde_json::to_vec(&original).unwrap()).unwrap();
            let target: McpTarget = serde_json::from_value(json!({"agentId":"claude","scope":scope,"path":root,"filePath":path,"name":"github"})).unwrap();
            let before = read(&home, &target).unwrap();
            let mut after = original.clone(); after["mcpServers"]["github"]["url"] = json!("https://example.com/new");
            let mut file = before.clone(); file.bytes = Some(serde_json::to_vec(&after).unwrap());
            let mut request = McpWrite { target, expected_checksum: before.hash.unwrap(), file };
            let result = save(&home, &request).unwrap();
            assert_eq!(project::entry_document(path, result.bytes.as_deref()).unwrap(), after);
            assert!(save(&home, &request).is_err());
            request.expected_checksum = result.hash.unwrap();
            after["keep"] = json!(false); request.file.bytes = Some(serde_json::to_vec(&after).unwrap());
            assert!(save(&home, &request).is_err());
            request.target.target.file_path = "../outside.json".into();
            assert!(read(&home, &request.target).is_err());
        }
        #[cfg(unix)] {
            fs::remove_file(home.join(".claude.json")).unwrap();
            std::os::unix::fs::symlink(home.join("project/.mcp.json"), home.join(".claude.json")).unwrap();
            let target = serde_json::from_value(json!({"agentId":"claude","scope":"user","path":"","filePath":".claude.json","name":"github"})).unwrap();
            assert!(read(&home, &target).is_err());
        }
        fs::remove_dir_all(home).unwrap();
    }
}
