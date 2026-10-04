use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum LatestVersionSource {
    NpmDistTag {
        package_name: String,
        tag: String,
    },
    Pypi {
        package_name: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum LatestVersionCheck {
    Available { version: String },
    Timeout,
    Failed,
}
