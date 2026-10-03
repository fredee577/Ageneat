use crate::errors::AppError;

// 开发专用命令；发布构建在原生侧拒绝，不能仅依赖隐藏按钮。 / Native release builds reject this developer command independently of UI visibility.
#[tauri::command]
pub async fn devtool_clear_api_keys() -> Result<(), AppError> {
    if !cfg!(debug_assertions) {
        return Err(AppError::unsupported());
    }
    tauri::async_runtime::spawn_blocking(|| {
        crate::runtime::with_write_lock(|| {
            let home = crate::platform::current_user_home()?;
            for relative in [".ageneat", ".ageneat/secrets", ".ageneat/secrets/api-registry.json"] {
                if std::fs::symlink_metadata(home.join(relative)).is_ok_and(|meta| meta.file_type().is_symlink()) {
                    return Err(AppError::invalid_request());
                }
            }
            crate::runtime::api_key_registry::clear_api_key_registry(&home)
        })
    }).await.map_err(|_| AppError::operation_failed())?
}
