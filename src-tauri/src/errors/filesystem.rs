use std::io;
use std::path::Path;

#[derive(Clone, Copy, Debug)]
pub enum FilesystemOperation {
    Read,
    Write,
    Copy,
    Move,
    Remove,
}

impl FilesystemOperation {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Write => "write",
            Self::Copy => "copy",
            Self::Move => "move",
            Self::Remove => "remove",
        }
    }
}

pub fn classify(error: &io::Error) -> &'static str {
    #[cfg(windows)]
    if error.raw_os_error() == Some(1314) { return "symlinkPermissionRequired"; }
    match error.kind() {
        io::ErrorKind::PermissionDenied => "filePermissionDenied",
        io::ErrorKind::ReadOnlyFilesystem => "filesystemReadOnly",
        _ => "filesystemIoFailed",
    }
}

pub fn diagnostic(operation: FilesystemOperation, path: &Path, source: &io::Error) -> String {
    format!(
        "文件系统操作失败: operation={}, path={}, osError={source}",
        operation.as_str(),
        path.display(),
    )
}

#[cfg(test)]
mod tests {
    use std::io::{self, ErrorKind};

    use super::classify;

    #[test]
    fn maps_permission_denied() {
        assert_eq!(
            classify(&io::Error::from(ErrorKind::PermissionDenied)),
            "filePermissionDenied"
        );
    }

    #[test]
    fn maps_read_only_filesystem() {
        assert_eq!(
            classify(&io::Error::from(ErrorKind::ReadOnlyFilesystem)),
            "filesystemReadOnly"
        );
    }

    #[test]
    fn maps_other_io_errors() {
        assert_eq!(
            classify(&io::Error::from(ErrorKind::BrokenPipe)),
            "filesystemIoFailed"
        );
    }
}
