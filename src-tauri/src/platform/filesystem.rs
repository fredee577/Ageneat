use std::{fs::{self, File, Metadata, OpenOptions}, io, path::Path};

// 平台层只执行系统操作；边界、事务和业务错误仍由调用方负责。 / Platform operations leave boundaries, transactions and business errors to callers.
pub(crate) fn create_staged_file(path: &Path, mode: Option<u32>) -> io::Result<File> {
    #[cfg(windows)]
    if mode.is_some() { return super::private_permissions::create_file(path); }
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    if let Some(mode) = mode {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(mode);
    }
    options.open(path)
}

pub(crate) fn set_private_permissions(path: &Path, directory: bool) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(if directory { 0o700 } else { 0o600 }))
    }
    #[cfg(windows)]
    { super::private_permissions::restrict(path, directory) }
}

pub(crate) fn sync_parent(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    { File::open(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?.sync_all() }
    #[cfg(windows)]
    { let _ = path; Ok(()) }
}

pub(crate) fn preserve_copy_permissions(metadata: &Metadata, destination: &Path) -> io::Result<()> {
    #[cfg(unix)]
    { fs::set_permissions(destination, metadata.permissions()) }
    #[cfg(windows)]
    { let _ = (metadata, destination); Ok(()) }
}

pub(crate) fn symlink_is_directory(source: &Path) -> io::Result<bool> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        Ok(fs::symlink_metadata(source)?.file_type().is_symlink_dir())
    }
    #[cfg(unix)]
    { let _ = source; Ok(false) }
}

pub(crate) fn create_symlink(target: &Path, destination: &Path, directory: bool) -> io::Result<()> {
    #[cfg(unix)]
    { let _ = directory; std::os::unix::fs::symlink(target, destination) }
    #[cfg(windows)]
    {
        if directory { std::os::windows::fs::symlink_dir(target, destination) }
        else { std::os::windows::fs::symlink_file(target, destination) }
    }
}

#[cfg(test)]
mod tests;
