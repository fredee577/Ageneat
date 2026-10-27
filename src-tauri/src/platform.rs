use std::env;
pub(crate) mod terminal;
pub(crate) mod discovery;
pub(crate) mod cli_launch;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use crate::errors::AppError;
use crate::models::scan_result::SupportedPlatform;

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

/// 创建目录软链接的系统差异集中在平台层。 / Keep directory symlink platform differences in the platform layer.
pub(crate) fn create_directory_symlink(target: &Path, destination: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, destination)
    }
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_dir(target, destination)
    }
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
