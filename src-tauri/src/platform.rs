use std::collections::BTreeSet;
use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppError;
use crate::models::local_file_action::{LocalFileBoundary, LocalFileReference};
use crate::models::scan_result::{NativeScanResult, NativeScannedFile, SupportedPlatform};

const MAX_TEXT_FILE_BYTES: u64 = 1024 * 1024;
const MAX_SCAN_DEPTH: usize = 32;
const MAX_SCANNED_FILE_COUNT: usize = 5_000;

pub struct PlatformCommandResolver {
    path_entries: Vec<PathBuf>,
    platform: SupportedPlatform,
    windows_extensions: Vec<OsString>,
}

impl PlatformCommandResolver {
    pub fn from_current_environment() -> Result<Self, AppError> {
        let platform = current_platform()?;
        let path_entries = env::var_os("PATH")
            .map(|value| env::split_paths(&value).collect())
            .ok_or_else(AppError::scan_failed)?;
        let windows_extensions = match platform {
            SupportedPlatform::Windows => windows_path_extensions(env::var_os("PATHEXT")),
            SupportedPlatform::Macos => Vec::new(),
        };

        Ok(Self {
            path_entries,
            platform,
            windows_extensions,
        })
    }

    pub fn platform(&self) -> SupportedPlatform {
        self.platform.clone()
    }

    pub fn find_executable(&self, command_names: &[String]) -> Result<Option<PathBuf>, AppError> {
        if command_names.is_empty() || command_names.iter().any(|name| !is_command_name_safe(name))
        {
            return Err(AppError::invalid_request());
        }

        for command_name in command_names {
            for candidate_name in self.candidate_names(command_name) {
                if let Some(path) = self
                    .path_entries
                    .iter()
                    .map(|directory| directory.join(&candidate_name))
                    .find(|candidate| is_executable_file(&self.platform, candidate))
                {
                    return Ok(Some(path));
                }
            }
        }

        Ok(None)
    }

    fn candidate_names(&self, command_name: &str) -> Vec<OsString> {
        match self.platform {
            SupportedPlatform::Macos => vec![OsString::from(command_name)],
            SupportedPlatform::Windows => self
                .windows_extensions
                .iter()
                .map(|extension| {
                    let mut candidate = OsString::from(command_name);
                    candidate.push(extension);
                    candidate
                })
                .collect(),
        }
    }

    #[cfg(test)]
    fn for_test(
        platform: SupportedPlatform,
        path_entries: Vec<PathBuf>,
        windows_extensions: Vec<OsString>,
    ) -> Self {
        Self {
            path_entries,
            platform,
            windows_extensions,
        }
    }
}

fn current_platform() -> Result<SupportedPlatform, AppError> {
    if cfg!(target_os = "macos") {
        Ok(SupportedPlatform::Macos)
    } else if cfg!(target_os = "windows") {
        Ok(SupportedPlatform::Windows)
    } else {
        Err(AppError::unsupported())
    }
}

fn windows_path_extensions(raw_extensions: Option<OsString>) -> Vec<OsString> {
    let extensions = raw_extensions
        .unwrap_or_else(|| OsString::from(".COM;.EXE;.BAT;.CMD"))
        .to_string_lossy()
        .split(';')
        .filter(|extension| !extension.is_empty())
        .map(OsString::from)
        .collect::<Vec<_>>();

    if extensions.is_empty() {
        vec![
            OsString::from(".COM"),
            OsString::from(".EXE"),
            OsString::from(".BAT"),
            OsString::from(".CMD"),
        ]
    } else {
        extensions
    }
}

fn is_command_name_safe(command_name: &str) -> bool {
    !command_name.is_empty() && !command_name.contains(['/', '\\']) && !command_name.contains("..")
}

fn is_safe_relative_path(path: &str) -> bool {
    !path.is_empty()
        && Path::new(path)
            .components()
            .all(|component| matches!(component, std::path::Component::Normal(_)))
}

fn is_allowed_user_scan_path(path: &str) -> bool {
    path == ".claude.json" || path == ".claude" || path.starts_with(".claude/")
}

fn is_executable_file(platform: &SupportedPlatform, path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }

    match platform {
        SupportedPlatform::Windows => true,
        SupportedPlatform::Macos => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;

                path.metadata()
                    .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
                    .unwrap_or(false)
            }
            #[cfg(not(unix))]
            {
                false
            }
        }
    }
}

pub fn scan_user_files(
    relative_paths: &[String],
    exact_file_paths: &[String],
) -> Result<NativeScanResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    scan_files_at_home(&user_home, relative_paths, exact_file_paths)
}

pub fn resolve_local_file(reference: &LocalFileReference) -> Result<PathBuf, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    resolve_local_file_at_home(&user_home, reference)
}

fn resolve_local_file_at_home(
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
        LocalFileBoundary::UserScan => {
            resolved_path.starts_with(canonical_home.join(".claude"))
                || resolved_path == canonical_home.join(".claude.json")
        }
        LocalFileBoundary::AgeneatLibrary => {
            resolved_path.starts_with(canonical_home.join(".ageneat/library"))
        }
    };

    if !allowed {
        return Err(AppError::path_out_of_bounds());
    }

    Ok(resolved_path)
}

fn scan_files_at_home(
    user_home: &Path,
    relative_paths: &[String],
    exact_file_paths: &[String],
) -> Result<NativeScanResult, AppError> {
    if (relative_paths.is_empty() && exact_file_paths.is_empty())
        || relative_paths
            .iter()
            .any(|path| !is_safe_relative_path(path) || !is_allowed_user_scan_path(path))
        || exact_file_paths
            .iter()
            .any(|path| !Path::new(path).is_absolute())
    {
        return Err(AppError::invalid_request());
    }

    let canonical_home = fs::canonicalize(&user_home).map_err(|_| AppError::scan_failed())?;
    let claude_root_available = match fs::metadata(user_home.join(".claude")) {
        Ok(metadata) => metadata.is_dir(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return Err(AppError::scan_failed()),
    };

    if !claude_root_available {
        return Ok(NativeScanResult {
            claude_root_available,
            files: Vec::new(),
            skipped_paths: Vec::new(),
        });
    }

    let mut files = Vec::new();
    let mut skipped_paths = Vec::new();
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
        )?;
    }

    for exact_file_path in exact_file_paths {
        collect_exact_file(Path::new(exact_file_path), &mut files);
    }

    files.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    skipped_paths.sort();
    skipped_paths.dedup();

    Ok(NativeScanResult {
        claude_root_available,
        files,
        skipped_paths,
    })
}

/// `CLAUDE.md` 的一级 `@` 引用只允许读取一个精确目标；所有无效目标静默跳过。
fn collect_exact_file(source_path: &Path, files: &mut Vec<NativeScannedFile>) {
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

fn collect_path(
    source_path: &Path,
    canonical_home: &Path,
    depth: usize,
    visited_directories: &mut BTreeSet<PathBuf>,
    files: &mut Vec<NativeScannedFile>,
    skipped_paths: &mut Vec<String>,
) -> Result<(), AppError> {
    if depth > MAX_SCAN_DEPTH || files.len() >= MAX_SCANNED_FILE_COUNT {
        skipped_paths.push(source_path.to_string_lossy().into_owned());
        return Ok(());
    }

    let resolved_path = fs::canonicalize(source_path).map_err(|_| AppError::scan_failed())?;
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

fn current_user_home() -> Result<PathBuf, AppError> {
    let variable = if cfg!(target_os = "windows") {
        "USERPROFILE"
    } else {
        "HOME"
    };
    env::var_os(variable)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or_else(AppError::scan_failed)
}

#[cfg(test)]
mod tests {
    use super::{
        is_command_name_safe, resolve_local_file_at_home, scan_files_at_home,
        PlatformCommandResolver, MAX_TEXT_FILE_BYTES,
    };
    use crate::models::local_file_action::{LocalFileBoundary, LocalFileReference};
    use crate::models::scan_result::SupportedPlatform;
    use std::ffi::OsString;
    use std::fs;

    #[test]
    fn finds_a_macos_executable_in_path() {
        let temporary_directory = std::env::temp_dir().join(format!(
            "ageneat-macos-command-resolver-{}",
            std::process::id()
        ));
        fs::create_dir_all(&temporary_directory).expect("应创建临时目录");
        let executable = temporary_directory.join("claude");
        fs::write(&executable, "#!/bin/sh\n").expect("应创建测试可执行文件");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&executable)
                .expect("应读取测试文件")
                .permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&executable, permissions).expect("应设置可执行权限");
        }

        let resolver = PlatformCommandResolver::for_test(
            SupportedPlatform::Macos,
            vec![temporary_directory.clone()],
            Vec::new(),
        );
        assert_eq!(
            resolver
                .find_executable(&["claude".to_owned()])
                .expect("应解析命令"),
            Some(executable)
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn finds_a_windows_command_using_pathext() {
        let temporary_directory = std::env::temp_dir().join(format!(
            "ageneat-windows-command-resolver-{}",
            std::process::id()
        ));
        fs::create_dir_all(&temporary_directory).expect("应创建临时目录");
        let executable = temporary_directory.join("claude.CMD");
        fs::write(&executable, "@echo off\r\n").expect("应创建测试命令文件");

        let resolver = PlatformCommandResolver::for_test(
            SupportedPlatform::Windows,
            vec![temporary_directory.clone()],
            vec![OsString::from(".EXE"), OsString::from(".CMD")],
        );
        assert_eq!(
            resolver
                .find_executable(&["claude".to_owned()])
                .expect("应解析命令"),
            Some(executable)
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn rejects_command_names_that_contain_paths() {
        assert!(!is_command_name_safe("../claude"));
        assert!(!is_command_name_safe("C:\\claude"));
        assert!(is_command_name_safe("claude"));
    }

    #[test]
    fn scans_text_files_and_reports_resolved_paths() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-user-scan-{}", std::process::id()));
        let skill_file = temporary_directory.join(".claude/skills/example/SKILL.md");
        fs::create_dir_all(skill_file.parent().expect("应创建 Skill 目录"))
            .expect("应创建 Skill 目录");
        fs::write(&skill_file, "---\ndescription: Example\n---\n# Skill\n")
            .expect("应写入 Skill 文件");

        let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
            .expect("应扫描用户目录");

        assert_eq!(result.files.len(), 1);
        assert_eq!(
            result.files[0].content.as_deref(),
            Some("---\ndescription: Example\n---\n# Skill\n")
        );
        assert!(result.claude_root_available);
        assert!(result.files[0].resolved_path.ends_with("SKILL.md"));
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn returns_an_empty_normal_result_when_the_claude_root_is_missing() {
        let temporary_directory = std::env::temp_dir().join(format!(
            "ageneat-missing-claude-root-{}",
            std::process::id()
        ));
        fs::create_dir_all(&temporary_directory).expect("应创建用户目录");

        let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
            .expect("缺少 Claude 根目录应返回正常空结果");

        assert!(!result.claude_root_available);
        assert!(result.files.is_empty());
        assert!(result.skipped_paths.is_empty());
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn rejects_scan_roots_outside_the_claude_configuration_boundary() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-user-scan-boundary-{}", std::process::id()));
        fs::create_dir_all(&temporary_directory).expect("应创建临时目录");

        let error = scan_files_at_home(&temporary_directory, &["Documents".to_owned()], &[])
            .expect_err("应拒绝 Claude 配置目录外的扫描请求");

        assert_eq!(error.code, "invalidRequest");
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn exact_file_scan_reads_only_eligible_files_and_silently_skips_invalid_targets() {
        let temporary_home =
            std::env::temp_dir().join(format!("ageneat-exact-file-home-{}", std::process::id()));
        let temporary_external = std::env::temp_dir().join(format!(
            "ageneat-exact-file-external-{}",
            std::process::id()
        ));
        let valid_file = temporary_external.join("instruction.md");
        let directory_target = temporary_external.join("directory-target");
        let oversized_file = temporary_external.join("oversized.md");
        let binary_file = temporary_external.join("binary.bin");
        let missing_file = temporary_external.join("missing.md");

        fs::create_dir_all(&temporary_home).expect("应创建用户目录");
        fs::create_dir_all(temporary_home.join(".claude")).expect("应创建 Claude 根目录");
        fs::create_dir_all(&directory_target).expect("应创建目录目标");
        fs::write(&valid_file, "# 外部指令\n").expect("应创建外部指令");
        fs::write(
            &oversized_file,
            vec![b'a'; (MAX_TEXT_FILE_BYTES + 1) as usize],
        )
        .expect("应创建超限文件");
        fs::write(&binary_file, [0xff, 0x00]).expect("应创建二进制文件");

        let result = scan_files_at_home(
            &temporary_home,
            &[],
            &[
                valid_file.to_string_lossy().into_owned(),
                directory_target.to_string_lossy().into_owned(),
                oversized_file.to_string_lossy().into_owned(),
                binary_file.to_string_lossy().into_owned(),
                missing_file.to_string_lossy().into_owned(),
            ],
        )
        .expect("精确文件扫描不应因无效目标失败");

        assert_eq!(result.files.len(), 1);
        assert!(result.claude_root_available);
        assert_eq!(result.files[0].source_path, valid_file.to_string_lossy());
        assert!(result.skipped_paths.is_empty());
        fs::remove_dir_all(temporary_home).expect("应清理用户目录");
        fs::remove_dir_all(temporary_external).expect("应清理外部目录");
    }

    #[test]
    fn permits_local_file_actions_only_within_declared_boundaries() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-local-file-actions-{}", std::process::id()));
        let claude_file = temporary_directory.join(".claude/CLAUDE.md");
        let library_file = temporary_directory.join(".ageneat/library/skill/example/SKILL.md");
        let outside_file = temporary_directory.join("private.txt");
        fs::create_dir_all(claude_file.parent().expect("应存在 Claude 父目录"))
            .expect("应创建 Claude 目录");
        fs::create_dir_all(library_file.parent().expect("应存在 Library 父目录"))
            .expect("应创建 Library 目录");
        fs::write(&claude_file, "# Claude").expect("应创建 Claude 文件");
        fs::write(&library_file, "# Skill").expect("应创建 Library 文件");
        fs::write(&outside_file, "private").expect("应创建边界外文件");

        let user_scan_reference = LocalFileReference {
            boundary: LocalFileBoundary::UserScan,
            path: claude_file.to_string_lossy().into_owned(),
        };
        let library_reference = LocalFileReference {
            boundary: LocalFileBoundary::AgeneatLibrary,
            path: library_file.to_string_lossy().into_owned(),
        };
        let outside_reference = LocalFileReference {
            boundary: LocalFileBoundary::UserScan,
            path: outside_file.to_string_lossy().into_owned(),
        };

        assert!(resolve_local_file_at_home(&temporary_directory, &user_scan_reference).is_ok());
        assert!(resolve_local_file_at_home(&temporary_directory, &library_reference).is_ok());
        assert_eq!(
            resolve_local_file_at_home(&temporary_directory, &outside_reference)
                .expect_err("应拒绝边界外文件")
                .code,
            "pathOutOfBounds"
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }
}
