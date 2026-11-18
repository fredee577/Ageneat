use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub resource_id: String,
    pub service_id: String,
    pub protocol: String,
    pub model: String,
    pub roles: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub catalog_models: Vec<String>,
    pub target_path: String,
    pub managed_fields: Vec<Vec<String>>,
}
