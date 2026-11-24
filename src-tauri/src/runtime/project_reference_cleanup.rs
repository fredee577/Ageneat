use super::*;

// 只解除 Lock 归属，不触碰原生资源；并发变更后必须重新读取。 / Detach lock ownership only; re-read after concurrent changes.
pub(crate) fn remove_references(home: &Path, path: &str, agent: &str, scope: WriteScope, ids: &[String], expected_updated_at: &str) -> Result<(), AppError> {
    if !matches!(scope, WriteScope::Project | WriteScope::User) || ids.is_empty() || ids.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    let root = scope.root(home, path)?;
    let relative = scope.lock_path(agent)?;
    let file = read_file(&root, &relative)?;
    let mut lock = scope.decode_lock(file.bytes.as_deref().ok_or_else(AppError::not_found)?)?;
    if lock.agent_id != agent || lock.schema_version != "1.0" || lock.updated_at != expected_updated_at { return Err(failure("previewExpired", &relative)); }
    if ids.iter().any(|id| !lock.resources.iter().any(|reference| &reference.resource_id == id)) { return Err(failure("previewExpired", &relative)); }
    let operation = scope.operation_path(if scope == WriteScope::Project { &lock.project_id } else { agent })?;
    if scope == WriteScope::Project { uuid::Uuid::parse_str(&lock.project_id).map_err(|_| AppError::invalid_request())?; }
    if guard(home, &operation)?.exists() { return Err(failure("pendingOperation", &relative)); }
    detach(&mut lock, agent, scope, ids);
    lock.updated_at = chrono::Utc::now().to_rfc3339();
    if read_file(&root, &relative)?.hash != file.hash { return Err(failure("previewExpired", &relative)); }
    store(&root, &relative, &scope.encode_lock(&lock)?)
}

fn detach(lock: &mut ProjectLock, agent: &str, scope: WriteScope, ids: &[String]) {
    let rules = boundary(agent).ok();
    let plugin_matches = |key: &str| {
        let identity = match rules.and_then(|rules| rules.plugin_resource_identity.as_deref()) {
            Some("name") => key.split('@').next().unwrap_or(key),
            Some("identifier") => key,
            _ => return false,
        };
        ids.contains(&format!("plugin/{agent}/{}", super::super::resource::resource_slug(identity)))
    };
    lock.resources.retain(|reference| !ids.contains(&reference.resource_id));
    lock.outputs.retain_mut(|output| {
        if scope.is_skill(agent, &output.path) && ids.iter().any(|id| id.strip_prefix("skill/").is_some_and(|name| output.path.ends_with(&format!("/{name}")))) { return false; }
        let keys: Vec<_> = output.entries.iter().filter(|entry| ids.contains(&entry.resource_id)).filter_map(|entry| entry.key_path.get(1).cloned()).collect();
        let mut touched = output.entries.iter().any(|entry| ids.contains(&entry.resource_id));
        if rules.is_some_and(|rules| rules.plugin_config_path.as_deref() == Some(&output.path)) {
            touched |= output.plugin_keys.iter().any(|key| plugin_matches(key));
            output.plugin_keys.retain(|key| !plugin_matches(key));
            if !rules.is_some_and(|rules| rules.mcp_config_paths.contains(&output.path)) {
                touched |= output.owned_keys.iter().any(|key| plugin_matches(key));
                output.owned_keys.retain(|key| !plugin_matches(key));
            }
        }
        output.entries.retain(|entry| !ids.contains(&entry.resource_id));
        output.owned_keys.retain(|key| !keys.contains(key));
        output.plugin_keys.retain(|key| !keys.contains(key));
        !touched || output.hash.is_some() || !output.entries.is_empty() || !output.owned_keys.is_empty() || !output.plugin_keys.is_empty()
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn removes_only_selected_ownership_and_preserves_native_files() {
        let home = std::env::temp_dir().join(format!("ageneat-reference-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&home).unwrap();
        let home = fs::canonicalize(home).unwrap();
        let root = home.join("project"); fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(root.join(".claude/skills/demo")).unwrap();
        fs::write(root.join(".claude/skills/demo/SKILL.md"), "native").unwrap();
        let mut lock: ProjectLock = serde_json::from_value(serde_json::json!({
            "schemaVersion":"1.0", "projectId":uuid::Uuid::new_v4().to_string(), "agentId":"claude", "updatedAt":"before",
            "resources":[{"resourceId":"skill/demo"},{"resourceId":"mcp/a"},{"resourceId":"mcp/b"}],
            "outputs":[{"path":".claude/skills/demo","ownedKeys":[],"mode":"copy"},
            {"path":".mcp.json","ownedKeys":["a","b"],"entries":[{"resourceId":"mcp/a","keyPath":["mcpServers","a"],"value":{}},{"resourceId":"mcp/b","keyPath":["mcpServers","b"],"value":{}}]}]
        })).unwrap();
        let rel = WriteScope::Project.lock_path("claude").unwrap();
        store(&root, &rel, &encode(&lock).unwrap()).unwrap();
        remove_references(&home, root.to_str().unwrap(), "claude", WriteScope::Project, &["skill/demo".into(),"mcp/a".into()], "before").unwrap();
        lock = json(&read_file(&root, &rel).unwrap()).unwrap();
        assert_eq!(lock.resources.len(), 1); assert_eq!(lock.resources[0].resource_id, "mcp/b");
        assert_eq!(lock.outputs.len(), 1); assert_eq!(lock.outputs[0].owned_keys, vec!["b"]);
        assert_eq!(fs::read_to_string(root.join(".claude/skills/demo/SKILL.md")).unwrap(), "native");
        assert!(remove_references(&home, root.to_str().unwrap(), "claude", WriteScope::Project, &["mcp/b".into()], "before").is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn user_cleanup_keeps_other_bindings_and_rejects_symlink_lock() {
        let home = std::env::temp_dir().join(format!("ageneat-reference-user-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&home).unwrap();
        let home = fs::canonicalize(home).unwrap();
        let lock = serde_json::json!({"schemaVersion":"1.0","agentId":"claude","updatedAt":"before","resources":[{"resourceId":"mcp/a"},{"resourceId":"mcp/b"}],"outputs":[]});
        let relative = WriteScope::User.lock_path("claude").unwrap();
        store(&home, &relative, &serde_json::to_vec(&lock).unwrap()).unwrap();
        remove_references(&home, home.to_str().unwrap(), "claude", WriteScope::User, &["mcp/a".into()], "before").unwrap();
        let current: AgentLock = json(&read_file(&home, &relative).unwrap()).unwrap();
        assert_eq!(current.resources.len(), 1);
        assert_eq!(current.resources[0].resource_id, "mcp/b");
        #[cfg(unix)] {
            let target = home.join("original.json");
            fs::rename(home.join(&relative), &target).unwrap();
            std::os::unix::fs::symlink(&target, home.join(&relative)).unwrap();
            assert!(remove_references(&home, home.to_str().unwrap(), "claude", WriteScope::User, &["mcp/b".into()], &current.updated_at).is_err());
            assert!(target.exists());
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn plugin_cleanup_retains_other_plugin_keys_and_shared_file_baselines() {
        let mut lock: ProjectLock = serde_json::from_value(serde_json::json!({
            "schemaVersion":"1.0", "projectId":"id", "agentId":"claude", "updatedAt":"before",
            "resources":[{"resourceId":"plugin/claude/demo"},{"resourceId":"plugin/claude/keep"}],
            "outputs":[{"path":".claude/settings.json","ownedKeys":["demo@market","keep@market"],"hash":"preserve"}]
        })).unwrap();
        detach(&mut lock, "claude", WriteScope::Project, &["plugin/claude/demo".into()]);
        assert_eq!(lock.outputs[0].owned_keys, vec!["keep@market"]);
        assert_eq!(lock.outputs[0].hash.as_deref(), Some("preserve"));
        assert_eq!(lock.resources[0].resource_id, "plugin/claude/keep");
    }

}
