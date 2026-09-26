use crate::models::source_snapshot::{NativeFileWrite, SourceSnapshot};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ResourceConflictResolution {
    Remove,
    Replace,
    New,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMcpOrganizeCandidate {
    // 用户仅跳过来源修改，默认仍执行原动作。 / User skips only source changes; default behavior is preserved.
    #[serde(default)]
    pub user_skip: bool,
    pub source: Option<SourceSnapshot>,
    pub definition: serde_json::Value,
    pub definition_transport: String,
    pub agent_id: String,
    pub name: String,
    pub original_path: String,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePluginOrganizeCandidate {
    #[serde(default)]
    pub user_skip: bool,
    pub source: Option<SourceSnapshot>,
    pub settings: Option<SourceSnapshot>,
    pub manifest: Option<serde_json::Value>,
    pub catalog: serde_json::Value,
    pub library_resource_id: String,
    pub native_enabled: bool,
    pub agent_id: String,
    pub identifier: String,
    pub name: String,
    pub original_path: String,
    pub settings_path: String,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeApiKeyOrganizeCandidate {
    pub source: Option<SourceSnapshot>,
    pub value: String,
    pub base_url: Option<String>,
    pub agent_id: String,
    pub base_url_key: Option<String>,
    pub key_name: String,
    pub original_path: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareResourceOrganizeRequest {
    pub api_keys: Vec<NativeApiKeyOrganizeCandidate>,
    pub mcps: Vec<NativeMcpOrganizeCandidate>,
    pub plugins: Vec<NativePluginOrganizeCandidate>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedMcpCandidate {
    #[serde(flatten)]
    pub candidate: NativeMcpOrganizeCandidate,
    pub checksum: String,
    pub library_status: String,
    pub resource_id: String,
    pub transport: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedPluginCandidate {
    #[serde(flatten)]
    pub candidate: NativePluginOrganizeCandidate,
    pub checksum: String,
    pub library_action: String,
    pub library_status: String,
    pub resource_id: String,
    pub user_enabled: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedApiKeyCandidate {
    #[serde(flatten)]
    pub candidate: NativeApiKeyOrganizeCandidate,
    pub masked_value: String,
    pub library_status: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResourceConflict {
    pub candidate_key: String,
    pub existing_checksum: Option<String>,
    pub existing_name: String,
    pub existing_path: String,
    pub existing_reveal_path: String,
    pub existing_source: String,
    pub candidate_reveal_path: String,
    pub kind: String,
    pub name: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePrepareResourceOrganizeResult {
    pub api_keys: Vec<PreparedApiKeyCandidate>,
    pub conflicts: Vec<NativeResourceConflict>,
    pub mcps: Vec<PreparedMcpCandidate>,
    pub plugins: Vec<PreparedPluginCandidate>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceConflictDecision {
    pub candidate_key: String,
    pub new_name: Option<String>,
    pub resolution: ResourceConflictResolution,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResourceOrganizeRequest {
    pub native_writes: Vec<NativeFileWrite>,
    pub api_keys: Vec<NativeApiKeyOrganizeCandidate>,
    pub backup_id: String,
    pub decisions: Vec<ResourceConflictDecision>,
    pub mcps: Vec<NativeMcpOrganizeCandidate>,
    pub plugins: Vec<NativePluginOrganizeCandidate>,
    pub prepared: NativePrepareResourceOrganizeResult,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizedMcp {
    pub action: String,
    pub agent_id: String,
    pub name: String,
    pub resource_id: String,
    pub user_state: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizedPlugin {
    pub action: String,
    pub agent_id: String,
    pub name: String,
    pub resource_id: String,
    pub user_state: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizedApiKey {
    pub base_url: Option<String>,
    pub key_name: String,
    pub masked_value: String,
    pub record_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResourceOrganizeResult {
    pub api_keys: Vec<OrganizedApiKey>,
    pub mcps: Vec<OrganizedMcp>,
    pub plugins: Vec<OrganizedPlugin>,
}
