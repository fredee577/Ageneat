use crate::errors::AppError;
use serde::Deserialize;
use serde_json::Value;
use std::sync::OnceLock;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rule { agent_id: String, kind: String, resource_id: String, access: Option<String> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Policy { top_rules: Vec<Rule> }
fn rules() -> &'static [Rule] {
    static POLICY: OnceLock<Policy> = OnceLock::new();
    &POLICY.get_or_init(|| serde_json::from_str(include_str!("../../../src/app/resource-policy.json")).expect("valid built-in resource policy")).top_rules
}
pub(crate) fn is_read_only(agent: &str, kind: &str, identifier: &str) -> bool {
    matches!(kind, "mcp" | "plugin") && rules().iter().any(|r| r.agent_id == agent && r.kind == kind && r.resource_id == format!("{kind}:{identifier}") && r.access.as_deref() == Some("readOnly"))
}
pub(crate) fn ensure_managed(agent: &str, kind: &str, identifier: &str) -> Result<(), AppError> {
    if is_read_only(agent, kind, identifier) { Err(AppError::precondition_failed().with_reason("readOnlyResource")) } else { Ok(()) }
}
pub(crate) fn metadata_access(meta: &Value) -> String {
    let agent = meta["source"]["discoveredBy"].as_str().unwrap_or("");
    let kind = meta["type"].as_str().unwrap_or("");
    let identifier = if kind == "plugin" { meta["spec"]["identifier"].as_str() } else { meta["name"].as_str() }.unwrap_or("");
    if is_read_only(agent, kind, identifier) { "readOnly" } else { "managed" }.into()
}

// 按 Adapter 配置键比较受保护条目，允许同文件中的其他资源正常变化。 / Compare protected entries using adapter keys; other entries may change.
pub(crate) fn ensure_config_unchanged(path: &str, before: Option<&[u8]>, after: Option<&[u8]>) -> Result<(), AppError> {
    if before == after { return Ok(()); }
    let mut documents = None;
    for rule in rules().iter().filter(|r| r.access.as_deref() == Some("readOnly")) {
        let boundary = super::path_guard::boundary(&rule.agent_id)?;
        let key = match rule.kind.as_str() {
            "plugin" if boundary.plugin_config_path.as_deref() == Some(path) => boundary.plugin_config_key.as_deref(),
            "mcp" if boundary.mcp_config_paths.iter().any(|p| p == path) => boundary.mcp_config_key.as_deref(),
            _ => None,
        };
        let Some(key) = key else { continue; };
        let id = rule.resource_id.split_once(':').map(|(_, id)| id).unwrap_or("");
        if documents.is_none() { documents = Some((super::project::entry_document(path, before)?, super::project::entry_document(path, after)?)); }
        let (old, new) = documents.as_ref().unwrap();
        if old.get(key).and_then(|v| v.get(id)) != new.get(key).and_then(|v| v.get(id)) {
            return Err(AppError::precondition_failed().with_reason("readOnlyResource"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protection_matches_agent_and_full_identity() {
        assert!(is_read_only("codex", "plugin", "browser@openai-bundled"));
        assert!(!is_read_only("claude", "plugin", "browser@openai-bundled"));
        assert!(!is_read_only("codex", "plugin", "browser@other"));
        assert!(is_read_only("codex", "mcp", "node_repl"));
        assert!(is_read_only("codex", "plugin", "computer-use@openai-bundled"));
        assert!(!is_read_only("codex", "mcp", "computer-use"));
    }
    #[test]
    fn shared_config_preserves_protected_entries() {
        let old = b"[plugins.\"browser@openai-bundled\"]\nenabled = true\n[mcp_servers.node_repl]\ncommand = 'node'\n";
        let mut next = old.to_vec(); next.extend_from_slice(b"[mcp_servers.demo]\ncommand = 'demo'\n");
        assert!(ensure_config_unchanged(".codex/config.toml", Some(old), Some(&next)).is_ok());
        assert!(ensure_config_unchanged(".codex/config.toml", Some(old), None).is_err());
        assert!(ensure_config_unchanged(".codex/config.toml", None, Some(old)).is_err());
        let changed = String::from_utf8(old.to_vec()).unwrap().replace("true", "false");
        assert!(ensure_config_unchanged(".codex/config.toml", Some(old), Some(changed.as_bytes())).is_err());
    }
}
