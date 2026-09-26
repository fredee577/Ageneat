mod filesystem;

pub use filesystem::FilesystemOperation;

use std::collections::BTreeMap;
use std::io;
use std::path::Path;

use serde::Serialize;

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

    pub fn with_reason(mut self, reason: &str) -> Self {
        self.params.insert("reason".into(), reason.into());
        self
    }

    pub fn organize_item(self, path: &str, operation: &str, name: &str) -> Self {
        let mut error = self.organize_source(path, operation);
        error.params.insert("itemName".into(), name.into());
        error
    }

    pub fn organize_source(mut self, path: &str, operation: &str) -> Self {
        self.params
            .entry("sourcePath".into())
            .or_insert(path.into());
        self.params.entry("path".into()).or_insert(path.into());
        self.params
            .entry("operation".into())
            .or_insert(operation.into());
        self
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

    // 文件系统失败统一在 Native 边界分类，Adapter 不直接判断系统错误。 / Classify filesystem failures at the Native boundary; adapters never inspect OS errors.
    pub fn filesystem(operation: FilesystemOperation, path: &Path, source: &io::Error) -> Self {
        let mut error = Self::new(filesystem::classify(source));
        error.params.insert(
            "path".to_owned(),
            serde_json::Value::String(path.to_string_lossy().into_owned()),
        );
        error.params.insert(
            "operation".to_owned(),
            serde_json::Value::String(operation.as_str().to_owned()),
        );
        error.with_diagnostic(|| filesystem::diagnostic(operation, path, source))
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
