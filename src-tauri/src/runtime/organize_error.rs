use crate::errors::AppError;
use std::path::Path;

// 操作上下文只补充结构化事实，不改变底层安全校验。 / Context adds structured facts without changing safety checks.
pub(crate) struct OrganizeProgress {
    operation: &'static str,
    path: String,
    source: String,
    item_name: String,
    touched: bool,
    blocked: bool,
}

impl OrganizeProgress {
    pub(crate) fn new() -> Self {
        Self {
            operation: "validatePlan",
            path: String::new(),
            source: String::new(),
            item_name: String::new(),
            touched: false,
            blocked: false,
        }
    }
    pub(crate) fn step(
        &mut self,
        operation: &'static str,
        path: &Path,
        source: &str,
        writes: bool,
        blocked: bool,
    ) {
        self.operation = operation;
        self.path = path.to_string_lossy().into_owned();
        self.source = source.to_owned();
        self.touched |= writes;
        self.blocked = blocked;
    }
    pub(crate) fn item(&mut self, name: &str) {
        self.item_name = name.to_owned();
    }
    pub(crate) fn error(self, mut error: AppError) -> AppError {
        error
            .params
            .entry("operation".into())
            .or_insert(self.operation.into());
        if !self.path.is_empty() {
            error
                .params
                .entry("path".into())
                .or_insert(self.path.into());
        }
        if !self.source.is_empty() {
            error
                .params
                .entry("sourcePath".into())
                .or_insert(self.source.into());
        }
        if !self.item_name.is_empty() {
            error
                .params
                .entry("itemName".into())
                .or_insert(self.item_name.into());
        }
        error.params.insert(
            "effect".into(),
            if self.touched { "partial" } else { "unchanged" }.into(),
        );
        if self.blocked {
            error.params.insert("blocked".into(), true.into());
        }
        error
    }
}

pub(crate) fn shared_error(mut error: AppError, operation: &str, path: &Path) -> AppError {
    error.params.insert("blocked".into(), true.into());
    error.params.insert("operation".into(), operation.into());
    error
        .params
        .insert("path".into(), path.to_string_lossy().into_owned().into());
    error
}
