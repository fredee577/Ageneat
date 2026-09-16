use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BackupModule {
    Instruction,
    Skill,
    Plugin,
    Mcp,
    AgentSettings,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
/// modify 改写内容；move 迁移节点；clear 清空目录子节点；remove 删除整个节点。 / Modify content; move a node; clear directory children; remove the whole node.
pub enum BackupPlannedOperation {
    Modify,
    Move,
    Clear,
    Remove,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BackupEntryType {
    File,
    Directory,
    Symlink,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPlanEntry {
    pub expected_entry_type: Option<BackupEntryType>,
    pub modules: Vec<BackupModule>,
    pub original_path: String,
    pub planned_operation: BackupPlannedOperation,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentBackupPlan {
    pub agent_id: String,
    pub entries: Vec<BackupPlanEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeBackupRequest {
    pub plans: Vec<AgentBackupPlan>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifestEntry {
    pub agent_id: String,
    pub modules: Vec<BackupModule>,
    pub original_path: String,
    pub backup_path: String,
    pub entry_type: BackupEntryType,
    pub planned_operation: BackupPlannedOperation,
    pub checksum: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link_target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link_target_scope: Option<LinkTargetScope>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkTargetScope {
    // 保留旧 manifest 序列化值，避免改变已有备份格式。 / Preserve the legacy manifest value for existing backups.
    #[serde(rename = "claudeInternal")]
    AgentInternal,
    External,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub schema_version: u8,
    pub backup_id: String,
    pub created_at: String,
    pub agent_ids: Vec<String>,
    pub entries: Vec<BackupManifestEntry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentBackupResult {
    pub agent_id: String,
    pub backup_path: String,
    pub entry_count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeBackupResult {
    pub backup_id: String,
    pub backup_path: String,
    pub agent_ids: Vec<String>,
    pub agent_backups: Vec<AgentBackupResult>,
    pub entries: Vec<BackupManifestEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRestoreBackupRequest {
    pub backup_id: String,
    #[serde(default)]
    pub agent_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRestoreBackupResult {
    pub backup_id: String,
    pub restored_entry_count: usize,
}
