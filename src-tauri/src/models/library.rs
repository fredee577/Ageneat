use serde::{Serialize, Deserialize};
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceSource {
    #[serde(skip_serializing_if = "Option::is_none")] pub method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub observed_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub discovered_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub archive_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub skill_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub repository: Option<RepositorySource>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryRef { #[serde(rename = "type")] pub kind: String, pub name: String }
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositorySource {
    #[serde(rename = "ref", skip_serializing_if = "Option::is_none")] pub reference: Option<RepositoryRef>,
    pub provider: String, pub url: String, pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub commit_sha: Option<String>,
    pub verification: String,
}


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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<ResourceSource>,
    pub id: String,
    pub access: String,
    pub kind: String,
    pub name: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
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
    pub issues: Vec<LibraryReadIssue>,
    pub resources: Vec<LibraryResource>,
    pub unavailable_count: usize,
}


#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryReadIssue {
    pub kind: String,
    pub name: String,
    pub path: String,
    pub reason: String,
    pub field: Option<String>,
}
