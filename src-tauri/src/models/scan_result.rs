use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentDiscoveryTarget {
    pub agent_id: String,
    pub command_names: Vec<String>,
    pub launch: Option<CliLaunchRule>,
    pub config_directory: String,
    pub cli_paths: Vec<String>,
    pub bundled_cli_paths: Vec<String>,
    pub desktop_names: Vec<String>,
    pub desktop_bundle_ids: Vec<String>,
    pub windows_desktop_paths: Vec<String>,
    #[serde(default)]
    pub windows_package_names: Vec<String>,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CliLaunchRule {
    pub command: String,
    pub args: Vec<String>,
    pub version_pattern: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CliLaunchStatus {
    Available,
    CommandNotFound,
    ExecutionFailed,
    Timeout,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CliLaunch {
    pub command: String,
    pub status: CliLaunchStatus,
    pub command_path: Option<String>,
    pub checked_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentDiscoveryRequest {
    #[serde(default)]
    pub cli_only: bool,
    pub agents: Vec<AgentDiscoveryTarget>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SupportedPlatform {
    Macos,
    Windows,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInstallation {
    pub agent_id: String,
    pub config_root: Option<String>,
    pub target_root: String,
    pub editions: std::collections::BTreeMap<String, EditionInstallation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directory_error: Option<crate::errors::AppError>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditionInstallation {
    pub installed: bool,
    pub version: Option<String>,
    pub manual_adjust: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub executable_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launch: Option<CliLaunch>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedAgentInstallation {
    pub config_root: Option<String>,
    pub editions: std::collections::BTreeMap<String, EditionInstallation>,
}

#[derive(Debug, Serialize)]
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
