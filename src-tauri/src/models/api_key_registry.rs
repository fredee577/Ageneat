use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateManualApiKeyRequest {
    pub provider_id: String,
    pub value: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeySecretRef {
    pub store: String,
    pub service: String,
    pub account: String,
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

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyRegistryEntry {
    pub display_name: String,
    pub masked_value: String,
    pub origin: String,
    pub provider_id: String,
    pub record_id: String,
    pub secret_ref: ApiKeySecretRef,
    #[serde(default)]
    pub usages: Vec<ApiKeyUsage>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyRegistry {
    pub entries: Vec<ApiKeyRegistryEntry>,
    pub schema_version: String,
    pub updated_at: String,
}
