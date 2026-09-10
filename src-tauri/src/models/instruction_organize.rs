use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstructionSourceType {
    Main,
    Rule,
    Included,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstructionConflictResolution {
    Skip,
    Replace,
    New,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionOrganizeSource {
    pub original_path: String,
    pub source_type: InstructionSourceType,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInstructionOrganizeRequest {
    pub agent_id: String,
    pub backup_id: String,
    pub sources: Vec<InstructionOrganizeSource>,
    pub candidates: Vec<PreparedInstructionCandidate>,
    pub decisions: Vec<InstructionConflictDecision>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareInstructionOrganizeRequest {
    pub agent_id: String,
    pub sources: Vec<InstructionOrganizeSource>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedInstructionCandidate {
    pub original_path: String,
    pub source_type: InstructionSourceType,
    pub checksum: String,
    pub module_file_name: String,
    pub resource_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInstructionConflict {
    pub candidate: PreparedInstructionCandidate,
    pub existing_checksum: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareInstructionOrganizeResult {
    pub candidates: Vec<PreparedInstructionCandidate>,
    pub conflicts: Vec<NativeInstructionConflict>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionConflictDecision {
    pub original_path: String,
    pub resolution: InstructionConflictResolution,
    pub new_module_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizedInstructionModule {
    pub module_file_name: String,
    pub original_path: String,
    pub resource_id: String,
    pub source_type: InstructionSourceType,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInstructionOrganizeResult {
    pub modules: Vec<OrganizedInstructionModule>,
}
