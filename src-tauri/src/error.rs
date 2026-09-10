use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: &'static str,
    pub params: BTreeMap<String, serde_json::Value>,
    // 仅开发构建返回底层诊断，避免正式版暴露本机路径与系统错误。 / Development builds only expose diagnostics to avoid leaking local details in production.
    #[cfg_attr(not(debug_assertions), allow(dead_code))]
    #[cfg_attr(not(debug_assertions), serde(skip_serializing))]
    #[cfg_attr(debug_assertions, serde(skip_serializing_if = "Option::is_none"))]
    pub diagnostic: Option<String>,
}

impl AppError {
    fn new(code: &'static str) -> Self {
        Self {
            code,
            params: BTreeMap::new(),
            diagnostic: None,
        }
    }

    pub fn with_diagnostic(self, build: impl FnOnce() -> String) -> Self {
        #[cfg(debug_assertions)]
        {
            let mut error = self;
            if error.diagnostic.is_none() {
                error.diagnostic = Some(build());
            }
            return error;
        }
        #[cfg(not(debug_assertions))]
        {
            let _ = build;
            self
        }
    }

    pub fn scan_failed() -> Self {
        Self::new("scanFailed")
    }

    pub fn backup_failed() -> Self {
        Self::new("backupFailed")
    }

    pub fn restore_failed() -> Self {
        Self::new("restoreFailed")
    }

    pub fn precondition_failed() -> Self {
        Self::new("preconditionFailed")
    }

    pub fn invalid_request() -> Self {
        Self::new("invalidRequest")
    }

    pub fn unsupported() -> Self {
        Self::new("unsupported")
    }

    pub fn not_found() -> Self {
        Self::new("notFound")
    }

    pub fn path_out_of_bounds() -> Self {
        Self::new("pathOutOfBounds")
    }

    pub fn operation_failed() -> Self {
        Self::new("operationFailed")
    }
}
