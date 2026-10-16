use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUiState {
    pub agent_filter: String,
    pub selected_project_id: Option<String>,
}

impl Default for ProjectUiState {
    fn default() -> Self {
        Self {
            agent_filter: "all".into(),
            selected_project_id: None,
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryUiState {
    pub pinned_resource_ids: Vec<String>,
}
