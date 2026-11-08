use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NodeKind {
    File,
    Directory,
    Symlink,
    Other,
}

// 只读取节点事实，不授权访问、不计算内容哈希；错误保留给调用方处理。 / Read facts only; callers retain authorization, hashing and error policy.
pub(crate) struct NodeInspection {
    pub kind: NodeKind,
    path: PathBuf,
}

pub(crate) fn inspect_node(path: &Path) -> io::Result<NodeInspection> {
    let file_type = fs::symlink_metadata(path)?.file_type();
    let kind = if file_type.is_symlink() {
        NodeKind::Symlink
    } else if file_type.is_dir() {
        NodeKind::Directory
    } else if file_type.is_file() {
        NodeKind::File
    } else {
        NodeKind::Other
    };
    Ok(NodeInspection {
        kind,
        path: path.to_path_buf(),
    })
}

impl NodeInspection {
    pub fn is_symlink(&self) -> bool {
        self.kind == NodeKind::Symlink
    }
    // 不解析最终目标，使失效链接仍可读取原始文本。 / Raw targets remain readable even when final resolution fails.
    pub fn raw_target(&self) -> io::Result<PathBuf> {
        fs::read_link(&self.path)
    }
    // 只解析直接目标的父目录，保留目标末级链接。 / Resolve target ancestors, never follow the target leaf.
    pub fn direct_target(&self) -> io::Result<PathBuf> {
        let raw = self.raw_target()?;
        let target = if raw.is_absolute() { raw } else {
            resolve_target(self.path.parent().ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?)?.join(raw)
        };
        match (target.parent(), target.file_name()) {
            (Some(parent), Some(name)) => Ok(resolve_target(parent)?.join(name)),
            _ => resolve_target(&target),
        }
    }
    pub fn resolved_target(&self) -> io::Result<PathBuf> {
        resolve_target(&self.path)
    }
}

pub(crate) fn resolve_target(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("link-inspection-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&path).unwrap();
            Self(fs::canonicalize(path).unwrap())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn distinguishes_nodes_and_preserves_io_errors() {
        let f = Fixture::new();
        fs::write(f.0.join("file"), "text").unwrap();
        assert_eq!(inspect_node(&f.0).unwrap().kind, NodeKind::Directory);
        assert_eq!(
            inspect_node(&f.0.join("file")).unwrap().kind,
            NodeKind::File
        );
        assert_eq!(
            inspect_node(&f.0.join("missing")).err().unwrap().kind(),
            io::ErrorKind::NotFound
        );
        let invalid = f.0.join("file/child");
        assert_eq!(
            inspect_node(&invalid).err().unwrap().raw_os_error(),
            fs::symlink_metadata(&invalid).err().unwrap().raw_os_error()
        );
    }
    #[cfg(unix)]
    #[test]
    fn retains_raw_targets_and_leaf_identity_through_linked_parents() {
        use std::os::unix::fs::symlink;
        let f = Fixture::new();
        let library = f.0.join("library");
        fs::create_dir_all(library.join("demo")).unwrap();
        symlink(&library, f.0.join("parent")).unwrap();
        symlink("library/demo", f.0.join("shared")).unwrap();
        symlink("shared", f.0.join("agent")).unwrap();
        symlink(library.join("demo"), f.0.join("absolute")).unwrap();
        for (name, raw) in [
            ("shared", PathBuf::from("library/demo")),
            ("agent", PathBuf::from("shared")),
            ("absolute", library.join("demo")),
        ] {
            let node = inspect_node(&f.0.join(name)).unwrap();
            assert!(node.is_symlink());
            assert_eq!(node.raw_target().unwrap(), raw);
            assert_eq!(node.direct_target().unwrap(), if name == "agent" { f.0.join("shared") } else { library.join("demo") });
            assert_eq!(node.resolved_target().unwrap(), library.join("demo"));
        }
        let child = inspect_node(&f.0.join("parent/demo")).unwrap();
        assert_eq!(child.kind, NodeKind::Directory);
        assert_eq!(child.resolved_target().unwrap(), library.join("demo"));
    }
    #[cfg(unix)]
    #[test]
    fn broken_and_cyclic_links_keep_node_information() {
        use std::os::unix::fs::symlink;
        let f = Fixture::new();
        for (name, target) in [("broken", "missing"), ("loop", "loop")] {
            let path = f.0.join(name);
            symlink(target, &path).unwrap();
            let node = inspect_node(&path).unwrap();
            assert!(node.is_symlink());
            assert_eq!(node.raw_target().unwrap(), PathBuf::from(target));
            assert_eq!(
                node.resolved_target().unwrap_err().raw_os_error(),
                fs::canonicalize(&path).unwrap_err().raw_os_error()
            );
            assert!(fs::symlink_metadata(&path)
                .unwrap()
                .file_type()
                .is_symlink());
        }
    }
}
