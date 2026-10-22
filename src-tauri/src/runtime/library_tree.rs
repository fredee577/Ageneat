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

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LibraryTree {
    resource: crate::models::library::LibraryResource,
    nodes: Vec<LibraryFileNode>,
}

pub(crate) fn read_library_tree(
    home: &Path,
    resource_id: &str,
    path: &str,
) -> Result<LibraryTree, AppError> {
    let relative = path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    let kind = resource_id
        .split('/')
        .next()
        .filter(|kind| matches!(*kind, "skill" | "plugin"))
        .ok_or_else(AppError::invalid_request)?;
    let mut budget = MAX_TEXT_FILE_BYTES * 2;
    // 独立验证资源身份与路径，不信任前端目录。 / Validate identity and path independently of the UI catalog.
    let resource = read_resource(
        home,
        resource_id,
        &serde_json::json!({"type":kind, "path":relative}),
        &mut budget,
    )?;
    let root = guarded_library_path(home, relative)?;
    Ok(LibraryTree { resource, nodes: walk(&root, 0, &mut 0)? })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginSource {
    agent_id: String,
    identifier: String,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginFiles {
    path: String,
    nodes: Vec<LibraryFileNode>,
}

pub(crate) fn plugin_source(home: &Path, id: &str, path: &str) -> Result<PluginSource, AppError> {
    let relative = path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    let mut budget = 3 * MAX_TEXT_FILE_BYTES;
    read_resource(
        home,
        id,
        &serde_json::json!({"type":"plugin","path":relative}),
        &mut budget,
    )?;
    let meta: serde_json::Value = serde_json::from_str(&super::library::read_text(
        &guarded_library_path(home, &format!("{relative}/resource-meta.json"))?,
        &mut budget,
    )?)
    .map_err(|_| AppError::precondition_failed())?;
    let agent_id = id.split('/').nth(1).ok_or_else(AppError::invalid_request)?;
    super::path_guard::boundary(agent_id)?;
    let identifier = meta["spec"]["identifier"]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or_else(AppError::precondition_failed)?;
    Ok(PluginSource {
        agent_id: agent_id.into(),
        identifier: identifier.into(),
    })
}
pub(crate) fn native_plugin_tree(
    home: &Path,
    agent_id: &str,
    path: &str,
) -> Result<PluginFiles, AppError> {
    let relative = Path::new(path)
        .strip_prefix(home)
        .map_err(|_| AppError::path_out_of_bounds())?
        .to_str()
        .ok_or_else(AppError::path_out_of_bounds)?;
    let scope = super::path_guard::boundary(agent_id)?;
    if !scope
        .plugin_roots
        .iter()
        .any(|root| relative != root && super::path_guard::is_within(relative, root))
    {
        return Err(AppError::path_out_of_bounds());
    }
    let root = super::path_guard::guarded_read_only_source(home, agent_id, relative)?;
    // 解析后的实体也必须留在插件目录中，树内软链接不递归。 / Resolved roots stay within plugin directories; nested links are not followed.
    if !scope.plugin_roots.iter().any(|base| {
        std::fs::canonicalize(home.join(base))
            .is_ok_and(|base| root != base && root.starts_with(base))
    }) {
        return Err(AppError::path_out_of_bounds());
    }
    Ok(PluginFiles {
        path: root.to_string_lossy().into_owned(),
        nodes: walk(&root, 0, &mut 0)?,
    })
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
    fn native_tree_is_bounded_and_does_not_follow_nested_links() {
        let home =
            std::env::temp_dir().join(format!("native-plugin-tree-{}", uuid::Uuid::new_v4()));
        let root = home.join(".claude/plugins/cache/demo/v2");
        fs::create_dir_all(root.join("skills")).unwrap();
        fs::write(root.join("skills/SKILL.md"), "demo").unwrap();
        let tree = native_plugin_tree(&home, "claude", root.to_str().unwrap()).unwrap();
        assert_eq!(tree.nodes[0].name, "skills");
        assert!(native_plugin_tree(&home, "claude", home.to_str().unwrap()).is_err());
        assert!(native_plugin_tree(&home, "codex", root.to_str().unwrap()).is_err());
        assert!(
            native_plugin_tree(&home, "claude", root.join("missing").to_str().unwrap()).is_err()
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&home, root.join("outside")).unwrap();
            let tree = native_plugin_tree(&home, "claude", root.to_str().unwrap()).unwrap();
            assert!(tree
                .nodes
                .iter()
                .find(|node| node.name == "outside")
                .unwrap()
                .children
                .is_empty());
            assert!(
                native_plugin_tree(&home, "claude", root.join("outside").to_str().unwrap())
                    .is_err()
            );
        }
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn lists_plugin_library_files_and_preserves_metadata_when_tagging() {
        let home =
            std::env::temp_dir().join(format!("ageneat-plugin-tree-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library/plugins/claude/demo");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("resource-meta.json"), r#"{"resourceId":"plugin/claude/demo","type":"plugin","name":"Demo","spec":{"plugin":{"version":"1"},"definitionChecksum":"keep"}}"#).unwrap();
        fs::write(root.join("catalog.json"), "{}").unwrap();
        let path = "~/.ageneat/library/plugins/claude/demo";
        let nodes = read_library_tree(&home, "plugin/claude/demo", path).unwrap().nodes;
        assert!(nodes.iter().any(|node| node.name == "catalog.json"));
        assert!(read_library_tree(&home, "plugin/claude/other", path).is_err());
        assert!(read_library_tree(&home, "mcp/demo", path).is_err());
        let request = super::super::library_tags::SaveLibraryTagsRequest {
            resource_id: "plugin/claude/demo".into(),
            path: path.into(),
            expected_tags: vec![],
            tags: vec!["design".into()],
        };
        assert_eq!(
            super::super::library_tags::save(&home, &request).unwrap(),
            vec!["design"]
        );
        assert!(super::super::library_tags::save(&home, &request).is_err());
        let meta: serde_json::Value =
            serde_json::from_slice(&fs::read(root.join("resource-meta.json")).unwrap()).unwrap();
        assert_eq!(meta["spec"]["definitionChecksum"], "keep");
        assert_eq!(meta["spec"]["plugin"]["version"], "1");
        fs::remove_dir_all(home).unwrap();
    }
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
        let initial = read_library_tree(&home, "skill/demo", "~/.ageneat/library/skills/demo").unwrap();
        assert_eq!(initial.resource.description, "");
        fs::write(root.join("SKILL.md"), "---\nname: demo\ndescription: Edited externally\n---\n# Demo").unwrap();
        let refreshed = read_library_tree(&home, "skill/demo", "~/.ageneat/library/skills/demo").unwrap();
        assert_eq!(refreshed.resource.description, "Edited externally");
        let tree = refreshed.nodes;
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
        assert!(read_library_tree(
            &home,
            "skill/demo",
            "~/.ageneat/library/skills/../../outside"
        )
        .is_err());
        assert!(read_library_tree(&home, "skill/other", "~/.ageneat/library/skills/demo").is_err());
        assert!(walk(&root, MAX_SCAN_DEPTH + 1, &mut 0).is_err());
        assert!(walk(&root, 0, &mut MAX_SCANNED_FILE_COUNT.clone()).is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
