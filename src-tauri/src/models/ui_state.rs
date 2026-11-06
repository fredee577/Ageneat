use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUiState {
    pub agent_filter: String,
    pub selected_project_id: Option<String>,
    pub hidden_project_ids: Vec<String>,
    pub project_highlights: std::collections::BTreeMap<String, String>,
}

impl Default for ProjectUiState {
    fn default() -> Self {
        Self {
            agent_filter: "all".into(),
            selected_project_id: None,
            hidden_project_ids: Vec::new(),
            project_highlights: Default::default(),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryUiState {
    pub pinned_resource_ids: Vec<String>,
    // 默认询问，仅归档确认可关闭。 / Ask by default; applies only to archive confirmation.
    #[serde(default)]
    pub skip_archive_confirmation: bool,
}
