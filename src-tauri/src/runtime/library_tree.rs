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
    directory_missing: bool,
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
    // 仅明确不存在才标记；权限错误和未知路径不视为卸载。 / Only NotFound confirms absence, never permissions or unknown paths.
    let directory_missing = meta["source"]["observedPath"].as_str().filter(|p| {
        !Path::new(p).is_absolute() && !Path::new(p).components().any(|c| matches!(c, std::path::Component::ParentDir))
        && super::path_guard::boundary(agent_id).is_ok_and(|scope| scope.plugin_roots.iter().any(|root| super::path_guard::is_within(p, root)))
    }).is_some_and(|p| {
        let path = home.join(p);
        if !std::fs::metadata(&path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) { return false; }
        // 旧版本路径失效但同包其他版本仍在时，不判断为已卸载。 / Other cached versions prevent a false uninstall prompt.
        path.parent().is_some_and(|parent| match std::fs::read_dir(parent) {
            Ok(mut entries) => entries.next().is_none(),
            Err(e) => e.kind() == std::io::ErrorKind::NotFound,
        })
    });
    Ok(PluginSource {
        directory_missing,
        agent_id: agent_id.into(),
        identifier: identifier.into(),
    })
}
pub(crate) fn native_plugin_tree(
    home: &Path,
    agent_id: &str,
    path: &str,
) -> Result<PluginFiles, AppError> {
    // 先统一 Windows 路径表示，边界校验仍独立执行。 / Normalize Windows spelling before independent boundary checks.
    #[cfg(windows)]
    let relative_path = crate::platform::relative_path(home, Path::new(path))
        // 系统规范化可能展开用户目录别名；仅规范化基目录，不跟随待校验路径。 / Expand home aliases only, never resolve the unvalidated input path.
        .or_else(|| fs::canonicalize(home).ok().and_then(|canonical_home| {
            crate::platform::relative_path(&canonical_home, Path::new(path))
        }))
        .ok_or_else(AppError::path_out_of_bounds)?;
    #[cfg(windows)]
    let relative = relative_path.as_str();
    #[cfg(not(windows))]
    let relative = Path::new(path).strip_prefix(home)
        .map_err(|_| AppError::path_out_of_bounds())?.to_str()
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
    // 根目录允许外部目标，树内链接仍只列出而不递归。 / External roots are readable; nested links remain non-recursive.
    Ok(PluginFiles {
        path: root.to_string_lossy().into_owned(),
        nodes: if root.is_file() { vec![LibraryFileNode { name: root.file_name().ok_or_else(AppError::invalid_request)?.to_string_lossy().into_owned(), kind: "file".into(), children: vec![] }] } else { walk(&root, 0, &mut 0)? },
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
    fn plugin_absence_does_not_confuse_version_updates_with_uninstall() {
        let home = std::env::temp_dir().join(format!("plugin-absence-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library/plugins/codex/demo");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("resource-meta.json"), r#"{"resourceId":"plugin/codex/demo","type":"plugin","name":"demo","source":{"observedPath":".codex/plugins/cache/market/demo/old"},"spec":{"identifier":"demo@market","plugin":{}}}"#).unwrap();
        let path = "~/.ageneat/library/plugins/codex/demo";
        assert!(plugin_source(&home, "plugin/codex/demo", path).unwrap().directory_missing);
        fs::create_dir_all(home.join(".codex/plugins/cache/market/demo/new")).unwrap();
        assert!(!plugin_source(&home, "plugin/codex/demo", path).unwrap().directory_missing);
        fs::create_dir_all(home.join(".codex/plugins/cache/market/demo/old")).unwrap();
        assert!(!plugin_source(&home, "plugin/codex/demo", path).unwrap().directory_missing);
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn native_tree_is_bounded_and_does_not_follow_nested_links() {
        let home =
            std::env::temp_dir().join(format!("native-plugin-tree-{}", uuid::Uuid::new_v4()));
        let root = home.join(".claude/plugins/cache/demo/v2");
        fs::create_dir_all(root.join("skills")).unwrap();
        fs::write(root.join("skills/SKILL.md"), "demo").unwrap();
        let tree = native_plugin_tree(&home, "claude", root.to_str().unwrap()).unwrap();
        assert_eq!(tree.nodes[0].name, "skills");
        #[cfg(windows)]
        {
            let canonical = fs::canonicalize(&root).unwrap();
            let result = native_plugin_tree(&home, "claude", canonical.to_str().unwrap());
            assert!(result.is_ok(), "canonical plugin path rejected: {:?}", result.err());
            let alias = home.with_extension("alias");
            std::os::windows::fs::symlink_dir(&home, &alias).unwrap();
            assert!(native_plugin_tree(&alias, "claude", canonical.to_str().unwrap()).is_ok());
            fs::remove_dir(&alias).unwrap();
            assert!(native_plugin_tree(&home, "claude", &root.to_string_lossy().replace('\\', "/")).is_ok());
            assert!(native_plugin_tree(&home, "claude", home.join(".claude/plugins/cache/../outside").to_str().unwrap()).is_err());
            assert!(native_plugin_tree(&home, "claude", home.join(".claude/plugins/cache-other/demo").to_str().unwrap()).is_err());
        }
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
                    .is_ok()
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

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PluginInventoryRequest {
    pub agent_id: String,
    pub project_path: Option<String>,
    pub path: String,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginInventory {
    path: String,
    nodes: Vec<LibraryFileNode>,
    manifests: std::collections::BTreeMap<String, String>,
    incomplete: bool,
}

// 仅展开时读取目录与清单，不读取脚本正文或依赖树。 / Read manifests and names lazily, never script bodies or dependency trees.
pub(crate) fn plugin_inventory(home: &Path, request: &PluginInventoryRequest) -> Result<PluginInventory, AppError> {
    let rules = super::path_guard::boundary(&request.agent_id)?;
    if rules.plugin_state_strategy.as_deref() != Some("resourceFilters") { return Err(AppError::unsupported()); }
    let target = Path::new(&request.path);
    if target.components().any(|part| matches!(part, std::path::Component::ParentDir)) { return Err(AppError::path_out_of_bounds()); }
    let user_relative = crate::platform::relative_path(home, target).or_else(|| fs::canonicalize(home).ok().and_then(|home| crate::platform::relative_path(&home, target)));
    let root = if user_relative.as_deref().is_some_and(|p| rules.plugin_roots.iter().any(|r| p != r && super::path_guard::is_within(p, r))) {
        super::path_guard::guarded_read_only_source(home, &request.agent_id, user_relative.as_deref().unwrap())?
    } else {
        let project = super::project::project_root(home, request.project_path.as_deref().ok_or_else(AppError::path_out_of_bounds)?)?;
        let relative = crate::platform::relative_path(Path::new(request.project_path.as_deref().unwrap()), target).or_else(|| crate::platform::relative_path(&project, target)).ok_or_else(AppError::path_out_of_bounds)?;
        let parent = Path::new(rules.project_plugin_config_path.as_deref().ok_or_else(AppError::unsupported)?).parent().and_then(Path::to_str).filter(|p| !p.is_empty()).ok_or_else(AppError::unsupported)?;
        if relative == parent || !super::path_guard::is_within(&relative, parent) { return Err(AppError::path_out_of_bounds()); }
        super::project::guard(&project, &relative)?
    };
    let mut result = PluginInventory { path: root.to_string_lossy().into_owned(), nodes: vec![], manifests: Default::default(), incomplete: false };
    let mut budget = MAX_TEXT_FILE_BYTES * 2;
    result.nodes = inventory_walk(&root, &root, 0, &mut 0, &mut budget, &mut result.manifests, &mut result.incomplete)?;
    Ok(result)
}
fn inventory_walk(root: &Path, path: &Path, depth: usize, count: &mut usize, budget: &mut u64, manifests: &mut std::collections::BTreeMap<String, String>, incomplete: &mut bool) -> Result<Vec<LibraryFileNode>, AppError> {
    if depth > MAX_SCAN_DEPTH { return Err(AppError::precondition_failed()); }
    let safe = if path == root { root.to_path_buf() } else { super::project::guard(root, &crate::platform::relative_path(root, path).ok_or_else(AppError::path_out_of_bounds)?)? };
    let mut nodes = vec![];
    for entry in fs::read_dir(safe).map_err(|_| AppError::operation_failed())? {
        let entry = entry.map_err(|_| AppError::operation_failed())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == "node_modules" || name == ".git" { continue; }
        *count += 1;
        if *count > MAX_SCANNED_FILE_COUNT { return Err(AppError::precondition_failed()); }
        let kind = entry.file_type().map_err(|_| AppError::operation_failed())?;
        if kind.is_symlink() { *incomplete = true; }
        let children = if kind.is_dir() { inventory_walk(root, &entry.path(), depth + 1, count, budget, manifests, incomplete)? } else { vec![] };
        if kind.is_file() && ["package.json", ".gitignore", ".ignore", ".fdignore"].contains(&name.as_str()) {
            let relative = entry.path().strip_prefix(root).map_err(|_| AppError::path_out_of_bounds())?.to_string_lossy().replace('\\', "/");
            let safe = super::project::guard(root, &relative)?;
            manifests.insert(relative, super::library::read_text(&safe, budget)?);
        }
        nodes.push(LibraryFileNode { name, kind: if kind.is_symlink() { "symlink" } else if kind.is_dir() { "directory" } else { "file" }, children });
    }
    nodes.sort_by(|a,b| a.name.cmp(&b.name));
    Ok(nodes)
}

#[cfg(test)]
mod inventory_tests {
    use super::*;
    #[test]
    fn inventories_only_manifests_and_rejects_outside_roots() {
        let home = std::env::temp_dir().join(format!("ageneat-inventory-{}", uuid::Uuid::new_v4()));
        for relative in [".pi/agent/learning/demo", "project/.pi/local/demo"] {
            let root = home.join(relative);
            fs::create_dir_all(root.join("extensions")).unwrap();
            fs::create_dir_all(root.join("node_modules/large")).unwrap();
            fs::write(root.join("package.json"), r#"{"pi":{"extensions":["extensions/one.ts"]}}"#).unwrap();
            fs::write(root.join("extensions/one.ts"), "secret script body").unwrap();
            let mut request = PluginInventoryRequest { agent_id: "piAgent".into(), project_path: Some(home.join("project").to_string_lossy().into_owned()), path: root.to_string_lossy().into_owned() };
            let result = plugin_inventory(&home, &request).unwrap();
            assert_eq!(result.manifests.len(), 1);
            assert!(!result.nodes.iter().any(|node| node.name == "node_modules"));
            assert!(!result.incomplete);
            #[cfg(unix)]
            {
                std::os::unix::fs::symlink(&home, root.join("outside")).unwrap();
                assert!(plugin_inventory(&home, &request).unwrap().incomplete);
            }
            request.path = home.to_string_lossy().into_owned();
            assert!(plugin_inventory(&home, &request).is_err());
            request.path = root.join("../demo").to_string_lossy().into_owned();
            assert!(plugin_inventory(&home, &request).is_err());
        }
        fs::remove_dir_all(home).unwrap();
    }
}
