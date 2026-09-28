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
