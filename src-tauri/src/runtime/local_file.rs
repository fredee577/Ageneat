use std::fs;
use std::path::{Path, PathBuf};

use crate::errors::AppError;
use crate::models::local_file_action::{LocalFileBoundary, LocalFileReference};

use crate::platform::{current_platform, current_user_home};

pub(crate) fn resolve_local_file(reference: &LocalFileReference) -> Result<PathBuf, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    resolve_local_file_at_home(&user_home, reference)
}

pub(crate) fn resolve_local_file_at_home(
    user_home: &Path,
    reference: &LocalFileReference,
) -> Result<PathBuf, AppError> {
    let requested_path = Path::new(&reference.path);
    if !requested_path.is_absolute() {
        return Err(AppError::invalid_request());
    }

    let canonical_home = fs::canonicalize(user_home).map_err(|_| AppError::scan_failed())?;
    let resolved_path = fs::canonicalize(requested_path).map_err(|_| AppError::not_found())?;
    let allowed = match reference.boundary {
        LocalFileBoundary::UserScan => resolved_path
            .strip_prefix(&canonical_home)
            .ok()
            .is_some_and(|path| {
                crate::runtime::path_guard::is_allowed_user_scan_path(
                    &path.to_string_lossy().replace('\\', "/"),
                )
            }),
        // 共享 Skill 来源与 Agent 配置分开授权，避免扩大用户配置边界。 / Authorize the shared source separately to avoid widening the native configuration boundary.
        LocalFileBoundary::SharedSkillSource => {
            resolved_path.starts_with(canonical_home.join(".agents/skills"))
        }
        LocalFileBoundary::AgeneatLibrary => {
            resolved_path.starts_with(canonical_home.join(".ageneat/library"))
        }
        LocalFileBoundary::AgeneatBackup => {
            resolved_path.starts_with(canonical_home.join(".ageneat/backups"))
        }
    };

    if !allowed {
        return Err(AppError::path_out_of_bounds());
    }

    Ok(resolved_path)
}
