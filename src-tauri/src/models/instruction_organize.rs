use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstructionSourceType {
    Main,
    Rule,
    Included,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionOrganizeSource {
    pub module_file_name: String,
    pub remove_source: bool,
    pub description: String,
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
    #[serde(default)]
    pub is_symlink: bool,
    pub original_path: String,
    pub source_type: InstructionSourceType,
    pub checksum: String,
    pub module_file_name: String,
    pub resource_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareInstructionOrganizeResult {
    pub candidates: Vec<PreparedInstructionCandidate>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizedInstructionModule {
    pub source_action: String,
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
