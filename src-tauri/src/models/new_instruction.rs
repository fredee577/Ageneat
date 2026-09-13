use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NewInstructionFileState {
    Missing,
    Empty,
    Present,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewInstructionTarget {
    pub agent_id: String,
    pub file_name: String,
    pub original_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareNewInstructionRequest {
    pub targets: Vec<NewInstructionTarget>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedNewInstructionTarget {
    pub agent_id: String,
    pub current_bytes: u64,
    pub current_checksum: Option<String>,
    pub current_estimated_tokens: u64,
    pub file_name: String,
    pub original_path: String,
    pub state: NewInstructionFileState,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareNewInstructionResult {
    pub targets: Vec<PreparedNewInstructionTarget>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeApplyNewInstructionTarget {
    pub agent_id: String,
    pub expected_checksum: Option<String>,
    pub file_name: String,
    pub original_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeApplyNewInstructionRequest {
    pub content: String,
    pub targets: Vec<NativeApplyNewInstructionTarget>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeApplyNewInstructionResult {
    pub written_paths: Vec<String>,
}
