use std::env;
pub(crate) mod terminal;
pub(crate) mod discovery;
pub(crate) mod cli_launch;
pub(crate) mod filesystem;
#[cfg(windows)]
pub(crate) mod private_permissions;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use crate::errors::AppError;
use crate::models::scan_result::SupportedPlatform;

// 仅统一路径表示，不解析链接；调用方仍执行边界和链接校验。 / Normalize spelling only; callers still validate boundaries and links.
pub(crate) fn path_spelling(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(text) = path.to_str() {
            if let Some(tail) = text.strip_prefix(r"\\?\UNC\") {
                return PathBuf::from(format!(r"\\{tail}"));
            }
            if let Some(tail) = text.strip_prefix(r"\\?\") {
                return PathBuf::from(tail);
            }
        }
    }
    path.to_path_buf()
}

pub(crate) fn relative_path(root: &Path, path: &Path) -> Option<String> {
    let root = path_spelling(root);
    let path = path_spelling(path);
    path.strip_prefix(root).ok()?.components().map(|part| match part {
        std::path::Component::Normal(value) => value.to_str().map(str::to_owned),
        _ => None,
    }).collect::<Option<Vec<_>>>().map(|parts| parts.join("/"))
}

#[cfg(all(test, windows))]
mod path_spelling_tests {
    use super::*;

    #[test]
    fn drive_and_unc_paths_preserve_boundaries_without_resolving_links() {
        for (root, path) in [
            (r"\\?\C:\Users\demo", r"C:\Users\demo\.claude\CLAUDE.md"),
            (r"C:\Users\demo", r"\\?\C:\Users\demo\.claude\CLAUDE.md"),
            (r"\\?\UNC\server\share\demo", r"\\server\share\demo\.claude\CLAUDE.md"),
        ] {
            assert_eq!(relative_path(Path::new(root), Path::new(path)).as_deref(), Some(".claude/CLAUDE.md"));
        }
        let root = Path::new(r"\\?\C:\Users\demo");
        for path in [r"C:\Users\demo-other\file", r"D:\Users\demo\file", r"C:\Users\demo\..\outside"] {
            assert!(relative_path(root, Path::new(path)).is_none());
        }
    }
}

pub(crate) struct PlatformCommandResolver {
    path_entries: Vec<PathBuf>,
    platform: SupportedPlatform,
    windows_extensions: Vec<OsString>,
}

impl PlatformCommandResolver {
    pub fn from_current_environment() -> Result<Self, AppError> {
        let platform = current_platform()?;
        let path_entries = env::var_os("PATH")
            .map(|value| env::split_paths(&value).collect())
            .unwrap_or_default();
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
            SupportedPlatform::Windows if Path::new(command_name).extension().is_some() => vec![OsString::from(command_name)],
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
    pub(crate) fn for_test(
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

pub(crate) fn current_platform() -> Result<SupportedPlatform, AppError> {
    if cfg!(target_os = "macos") {
        Ok(SupportedPlatform::Macos)
    } else if cfg!(target_os = "windows") {
        Ok(SupportedPlatform::Windows)
    } else {
        Err(AppError::unsupported())
    }
}

pub(crate) fn windows_path_extensions(raw_extensions: Option<OsString>) -> Vec<OsString> {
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

pub(crate) fn is_command_name_safe(command_name: &str) -> bool {
    !command_name.is_empty() && !command_name.contains(['/', '\\']) && !command_name.contains("..")
}

pub(crate) fn is_executable_file(platform: &SupportedPlatform, path: &Path) -> bool {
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

pub(crate) fn current_user_home() -> Result<PathBuf, AppError> {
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

pub(crate) fn create_directory_symlink(target: &Path, destination: &Path) -> std::io::Result<()> {
    filesystem::create_symlink(target, destination, true)
}


// 仅删除目录链接节点，不跟随目标。 / Remove only the directory link, never its target.
pub(crate) fn remove_directory_symlink(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    { std::fs::remove_file(path) }
    #[cfg(windows)]
    { std::fs::remove_dir(path) }
}

// 发布暂存目录时禁止替换现有目标，包括并发创建的空目录。 / Publish staging without replacing even a concurrently created empty directory.
pub(crate) fn publish_directory(source: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let source = std::ffi::CString::new(source.as_os_str().as_bytes()).map_err(|_| std::io::ErrorKind::InvalidInput)?;
        let target = std::ffi::CString::new(target.as_os_str().as_bytes()).map_err(|_| std::io::ErrorKind::InvalidInput)?;
        if unsafe { libc::renamex_np(source.as_ptr(), target.as_ptr(), libc::RENAME_EXCL) } == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
    }
    #[cfg(target_os = "windows")]
    { std::fs::rename(source, target) }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    { let _ = (source, target); Err(std::io::ErrorKind::Unsupported.into()) }
}

// 不跟随链接，兼容失效的文件和目录链接。 / Remove the link itself, including dangling file/directory links.
pub(crate) fn remove_symlink(path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        if std::fs::symlink_metadata(path)?.file_type().is_symlink_dir() {
            return remove_directory_symlink(path);
        }
    }
    std::fs::remove_file(path)
}

// 调用方仅传入自身创建的进程组或进程树。 / Callers pass only process groups or trees they created.
pub(crate) fn terminate_process_tree(pid: u32) {
    #[cfg(unix)]
    unsafe { libc::kill(-(pid as i32), libc::SIGKILL); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill.exe")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null()).status();
    }
}

pub(crate) fn configure_background_process(command: &mut std::process::Command) {
    #[cfg(unix)]
    { use std::os::unix::process::CommandExt; command.process_group(0); }
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
}

// 命令查找使用子进程自己的 PATH/PATHEXT；绝对路径交由系统直接启动。 / Resolve with the child's PATH/PATHEXT; preserve explicit paths.
pub(crate) fn resolve_process_command(command: &str, environment: &std::collections::HashMap<String, String>) -> std::io::Result<PathBuf> {
    if !cfg!(windows) || command.contains(['/', '\\']) { return Ok(PathBuf::from(command)); }
    let get = |key: &str| environment.iter().find(|(name, _)| name.eq_ignore_ascii_case(key))
        .map(|(_, value)| OsString::from(value)).or_else(|| env::var_os(key));
    let resolver = PlatformCommandResolver {
        path_entries: get("PATH").map(|value| env::split_paths(&value).collect()).unwrap_or_default(),
        platform: SupportedPlatform::Windows,
        windows_extensions: windows_path_extensions(get("PATHEXT")),
    };
    resolver.find_executable(&[command.to_owned()]).map_err(|_| std::io::ErrorKind::InvalidInput)?
        .ok_or_else(|| std::io::ErrorKind::NotFound.into())
}

// 资源名称跨平台可用，避免在实际写入时才触发设备名错误。 / Reject device names before writing portable resources.
pub(crate) fn is_portable_file_name(name: &str) -> bool {
    if name.is_empty() || name.ends_with(['.', ' ']) || name.chars().any(|c| c < ' ' || "<>:\"/\\|?*".contains(c)) { return false; }
    let stem = name.split('.').next().unwrap_or_default().to_ascii_uppercase();
    !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        && !["COM", "LPT"].iter().any(|prefix| stem.strip_prefix(prefix).is_some_and(|tail| matches!(tail, "1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9"|"¹"|"²"|"³")))
}

#[cfg(test)]
mod portability_tests {
    use super::*;

    #[test]
    fn rejects_windows_device_names_and_invalid_components() {
        for name in ["con", "NUL.md", "com1", "LPT9", "aux", "test.", "test ", "a:b", "a/b"] {
            assert!(!is_portable_file_name(name), "{name}");
        }
        for name in ["console", "com10", "my-skill", "笔记.md"] { assert!(is_portable_file_name(name)); }
    }

    #[test]
    fn resolves_explicit_windows_extensions_without_appending_again() {
        let root = env::temp_dir().join(format!("ageneat-command-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let executable = root.join("npx.cmd");
        std::fs::write(&executable, "@echo off").unwrap();
        let resolver = PlatformCommandResolver::for_test(SupportedPlatform::Windows, vec![root.clone()], vec![".cmd".into()]);
        assert_eq!(resolver.find_executable(&["npx".into()]).unwrap(), Some(executable.clone()));
        assert_eq!(resolver.find_executable(&["npx.cmd".into()]).unwrap(), Some(executable));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn removing_directory_links_preserves_targets_and_handles_dangling_links() {
        let root = env::temp_dir().join(format!("ageneat-links-{}", uuid::Uuid::new_v4()));
        let target = root.join("target");
        let link = root.join("link");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("keep"), "data").unwrap();
        create_directory_symlink(&target, &link).unwrap();
        remove_symlink(&link).unwrap();
        assert!(target.join("keep").is_file());
        create_directory_symlink(&root.join("missing"), &link).unwrap();
        remove_symlink(&link).unwrap();
        assert!(std::fs::symlink_metadata(link).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
