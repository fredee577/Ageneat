use super::preset::PresetResourceReference;
use serde::{Deserialize, Serialize};

// Copy 独立保存内容；Symlink 仅引用 Library。 / Copy owns content; Symlink references Library.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SkillWriteMode { #[default] Copy, Symlink }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ProjectGitIgnoreMode {
    Gitignore,
    GitInfoExclude,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum InstructionBlock {
    Existing { path: String, #[serde(rename = "expectedHash")] expected_hash: String },
    Resource { #[serde(rename = "resourceId")] resource_id: String },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstructionFileDraft {
    pub path: String,
    pub expected_hash: Option<String>,
    pub removed: bool,
    pub blocks: Vec<InstructionBlock>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstructionDraft {
    pub path: String,
    pub expected_hash: Option<String>,
    pub keep_existing: bool,
    pub removed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginStateChange { pub identifier: String, pub enabled: bool }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginStateDraft { pub path: String, pub expected_hash: String, pub changes: Vec<PluginStateChange> }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginRemovalDraft { pub path: String, pub expected_hash: String, pub identifiers: Vec<String>, #[serde(default, skip_serializing_if = "Vec::is_empty")] pub retained_identifiers: Vec<String> }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
// 仅本次项目操作使用，来源与内容由执行层重新核对。 / Revalidate native sources for this project operation only.
pub struct ExistingResourceDraft {
    pub kind: String, pub name: String, pub path: String, pub expected_hash: String,
    pub content_hash: Option<String>, pub resource_id: String, pub action: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectResourceInspection { pub library_linked_skills: Vec<String>, pub skill_metrics: std::collections::BTreeMap<String, crate::models::library::SkillMetrics>, pub files: Vec<ProjectFile>, pub resources: Vec<ProjectResource>, pub lock: Option<ProjectLock> }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInput {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub existing_resources: Vec<ExistingResourceDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_removal: Option<PluginRemovalDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_state: Option<PluginStateDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instruction: Option<InstructionDraft>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub instruction_files: Vec<InstructionFileDraft>,
    #[serde(default)]
    pub removed_resources: Vec<String>,
    #[serde(default)]
    pub skill_modes: std::collections::BTreeMap<String, SkillWriteMode>,
    pub path: String,
    pub agent_id: String,
    pub resources: Vec<PresetResourceReference>,
    #[serde(default)]
    pub git_ignore_mode: Option<ProjectGitIgnoreMode>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectFile {
    // 直接目标仅用于展示和改指；target 保留最终目标语义。 / Direct target is for display and relinking; target remains resolved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct_target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    pub path: String,
    pub bytes: Option<Vec<u8>>,
    pub hash: Option<String>,
    #[serde(default)]
    pub directory: bool,
}
// 预期条目与真实文件哈希分离，支持保留本地差异。 / Expected entries are separate from actual file hashes.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfigurationEntryBaseline {
    pub resource_id: String,
    pub key_path: Vec<String>,
    pub value: serde_json::Value,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectOutput {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub plugin_keys: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<SkillWriteMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_hash: Option<String>,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    pub owned_keys: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entries: Vec<ConfigurationEntryBaseline>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectLock {
    // API 绑定不含密钥，独立于资源清单。 / API bindings contain no secret and are independent of resources.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_configuration: Option<super::api_configuration::Binding>,
    pub schema_version: String,
    pub project_id: String,
    pub agent_id: String,
    pub updated_at: String,
    pub resources: Vec<PresetResourceReference>,
    pub outputs: Vec<ProjectOutput>,
    #[serde(default)]
    pub git_ignore_mode: Option<ProjectGitIgnoreMode>,
    #[serde(default)]
    pub git_ignore_entries: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectResource {
    pub resource_id: String,
    pub kind: String,
    pub files: Vec<ProjectFile>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectSnapshot {
    pub input: ProjectInput,
    pub project_id: String,
    pub files: Vec<ProjectFile>,
    pub lock: Option<ProjectLock>,
    pub lock_hash: Option<String>,
    pub resources: Vec<ProjectResource>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectWrite {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub plugin_keys: Vec<String>,
    #[serde(default = "default_track_hash")]
    pub track_hash: bool,
    pub path: String,
    pub bytes: Option<Vec<u8>>,
    pub owned_keys: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entries: Vec<ConfigurationEntryBaseline>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectSkillWrite {
    #[serde(default)]
    pub mode: SkillWriteMode,
    pub resource_id: Option<String>,
    pub path: String,
    pub replace: bool,
    #[serde(default)]
    pub keep_existing: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectPlan {
    pub snapshot: ProjectSnapshot,
    pub writes: Vec<ProjectWrite>,
    pub skills: Vec<ProjectSkillWrite>,
    pub resources: Vec<PresetResourceReference>,
    #[serde(default)]
    pub conflicts: Vec<serde_json::Value>,
    #[serde(default)]
    pub retained_paths: Vec<String>,
}

// 初始化只登记已存在的输出，不执行计划中的写入。 / Initialization registers existing outputs without executing writes.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InitialAgentLockRequest {
    pub agent_id: String,
    pub plans: Vec<ProjectPlan>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInfo {
    pub project_id: String,
    pub name: String,
    pub path: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PendingProject {
    pub project_id: String,
    pub agent_id: String,
    pub paths: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectWriteResult {
    pub project_id: String,
    pub path: String,
    #[serde(default)]
    pub skipped_skills: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectClearRequest {
    pub path: String,
    pub agent_id: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectClearCheck {
    pub modified_paths: Vec<String>,
    pub lock_hash: String,
    pub outputs: Vec<ProjectOutput>,
    pub files: Vec<ProjectFile>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectClearWrite { pub path: String, pub expected_hash: String, pub bytes: Vec<u8> }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectClearPlan { pub lock_hash: String, pub writes: Vec<ProjectClearWrite> }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectClearMode {
    RecordsOnly,
    DeleteAll,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectClearResult {
    pub failed_paths: Vec<String>,
}
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAgeneatCleanupResult {
    pub failed_paths: Vec<String>,
    pub removed_paths: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectNewSessionRequest {
    pub path: String,
    pub agent_id: String,
}

// 用户 Lock 共用资源与输出结构，不保存项目身份和 Git 配置。 / User locks share resources and outputs without project identity or Git settings.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentLock {
    // API 绑定不含密钥，独立于资源清单。 / API bindings contain no secret and are independent of resources.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_configuration: Option<super::api_configuration::Binding>,
    pub schema_version: String,
    pub agent_id: String,
    pub updated_at: String,
    pub resources: Vec<PresetResourceReference>,
    pub outputs: Vec<ProjectOutput>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentConfigurationInput {
    #[serde(default)]
    pub existing_resources: Vec<ExistingResourceDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_state: Option<PluginStateDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instruction: Option<InstructionDraft>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub instruction_files: Vec<InstructionFileDraft>,
    #[serde(default)]
    pub removed_resources: Vec<String>,
    #[serde(default)]
    pub skill_modes: std::collections::BTreeMap<String, SkillWriteMode>,
    pub agent_id: String,
    pub resources: Vec<PresetResourceReference>,
}

fn default_track_hash() -> bool { true }
