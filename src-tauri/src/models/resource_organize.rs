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
    // 新资源标签，更新时保留已有值。 / Initial tags; preserve existing values on update.
    #[serde(default)]
    pub tags: Vec<String>,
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

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativePrepareResourceOrganizeRequest {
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeResourceOrganizeRequest {
    pub native_writes: Vec<NativeFileWrite>,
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
pub struct NativeResourceOrganizeResult {
    pub mcps: Vec<OrganizedMcp>,
    pub plugins: Vec<OrganizedPlugin>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_api_key_scan_ingestion_contracts() {
        let prepare = serde_json::json!({ "mcps": [], "plugins": [] });
        assert!(serde_json::from_value::<NativePrepareResourceOrganizeRequest>(prepare.clone()).is_ok());
        let mut removed = prepare.clone();
        removed["apiKeys"] = serde_json::json!([{ "value": "fixture-secret" }]);
        assert!(serde_json::from_value::<NativePrepareResourceOrganizeRequest>(removed).is_err());
        let mut execute = serde_json::json!({
            "mcps": [], "plugins": [], "nativeWrites": [], "backupId": "fixture",
            "decisions": [], "prepared": { "mcps": [], "plugins": [], "conflicts": [] }
        });
        assert!(serde_json::from_value::<NativeResourceOrganizeRequest>(execute.clone()).is_ok());
        execute["apiKeys"] = serde_json::json!([{ "value": "fixture-secret" }]);
        assert!(serde_json::from_value::<NativeResourceOrganizeRequest>(execute).is_err());
        assert!(serde_json::from_value::<crate::models::library_only::LibraryOnlyRequest>(
            serde_json::json!({ "kind": "apiKey", "candidate": { "value": "fixture-secret" } })
        ).is_err());
    }
}
