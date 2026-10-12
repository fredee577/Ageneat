use super::{
    constants::{MAX_SCANNED_FILE_COUNT, MAX_SCAN_DEPTH, MAX_TEXT_FILE_BYTES},
    library::{guarded_library_path, read_resource},
};
use crate::errors::AppError;
use std::{fs, path::Path};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LibraryFileNode {
    name: String,
    kind: &'static str,
    children: Vec<LibraryFileNode>,
}

pub(crate) fn read_skill_tree(
    home: &Path,
    resource_id: &str,
    path: &str,
) -> Result<Vec<LibraryFileNode>, AppError> {
    let relative = path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    let mut budget = MAX_TEXT_FILE_BYTES * 2;
    // 独立验证资源身份与路径，不信任前端目录。 / Validate identity and path independently of the UI catalog.
    read_resource(
        home,
        resource_id,
        &serde_json::json!({"type":"skill", "path":relative}),
        &mut budget,
    )?;
    let root = guarded_library_path(home, relative)?;
    walk(&root, 0, &mut 0)
}

fn walk(path: &Path, depth: usize, count: &mut usize) -> Result<Vec<LibraryFileNode>, AppError> {
    if depth > MAX_SCAN_DEPTH {
        return Err(AppError::precondition_failed());
    }
    let mut nodes = Vec::new();
    for entry in fs::read_dir(path).map_err(|_| AppError::operation_failed())? {
        let entry = entry.map_err(|_| AppError::operation_failed())?;
        *count += 1;
        if *count > MAX_SCANNED_FILE_COUNT {
            return Err(AppError::precondition_failed());
        }
        let kind = entry
            .file_type()
            .map_err(|_| AppError::operation_failed())?;
        // 链接仅列出，不跟随目标或递归。 / List symlinks without following their targets.
        let children = if kind.is_dir() {
            walk(&entry.path(), depth + 1, count)?
        } else {
            Vec::new()
        };
        nodes.push(LibraryFileNode {
            name: entry.file_name().to_string_lossy().into_owned(),
            kind: if kind.is_symlink() {
                "symlink"
            } else if kind.is_dir() {
                "directory"
            } else {
                "file"
            },
            children,
        });
    }
    nodes.sort_by(|a, b| {
        (a.name != "SKILL.md", a.kind != "directory", &a.name).cmp(&(
            b.name != "SKILL.md",
            b.kind != "directory",
            &b.name,
        ))
    });
    Ok(nodes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_nested_files_without_following_links_and_rejects_escape() {
        let home = std::env::temp_dir().join(format!("ageneat-tree-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library/skills/demo");
        fs::create_dir_all(root.join("scripts")).unwrap();
        fs::write(root.join("SKILL.md"), "# Demo").unwrap();
        fs::write(root.join("scripts/run.py"), "pass").unwrap();
        fs::write(
            root.join("resource-meta.json"),
            r#"{"resourceId":"skill/demo","type":"skill","name":"Demo"}"#,
        )
        .unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&home, root.join("outside")).unwrap();
        let tree = read_skill_tree(&home, "skill/demo", "~/.ageneat/library/skills/demo").unwrap();
        assert_eq!(tree[0].name, "SKILL.md");
        assert_eq!(
            tree.iter().find(|n| n.name == "scripts").unwrap().children[0].name,
            "run.py"
        );
        #[cfg(unix)]
        assert!(tree
            .iter()
            .find(|n| n.name == "outside")
            .unwrap()
            .children
            .is_empty());
        assert!(read_skill_tree(
            &home,
            "skill/demo",
            "~/.ageneat/library/skills/../../outside"
        )
        .is_err());
        assert!(read_skill_tree(&home, "skill/other", "~/.ageneat/library/skills/demo").is_err());
        assert!(walk(&root, MAX_SCAN_DEPTH + 1, &mut 0).is_err());
        assert!(walk(&root, 0, &mut MAX_SCANNED_FILE_COUNT.clone()).is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
