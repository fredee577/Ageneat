use serde::Deserialize;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LocalFileBoundary {
    UserScan,
    AgeneatLibrary,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFileReference {
    pub boundary: LocalFileBoundary,
    pub path: String,
}
