use super::*;
use std::path::PathBuf;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("ageneat-platform-fs-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}

#[test]
fn staged_files_never_overwrite_existing_files_and_propagate_failures() {
    let fixture = Fixture::new();
    let path = fixture.0.join("private");
    drop(create_staged_file(&path, Some(0o600)).unwrap());
    fs::write(&path, b"keep").unwrap();
    for mode in [None, Some(0o600)] {
        assert!(create_staged_file(&path, mode).is_err());
        assert!(create_staged_file(&fixture.0.join("missing/file"), mode).is_err());
    }
    assert_eq!(fs::read(path).unwrap(), b"keep");
    assert!(set_private_permissions(&fixture.0.join("missing"), false).is_err());
}

#[test]
fn copy_and_remove_file_and_directory_links_preserve_targets_even_when_dangling() {
    let fixture = Fixture::new();
    for directory in [false, true] {
        let target = fixture.0.join(if directory { "directory" } else { "file" });
        if directory {
            fs::create_dir(&target).unwrap();
            fs::write(target.join("keep"), b"keep").unwrap();
        } else { fs::write(&target, b"keep").unwrap(); }
        for dangling in [false, true] {
            let destination = fixture.0.join("link");
            let copied = fixture.0.join("copied");
            let link_target = if dangling { fixture.0.join("missing") } else { target.clone() };
            create_symlink(&link_target, &destination, directory).unwrap();
            crate::runtime::filesystem::copy_symlink(&destination, &copied).unwrap();
            assert_eq!(fs::read_link(&destination).unwrap(), fs::read_link(&copied).unwrap());
            #[cfg(windows)]
            assert_eq!(symlink_is_directory(&copied).unwrap(), directory);
            assert!(create_symlink(&link_target, &copied, directory).is_err());
            crate::platform::remove_symlink(&destination).unwrap();
            crate::platform::remove_symlink(&copied).unwrap();
            assert_eq!(fs::read(if directory { target.join("keep") } else { target.clone() }).unwrap(), b"keep");
        }
    }
}

#[test]
fn restore_directory_links_use_the_same_platform_contract() {
    let fixture = Fixture::new();
    let target = fixture.0.join("target");
    fs::create_dir(&target).unwrap();
    fs::write(target.join("keep"), b"keep").unwrap();
    let link = fixture.0.join("nested/link");
    crate::runtime::backup::create_restore_symlink(&target, &link).unwrap();
    assert_eq!(fs::read(link.join("keep")).unwrap(), b"keep");
    crate::platform::remove_directory_symlink(&link).unwrap();
    assert_eq!(fs::read(target.join("keep")).unwrap(), b"keep");
}

#[cfg(unix)]
#[test]
fn unix_modes_and_directory_sync_are_preserved() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new();
    set_private_permissions(&fixture.0, true).unwrap();
    assert_eq!(fs::metadata(&fixture.0).unwrap().permissions().mode() & 0o777, 0o700);
    let source = fixture.0.join("source");
    drop(create_staged_file(&source, Some(0o600)).unwrap());
    assert_eq!(fs::metadata(&source).unwrap().permissions().mode() & 0o777, 0o600);
    fs::set_permissions(&source, fs::Permissions::from_mode(0o750)).unwrap();
    let destination = fixture.0.join("copy");
    fs::write(&destination, b"copy").unwrap();
    preserve_copy_permissions(&fs::metadata(source).unwrap(), &destination).unwrap();
    assert_eq!(fs::metadata(&destination).unwrap().permissions().mode() & 0o777, 0o750);
    sync_parent(&destination).unwrap();
    assert!(sync_parent(&fixture.0.join("missing/file")).is_err());
}
