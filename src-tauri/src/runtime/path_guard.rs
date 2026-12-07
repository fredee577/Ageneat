use crate::errors::AppError;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionClient { pub originator: String, pub source: String }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionPolicy {
    pub record_type: String,
    pub id_paths: Vec<String>,
    pub project_path: String,
    pub source_path: String,
    pub originator_path: String,
    pub desktop_clients: Vec<SessionClient>,
    pub cli_origins: Vec<String>,
    pub cli_sources: Vec<String>,
    pub deep_link_prefix: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UserSettingField { pub path: Vec<String>, pub values: Vec<serde_json::Value> }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentBoundary {
    #[serde(default)]
    pub shared_lock_path: Option<String>,
    // Adapter 声明可编辑字段与值，Rust 独立限制写入范围。 / Adapters declare editable fields and values; Rust independently bounds writes.
    #[serde(default)]
    pub user_settings_path: Option<String>,
    #[serde(default)]
    pub user_setting_fields: Vec<UserSettingField>,
    #[serde(default)]
    pub project_history_root: Option<String>,
    #[serde(default)]
    pub session_policy: Option<SessionPolicy>,
    // 目录深度与文件格式由 Adapter 声明，Rust 只执行边界校验。 / Adapters declare depth and filenames; Rust enforces the boundaries.
    #[serde(default)]
    pub project_history_depth: Option<usize>,
    #[serde(default)]
    pub session_file_pattern: Option<String>,
    #[serde(default)]
    pub project_history_index: Option<String>,
    #[serde(default)]
    pub resume_executable: Option<String>,
    #[serde(default)]
    pub resume_args: Vec<String>,
    #[serde(default)]
    pub new_executable: Option<String>,
    #[serde(default)]
    pub new_args: Vec<String>,
    #[serde(default)]
    pub initial_args: Vec<String>,
    // 未声明项目边界的 Adapter 不允许项目写入。 / Adapters without declared project boundaries cannot write project files.
    #[serde(default)]
    pub project_files: Vec<String>,
    #[serde(default)]
    pub user_files: Vec<String>,
    #[serde(default)]
    pub plugin_config_path: Option<String>,
    #[serde(default)]
    pub plugin_roots: Vec<String>,
    #[serde(default)]
    pub project_plugin_config_path: Option<String>,
    #[serde(default)]
    pub plugin_state_strategy: Option<String>,
    #[serde(default)]
    pub plugin_filter_fields: Vec<String>,
    #[serde(default)]
    pub plugin_restore_key: Option<String>,
    #[serde(default)]
    pub plugin_config_key: Option<String>,
    // 对应 Adapter 的资源 ID 来源，仅用于解除 Lock 归属。 / Mirror Adapter identity sources for lock detachment only.
    pub plugin_resource_identity: Option<String>,
    #[serde(default)]
    pub allow_user_plugin_entry_addition: bool,
    #[serde(default)]
    pub plugin_enabled_path: Vec<String>,
    #[serde(default)]
    pub mcp_config_paths: Vec<String>,
    #[serde(default)]
    pub mcp_config_key: Option<String>,
    #[serde(default)]
    pub project_skill_root: Option<String>,
    #[serde(default)]
    pub project_compatible_skill_roots: Vec<String>,
    pub native_agent: bool,
    pub directory: String,
    pub label: String,
    pub roots: Vec<String>,
    pub scan_root: String,
    pub skill_root: String,
    #[serde(default)]
    pub project_instruction_files: Vec<String>,
    #[serde(default)]
    pub project_instruction_roots: Vec<String>,
    pub instruction_files: Vec<String>,
    pub instruction_roots: Vec<String>,
}

impl AgentBoundary {
    pub(crate) fn is_plugin_path(&self, path: &str) -> bool {
        self.plugin_config_path.as_deref() == Some(path) || self.project_plugin_config_path.as_deref() == Some(path)
    }
}

pub(crate) fn boundaries() -> &'static BTreeMap<String, AgentBoundary> {
    static VALUE: OnceLock<BTreeMap<String, AgentBoundary>> = OnceLock::new();
    VALUE.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/adapters/agent-boundaries.json"))
            .expect("受信任的 Adapter 边界声明必须有效 / Trusted Adapter boundaries must be valid")
    })
}

pub(crate) fn boundary(agent_id: &str) -> Result<&'static AgentBoundary, AppError> {
    boundaries().get(agent_id).ok_or_else(AppError::unsupported)
}

pub(crate) fn is_safe_relative_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && Path::new(path)
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
}

pub(crate) fn is_within(path: &str, root: &str) -> bool {
    path == root
        || path
            .strip_prefix(root)
            .is_some_and(|tail| tail.starts_with('/'))
}

pub(crate) fn is_allowed_user_scan_path(path: &str) -> bool {
    is_safe_relative_path(path)
        && boundaries()
            .values()
            .filter(|scope| scope.native_agent)
            .any(|scope| {
                path == scope.scan_root
                    || scope.roots.iter().any(|root| is_within(path, root))
            })
}

pub(crate) fn is_allowed_backup_path(agent_id: &str, path: &str) -> bool {
    is_safe_relative_path(path)
        && boundary(agent_id)
            .is_ok_and(|scope| scope.roots.iter().any(|root| is_within(path, root)))
}

pub(crate) fn is_safe_backup_id(backup_id: &str) -> bool {
    !backup_id.is_empty()
        && backup_id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

// 原生写入不得沿父级链接越界；末级链接只能由节点操作处理。 / Native writes cannot follow ancestor links; node operations handle leaf links.
pub(crate) fn guarded_source(
    user_home: &Path,
    agent_id: &str,
    path: &str,
) -> Result<PathBuf, AppError> {
    if !is_allowed_backup_path(agent_id, path) {
        return Err(AppError::path_out_of_bounds());
    }
    let mut current = user_home.to_path_buf();
    for part in Path::new(path).components() {
        current.push(part);
        if std::fs::symlink_metadata(&current)
            .is_ok_and(|metadata| metadata.file_type().is_symlink())
        {
            return Err(AppError::path_out_of_bounds());
        }
    }
    Ok(current)
}

// 只读入口先由调用方按 Adapter 验证；允许父目录链接，不用于写入或删除。 / Adapter-validated read entries may traverse ancestor links; never use for mutation.
pub(crate) fn read_only_path(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(relative) || relative.chars().any(char::is_control) { return Err(AppError::path_out_of_bounds()); }
    Ok(root.join(relative))
}

pub(crate) fn resolve_read_only_path(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let source = read_only_path(root, relative)?;
    std::fs::canonicalize(&source).map_err(|error| AppError::filesystem(crate::errors::FilesystemOperation::Read, &source, &error))
}

// 限制逻辑入口而非最终位置，支持外置磁盘与共享目录。 / Bound logical entries, not resolved targets, for external and shared storage.
pub(crate) fn read_only_source_path(user_home: &Path, agent_id: &str, path: &str) -> Result<PathBuf, AppError> {
    if !is_allowed_backup_path(agent_id, path) { return Err(AppError::path_out_of_bounds()); }
    read_only_path(user_home, path)
}

pub(crate) fn guarded_read_only_source(user_home: &Path, agent_id: &str, path: &str) -> Result<PathBuf, AppError> {
    if !is_allowed_backup_path(agent_id, path) { return Err(AppError::path_out_of_bounds()); }
    resolve_read_only_path(user_home, path)
}

#[cfg(test)]
mod declaration_tests {
    use super::*;

    #[test]
    fn declared_targets_remain_inside_native_boundaries() {
        let declarations: serde_json::Value = serde_json::from_str(include_str!("../../../src/adapters/agent-boundaries.json")).unwrap();
        for (id, scope) in boundaries().iter().filter(|(_, scope)| scope.native_agent) {
            let rules = &declarations[id];
            let path = |field: &str| rules[field].as_str().unwrap();
            assert!(scope.user_files.iter().any(|p| p == path("userInstructionPath")));
            assert!(scope.project_files.iter().any(|p| p == path("projectInstructionPath")));
            assert!(scope.instruction_files.iter().any(|p| p == path("userInstructionPath")));
            assert!(scope.project_instruction_files.iter().any(|p| p == path("projectInstructionPath")));
            for field in ["userInstructionPath", "userMcpPath", "pluginConfigPath"] {
                assert!(is_allowed_backup_path(id, path(field)), "{id}: {field}");
                assert!(scope.user_files.iter().any(|p| p == path(field)));
            }
            assert!(scope.project_files.iter().any(|p| p == path("projectMcpPath")));
            for root in &scope.project_compatible_skill_roots {
                assert!(is_safe_relative_path(root));
                assert_ne!(Some(root), scope.project_skill_root.as_ref());
            }
            assert!(!is_allowed_backup_path(id, "../outside"));
            assert!(!is_allowed_backup_path(id, &format!("{}/../outside", scope.scan_root)));
        }
        let shared = boundary("agentsSharedSkills").unwrap();
        assert!(!shared.native_agent);
        assert!(is_allowed_backup_path("agentsSharedSkills", &format!("{}/demo", shared.skill_root)));
        for id in ["claude", "codex"] {
            assert!(!is_allowed_backup_path(id, &format!("{}/demo", shared.skill_root)));
        }
    }
}

#[cfg(all(test, unix))]
mod read_only_link_tests {
    use super::*;
    #[test]
    fn allows_external_roots_but_rejects_traversal_and_unresolvable_links() {
        let base = std::env::temp_dir().join(format!("read-only-links-{}", uuid::Uuid::new_v4()));
        let home = base.join("home");
        let outside = base.join("outside");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("settings.json"), "{}").unwrap();
        std::os::unix::fs::symlink("../outside", home.join(".claude")).unwrap();
        let resolved = guarded_read_only_source(&home, "claude", ".claude/settings.json").unwrap();
        assert_eq!(resolved, std::fs::canonicalize(outside.join("settings.json")).unwrap());
        assert!(guarded_source(&home, "claude", ".claude/settings.json").is_err());
        for invalid in ["../outside/settings.json", ".claude/../../outside/settings.json", "/etc/hosts", ".other/settings.json"] {
            assert!(guarded_read_only_source(&home, "claude", invalid).is_err());
        }
        std::os::unix::fs::symlink("loop", outside.join("loop")).unwrap();
        std::os::unix::fs::symlink("missing", outside.join("broken")).unwrap();
        assert!(guarded_read_only_source(&home, "claude", ".claude/loop").is_err());
        assert!(guarded_read_only_source(&home, "claude", ".claude/broken").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }
}
