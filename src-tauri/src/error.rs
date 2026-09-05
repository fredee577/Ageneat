use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: &'static str,
    pub params: BTreeMap<String, serde_json::Value>,
}

impl AppError {
    pub fn scan_failed() -> Self {
        Self {
            code: "scanFailed",
            params: BTreeMap::new(),
        }
    }

    pub fn invalid_request() -> Self {
        Self {
            code: "invalidRequest",
            params: BTreeMap::new(),
        }
    }

    pub fn unsupported() -> Self {
        Self {
            code: "unsupported",
            params: BTreeMap::new(),
        }
    }

    pub fn not_found() -> Self {
        Self {
            code: "notFound",
            params: BTreeMap::new(),
        }
    }

    pub fn path_out_of_bounds() -> Self {
        Self {
            code: "pathOutOfBounds",
            params: BTreeMap::new(),
        }
    }

    pub fn operation_failed() -> Self {
        Self {
            code: "operationFailed",
            params: BTreeMap::new(),
        }
    }
}
