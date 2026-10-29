use serde::{Deserialize, Serialize};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateManualApiKeyRequest {
    pub provider_id: String,
    pub value: String,
    pub service_id: String,
    pub display_name: String,
    pub note: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyUsage {
    pub agent_id: String,
    pub base_url: Option<String>,
    pub env_var: String,
    pub scope: String,
    pub source_path: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyRegistryEntry {
    pub display_name: String,
    pub masked_value: String,
    pub origin: String,
    pub service_id: String,
    pub note: String,
    pub provider_id: String,
    pub record_id: String,
    // MVP 明文持久化，页面遮罩独立处理。 / MVP stores plaintext; UI masking remains separate.
    pub value: String,
    #[serde(default)]
    pub usages: Vec<ApiKeyUsage>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyRegistry {
    pub entries: Vec<ApiKeyRegistryEntry>,
    pub schema_version: String,
    pub updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyCreated { pub record_id: String, pub display_name: String, pub masked_value: String }
impl From<ApiKeyRegistryEntry> for ApiKeyCreated {
    fn from(entry: ApiKeyRegistryEntry) -> Self {
        Self { record_id: entry.record_id, display_name: entry.display_name, masked_value: entry.masked_value }
    }
}
