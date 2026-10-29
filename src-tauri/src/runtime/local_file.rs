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

pub(crate) fn is_dangling_symlink_node(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink())
        && fs::canonicalize(path).is_err()
}

pub(crate) fn resolve_local_file_at_home(
    user_home: &Path,
    reference: &LocalFileReference,
) -> Result<PathBuf, AppError> {
    // Library 展示路径使用 ~，仅在 Library 边界内展开。 / Expand display paths only within the Library boundary.
    let expanded = if matches!(reference.boundary, LocalFileBoundary::AgeneatLibrary) {
        reference.path.strip_prefix("~/.ageneat/library/").map(|relative| user_home.join(".ageneat/library").join(relative))
    } else { None };
    let requested_path = expanded.as_deref().unwrap_or_else(|| Path::new(&reference.path));
    if !requested_path.is_absolute() {
        return Err(AppError::invalid_request());
    }

    let canonical_home = fs::canonicalize(user_home).map_err(|_| AppError::scan_failed())?;
    let node_metadata = fs::symlink_metadata(requested_path).map_err(|_| AppError::not_found())?;
    let resolved_path = match fs::canonicalize(requested_path) {
        Ok(path) => path,
        // 悬空链接定位其节点本身，避免因目标缺失而无法在 Finder 中选中。 / Reveal a dangling link node itself so a missing target does not prevent Finder selection.
        Err(_) if node_metadata.file_type().is_symlink() => {
            canonical_dangling_link_node(requested_path)?
        }
        Err(_) => return Err(AppError::not_found()),
    };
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
            resolved_path.starts_with(canonical_home.join(&crate::runtime::path_guard::boundary("agentsSharedSkills")?.skill_root))
        }
        LocalFileBoundary::AgeneatLibrary => {
            resolved_path.starts_with(canonical_home.join(".ageneat/library"))
        }
        LocalFileBoundary::AgeneatBackup => {
            resolved_path.starts_with(canonical_home.join(".ageneat/backups"))
        }
        // 项目目录可位于用户目录外，但不能指向 Agent 或 Ageneat 的配置目录。 / Project folders may be outside home, but never Agent or Ageneat configuration directories.
        LocalFileBoundary::ProjectFolder => {
            (resolved_path.is_dir() || resolved_path.is_file())
                && resolved_path != canonical_home
                && resolved_path.parent().is_some()
                && !resolved_path.starts_with(canonical_home.join(".ageneat"))
                && !crate::runtime::path_guard::boundaries()
                    .values()
                    .any(|scope| resolved_path.starts_with(canonical_home.join(&scope.scan_root)))
        }
    };

    if !allowed {
        return Err(AppError::path_out_of_bounds());
    }

    Ok(resolved_path)
}

fn canonical_dangling_link_node(requested_path: &Path) -> Result<PathBuf, AppError> {
    let parent = requested_path
        .parent()
        .ok_or_else(AppError::invalid_request)?;
    let file_name = requested_path
        .file_name()
        .ok_or_else(AppError::invalid_request)?;
    let canonical_parent = fs::canonicalize(parent).map_err(|_| AppError::not_found())?;
    Ok(canonical_parent.join(file_name))
}

#[cfg(test)]
mod library_display_path_tests {
    use super::*;

    #[test]
    fn expands_library_display_path_without_allowing_escape() {
        let home = std::env::temp_dir().join(format!("ageneat-reveal-{}", uuid::Uuid::new_v4()));
        let skill = home.join(".ageneat/library/skills/demo");
        fs::create_dir_all(&skill).unwrap();
        let reference = |path: &str| LocalFileReference { boundary: LocalFileBoundary::AgeneatLibrary, path: path.into() };
        assert_eq!(resolve_local_file_at_home(&home, &reference("~/.ageneat/library/skills/demo")).unwrap(), fs::canonicalize(&skill).unwrap());
        assert!(resolve_local_file_at_home(&home, &reference("~/.ageneat/library/../..")).is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
