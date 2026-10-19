use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillMetrics {
    pub skill_total_bytes: u64,
    pub preload_bytes: u64,
    pub full_load_bytes: u64,
    pub extra_file_count: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryResource {
    pub id: String,
    pub access: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    pub name: String,
    pub description: String,
    pub path: String,
    pub tags: Vec<String>,
    pub estimated_tokens: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_metrics: Option<SkillMetrics>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset: Option<crate::models::preset::PresetDefinition>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCatalog {
    pub resources: Vec<LibraryResource>,
    pub unavailable_count: usize,
}
