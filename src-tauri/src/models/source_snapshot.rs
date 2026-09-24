use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceReference {
    pub agent_id: String,
    #[serde(default)]
    pub allow_read_only_symlinks: bool,
    pub path: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFile {
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSnapshot {
    pub agent_id: String,
    #[serde(default)]
    pub allow_read_only_symlinks: bool,
    pub path: String,
    pub checksum: String,
    pub text_files: std::collections::BTreeMap<String, String>,
    pub content: Option<String>,
    pub files: Vec<SourceFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFileWrite {
    pub agent_id: String,
    pub original_path: String,
    pub expected_checksum: String,
    pub content: String,
}
