use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InitializationStage {
    FindAgent,
    Scan,
    Backup,
    ConflictCheck,
    Organize,
    NewInstruction,
    Done,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInitializationStatus {
    pub status: InitializationStage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSetInitializationStatusRequest {
    pub status: InitializationStage,
    #[serde(default)]
    pub backup_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDiscardPreparedBackupRequest {
    pub backup_id: String,
}
