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
    pub plugin_config_key: Option<String>,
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

/// 只读缓存可经由版本别名软链接解析，但最终实体仍须留在声明的 Agent 根目录内。 / Read-only caches may resolve version-alias links, but their final entity must remain inside the declared Agent root.
pub(crate) fn guarded_read_only_source(
    user_home: &Path,
    agent_id: &str,
    path: &str,
) -> Result<PathBuf, AppError> {
    if !is_allowed_backup_path(agent_id, path) {
        return Err(AppError::path_out_of_bounds());
    }
    let scope = boundary(agent_id)?;
    let source = user_home.join(path);
    let resolved = std::fs::canonicalize(&source).map_err(|_| AppError::precondition_failed())?;
    let allowed = scope
        .roots
        .iter()
        .filter(|root| is_within(path, root))
        .any(|root| {
            std::fs::canonicalize(user_home.join(root))
                .is_ok_and(|resolved_root| resolved.starts_with(resolved_root))
        });
    if !allowed {
        return Err(AppError::path_out_of_bounds());
    }
    Ok(resolved)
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
