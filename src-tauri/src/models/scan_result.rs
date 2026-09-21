use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentDiscoveryTarget {
    pub agent_id: String,
    pub command_names: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentDiscoveryRequest {
    pub agents: Vec<AgentDiscoveryTarget>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SupportedPlatform {
    Macos,
    Windows,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentInstallation {
    pub agent_id: String,
    pub executable_path: Option<String>,
    pub installed: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentDiscoveryResult {
    pub agents: Vec<AgentInstallation>,
    pub platform: SupportedPlatform,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeScanRequest {
    pub agent_id: String,
    #[serde(default)]
    pub exact_file_paths: Vec<String>,
    pub relative_paths: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeScannedFile {
    pub content: Option<String>,
    pub resolved_path: String,
    pub size_bytes: u64,
    pub source_path: String,
}

/// 软链接节点存在但其目标无法解析时，保留链接文本供上层展示与后续整理。 / Preserve a dangling link's text for display and later organization.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeDanglingLink {
    pub source_path: String,
    pub target_path: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeScanResult {
    pub dangling_links: Vec<NativeDanglingLink>,
    pub root_available: bool,
    pub files: Vec<NativeScannedFile>,
    pub skipped_paths: Vec<String>,
    pub symlink_paths: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeSharedSkillScanResult {
    /// `false` 表示用户尚未创建共享资源根目录。 / Indicates that the shared resource root has not been created.
    pub agents_root_available: bool,
    pub dangling_links: Vec<NativeDanglingLink>,
    pub files: Vec<NativeScannedFile>,
    pub skipped_paths: Vec<String>,
    pub symlink_paths: Vec<String>,
}
