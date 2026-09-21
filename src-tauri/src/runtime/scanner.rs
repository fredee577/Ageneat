use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use crate::errors::AppError;
use crate::models::scan_result::{
    NativeDanglingLink, NativeScanResult, NativeScannedFile, NativeSharedSkillScanResult,
};

use crate::platform::{current_platform, current_user_home};
use crate::runtime::constants::{MAX_SCANNED_FILE_COUNT, MAX_SCAN_DEPTH, MAX_TEXT_FILE_BYTES};
use crate::runtime::path_guard::is_safe_relative_path;

pub(crate) fn scan_user_files(
    agent_id: &str,
    relative_paths: &[String],
    exact_file_paths: &[String],
) -> Result<NativeScanResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    scan_files_at_home(&user_home, agent_id, relative_paths, exact_file_paths)
}

/// 共享 Skill 仅有独立扫描能力，不进入 Agent 原生配置的写入边界。 / Shared Skills are scan-only and stay outside Agent configuration write boundaries.
pub(crate) fn scan_shared_skills() -> Result<NativeSharedSkillScanResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    scan_shared_skills_at_home(&user_home)
}

pub(crate) fn scan_files_at_home(
    user_home: &Path,
    agent_id: &str,
    relative_paths: &[String],
    exact_file_paths: &[String],
) -> Result<NativeScanResult, AppError> {
    if (relative_paths.is_empty() && exact_file_paths.is_empty())
        || relative_paths.iter().any(|path| {
            !is_safe_relative_path(path)
                || !crate::runtime::path_guard::is_allowed_backup_path(agent_id, path)
        })
        || exact_file_paths
            .iter()
            .any(|path| !Path::new(path).is_absolute())
    {
        return Err(AppError::invalid_request());
    }

    let canonical_home = fs::canonicalize(&user_home).map_err(|_| AppError::scan_failed())?;
    let root_available = match fs::metadata(
        user_home.join(&crate::runtime::path_guard::boundary(agent_id)?.scan_root),
    ) {
        Ok(metadata) => metadata.is_dir(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return Err(AppError::scan_failed()),
    };

    if !root_available {
        return Ok(NativeScanResult {
            dangling_links: Vec::new(),
            root_available,
            files: Vec::new(),
            skipped_paths: Vec::new(),
            symlink_paths: Vec::new(),
        });
    }

    let mut files = Vec::new();
    let mut skipped_paths = Vec::new();
    let mut symlink_paths = Vec::new();
    let mut dangling_links = Vec::new();
    let mut visited_directories = BTreeSet::new();

    for relative_path in relative_paths {
        let source_path = user_home.join(relative_path);
        if !source_path.exists() {
            continue;
        }

        collect_path(
            &source_path,
            &canonical_home,
            0,
            &mut visited_directories,
            &mut files,
            &mut skipped_paths,
            &mut symlink_paths,
            &mut dangling_links,
        )?;
    }

    for exact_file_path in exact_file_paths {
        collect_exact_file(Path::new(exact_file_path), &mut files);
    }

    files.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    skipped_paths.sort();
    skipped_paths.dedup();
    symlink_paths.sort();
    symlink_paths.dedup();
    dangling_links.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    dangling_links.dedup_by(|left, right| left.source_path == right.source_path);

    Ok(NativeScanResult {
        dangling_links,
        root_available,
        files,
        skipped_paths,
        symlink_paths,
    })
}

pub(crate) fn scan_shared_skills_at_home(
    user_home: &Path,
) -> Result<NativeSharedSkillScanResult, AppError> {
    let canonical_home = fs::canonicalize(user_home).map_err(|error| {
        AppError::scan_failed().with_diagnostic(|| {
            format!(
                "无法定位用户目录: path={}, osError={error}",
                user_home.display()
            )
        })
    })?;
    let agents_root = user_home.join(".agents");
    let agents_root_available = match fs::metadata(&agents_root) {
        Ok(metadata) => metadata.is_dir(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => {
            return Err(AppError::scan_failed().with_diagnostic(|| {
                format!(
                    "无法读取共享资源根目录: path={}, osError={error}",
                    agents_root.display()
                )
            }))
        }
    };

    if !agents_root_available {
        return Ok(NativeSharedSkillScanResult {
            agents_root_available,
            dangling_links: Vec::new(),
            files: Vec::new(),
            skipped_paths: Vec::new(),
            symlink_paths: Vec::new(),
        });
    }

    let skills_root = agents_root.join("skills");
    match fs::symlink_metadata(&skills_root) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(NativeSharedSkillScanResult {
                agents_root_available,
                dangling_links: Vec::new(),
                files: Vec::new(),
                skipped_paths: Vec::new(),
                symlink_paths: Vec::new(),
            })
        }
        Err(error) => {
            return Err(AppError::scan_failed().with_diagnostic(|| {
                format!(
                    "无法读取共享 Skill 目录: path={}, osError={error}",
                    skills_root.display()
                )
            }))
        }
    }

    let mut files = Vec::new();
    let mut skipped_paths = Vec::new();
    let mut symlink_paths = Vec::new();
    let mut dangling_links = Vec::new();
    let mut visited_directories = BTreeSet::new();
    collect_path(
        &skills_root,
        &canonical_home,
        0,
        &mut visited_directories,
        &mut files,
        &mut skipped_paths,
        &mut symlink_paths,
        &mut dangling_links,
    )?;
    files.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    skipped_paths.sort();
    skipped_paths.dedup();
    symlink_paths.sort();
    symlink_paths.dedup();
    dangling_links.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    dangling_links.dedup_by(|left, right| left.source_path == right.source_path);

    Ok(NativeSharedSkillScanResult {
        agents_root_available,
        dangling_links,
        files,
        skipped_paths,
        symlink_paths,
    })
}

/// `CLAUDE.md` 的一级 `@` 引用只允许读取一个精确目标；所有无效目标静默跳过。
pub(crate) fn collect_exact_file(source_path: &Path, files: &mut Vec<NativeScannedFile>) {
    if files.len() >= MAX_SCANNED_FILE_COUNT {
        return;
    }

    let Ok(resolved_path) = fs::canonicalize(source_path) else {
        return;
    };
    let Ok(metadata) = fs::metadata(&resolved_path) else {
        return;
    };
    if !metadata.is_file() || metadata.len() > MAX_TEXT_FILE_BYTES {
        return;
    }
    let Ok(content) = fs::read_to_string(&resolved_path) else {
        return;
    };

    files.push(NativeScannedFile {
        content: Some(content),
        resolved_path: resolved_path.to_string_lossy().into_owned(),
        size_bytes: metadata.len(),
        source_path: source_path.to_string_lossy().into_owned(),
    });
}

pub(crate) fn collect_path(
    source_path: &Path,
    canonical_home: &Path,
    depth: usize,
    visited_directories: &mut BTreeSet<PathBuf>,
    files: &mut Vec<NativeScannedFile>,
    skipped_paths: &mut Vec<String>,
    symlink_paths: &mut Vec<String>,
    dangling_links: &mut Vec<NativeDanglingLink>,
) -> Result<(), AppError> {
    if depth > MAX_SCAN_DEPTH || files.len() >= MAX_SCANNED_FILE_COUNT {
        skipped_paths.push(source_path.to_string_lossy().into_owned());
        return Ok(());
    }

    // 原始节点类型不能由解析后的目标推断，软链接身份需单独保留给 Adapter。 / Preserve the original link identity instead of inferring it from the resolved target.
    let is_symlink = fs::symlink_metadata(source_path)
        .map_err(|_| AppError::scan_failed())?
        .file_type()
        .is_symlink();
    if is_symlink {
        symlink_paths.push(source_path.to_string_lossy().into_owned());
    }

    let resolved_path = match fs::canonicalize(source_path) {
        Ok(path) => path,
        Err(error) if is_symlink && error.kind() == std::io::ErrorKind::NotFound => {
            let target_path = fs::read_link(source_path).map_err(|_| AppError::scan_failed())?;
            dangling_links.push(NativeDanglingLink {
                source_path: source_path.to_string_lossy().into_owned(),
                target_path: target_path.to_string_lossy().into_owned(),
            });
            return Ok(());
        }
        Err(_) => return Err(AppError::scan_failed()),
    };
    if !resolved_path.starts_with(canonical_home) {
        skipped_paths.push(source_path.to_string_lossy().into_owned());
        return Ok(());
    }

    let metadata = fs::metadata(&resolved_path).map_err(|_| AppError::scan_failed())?;
    if metadata.is_dir() {
        if !visited_directories.insert(resolved_path) {
            return Ok(());
        }

        for entry in fs::read_dir(source_path).map_err(|_| AppError::scan_failed())? {
            let entry = entry.map_err(|_| AppError::scan_failed())?;
            collect_path(
                &entry.path(),
                canonical_home,
                depth + 1,
                visited_directories,
                files,
                skipped_paths,
                symlink_paths,
                dangling_links,
            )?;
        }
        return Ok(());
    }

    if metadata.is_file() {
        let content = if metadata.len() <= MAX_TEXT_FILE_BYTES {
            fs::read_to_string(&resolved_path).ok()
        } else {
            None
        };

        files.push(NativeScannedFile {
            content,
            resolved_path: resolved_path.to_string_lossy().into_owned(),
            size_bytes: metadata.len(),
            source_path: source_path.to_string_lossy().into_owned(),
        });
    }

    Ok(())
}
