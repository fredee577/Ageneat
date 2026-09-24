use serde::{Deserialize, Serialize};

use super::backup::BackupEntryType;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SkillSourceMode {
    Move,
    Copy,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SkillConflictResolution {
    Remove,
    Replace,
    New,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSkillOrganizeCandidate {
    pub agent_id: String,
    pub original_path: String,
    pub expected_entry_type: BackupEntryType,
    pub source_mode: SkillSourceMode,
    pub remove_source: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareSkillOrganizeRequest {
    pub candidates: Vec<NativeSkillOrganizeCandidate>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedSkillCandidate {
    pub agent_id: String,
    pub original_path: String,
    pub expected_entry_type: BackupEntryType,
    pub checksum: String,
    pub description: String,
    pub entity_scope: String,
    pub import_origin: String,
    pub library_status: String,
    pub resolved_entity_path: String,
    pub resource_id: String,
    pub skill_name: String,
    pub source_mode: SkillSourceMode,
    pub remove_source: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSkillConflict {
    pub candidate: PreparedSkillCandidate,
    pub existing_name: String,
    pub existing_path: String,
    pub existing_reveal_path: String,
    pub existing_checksum: String,
    pub existing_resource_id: String,
    pub existing_source: String,
    pub candidate_reveal_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareSkillOrganizeResult {
    pub candidates: Vec<PreparedSkillCandidate>,
    pub conflicts: Vec<NativeSkillConflict>,
    pub failures: Vec<SkillPreparationFailure>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillPreparationFailure {
    pub candidate: NativeSkillOrganizeCandidate,
    pub error: crate::errors::AppError,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillConflictDecision {
    pub original_path: String,
    pub resolution: SkillConflictResolution,
    pub new_skill_name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOrganizeSkillsRequest {
    pub backup_id: String,
    pub candidates: Vec<PreparedSkillCandidate>,
    pub decisions: Vec<SkillConflictDecision>,
    #[serde(default)]
    pub native_writes: Vec<crate::models::source_snapshot::NativeFileWrite>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizedSkill {
    pub agent_id: String,
    pub library_path: String,
    pub original_path: String,
    pub resource_id: String,
    pub source_mode: SkillSourceMode,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOrganizeSkillsResult {
    pub skills: Vec<OrganizedSkill>,
}
