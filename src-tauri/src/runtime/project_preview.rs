use super::*;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreviewRequest { pub scope: String, pub agent_id: String, pub project_path: String, pub path: String, pub kind: String, pub resource_id: String, pub name: String }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewDocument { text: String, target: Option<String>, truncated: bool }
// 只读有限正文；不扫描目录、不改配置、不触发入库。 / Read bounded content only; never scan, configure or import.
pub fn read(home: &Path, request: &PreviewRequest) -> Result<PreviewDocument, AppError> {
    let (file, target) = if request.scope == "library" {
        let relative = request.path.strip_prefix("~/.ageneat/library/").ok_or_else(AppError::path_out_of_bounds)?;
        super::super::library::read_resource(home, &request.resource_id, &serde_json::json!({"type": request.kind, "path": relative}), &mut (super::super::constants::MAX_TEXT_FILE_BYTES * 2))?;
        let root = guarded_library_path(home, relative)?;
        let path = if request.kind == "skill" { guard(&root, "SKILL.md")? } else if root.is_dir() { guard(&root, "resource-meta.json")? } else { root };
        (path, None)
    } else {
        let scope = match request.scope.as_str() { "project" => WriteScope::Project, "user" => WriteScope::User, _ => return Err(AppError::invalid_request()) };
        let root = if scope == WriteScope::User { fs::canonicalize(home).map_err(|_| AppError::operation_failed())? } else { scope.root(home, &request.project_path)? };
        let relative_path = if Path::new(&request.path).is_absolute() {
            // 根目录可使用系统别名（macOS /var → /private/var），保留入口再做资源边界校验。 / Accept root aliases while retaining subsequent resource-boundary validation.
            let entry_root = if scope == WriteScope::User { home } else { Path::new(&request.project_path) };
            crate::platform::relative_path(&root, Path::new(&request.path))
                .or_else(|| crate::platform::relative_path(entry_root, Path::new(&request.path)))
                .ok_or_else(AppError::path_out_of_bounds)?
        } else { request.path.clone() };
        let relative = relative_path.as_str();
        let b = boundary(&request.agent_id)?;
        match request.kind.as_str() {
            "skill" => {
                if !scope.is_skill(&request.agent_id, relative) { return Err(AppError::path_out_of_bounds()); }
                let leaf = skill_read::path(&root, relative)?;
                let node = link_inspection::inspect_node(&leaf).map_err(|_| failure("readFailed", relative))?;
                let resolved = skill_read::entity(&root, relative)?;
                let file = guard(&resolved, "SKILL.md")?;
                (file, if node.is_symlink() { node.direct_target().ok().map(|target| target.to_string_lossy().into_owned()) } else { None })
            },
            "instruction" => {
                let paths = if scope == WriteScope::User { &b.instruction_files } else { &b.project_instruction_files };
                let roots = if scope == WriteScope::User { &b.instruction_roots } else { &b.project_instruction_roots };
                if !paths.iter().any(|p| p == relative) && !roots.iter().any(|p| relative.starts_with(&format!("{p}/")) && relative.ends_with(".md")) { return Err(AppError::path_out_of_bounds()); }
                (super::super::path_guard::resolve_read_only_path(&root, relative)?, None)
            },
            "mcp" => {
                if !b.mcp_config_paths.iter().any(|p| p == relative) || !scope.files(&request.agent_id)?.iter().any(|p| p == relative) { return Err(AppError::path_out_of_bounds()); }
                (super::super::path_guard::resolve_read_only_path(&root, relative)?, None)
            },
            _ => return Err(AppError::unsupported()),
        }
    };
    let input = fs::File::open(&file).map_err(|_| failure("readFailed", &request.path))?;
    if !input.metadata().map_err(|_| failure("readFailed", &request.path))?.is_file() { return Err(AppError::invalid_request()); }
    let mut bytes = Vec::new();
    input.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map_err(|_| failure("readFailed", &request.path))?;
    if bytes.len() > MAX_BYTES { return Err(failure("tooLarge", &request.path)); }
    let text = String::from_utf8(bytes).map_err(|_| failure("invalidFile", &request.path))?;
    let _ = &request.name;
    Ok(PreviewDocument { text, target, truncated: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_accepts_root_aliases_without_accepting_traversal() {
        let base = std::env::temp_dir().join(format!("ageneat-preview-alias-{}", uuid::Uuid::new_v4()));
        let home = base.join("home");
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::write(home.join(".claude/CLAUDE.md"), "alias fixture").unwrap();
        let alias = base.join("alias");
        crate::platform::create_directory_symlink(&home, &alias).unwrap();
        let mut request = PreviewRequest { scope: "user".into(), agent_id: "claude".into(), project_path: String::new(), path: alias.join(".claude/CLAUDE.md").to_string_lossy().into_owned(), kind: "instruction".into(), resource_id: String::new(), name: String::new() };
        assert_eq!(read(&alias, &request).unwrap().text, "alias fixture");
        request.path = alias.join("../home/.claude/CLAUDE.md").to_string_lossy().into_owned();
        assert!(read(&alias, &request).is_err());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn native_preview_accepts_absolute_and_relative_paths_but_rejects_escape() {
        let home = std::env::temp_dir().join(format!("ageneat-preview-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::write(home.join(".claude/CLAUDE.md"), "preview fixture").unwrap();
        let mut request = PreviewRequest { scope: "user".into(), agent_id: "claude".into(), project_path: String::new(), path: String::new(), kind: "instruction".into(), resource_id: String::new(), name: String::new() };
        for path in [home.join(".claude/CLAUDE.md"), fs::canonicalize(home.join(".claude/CLAUDE.md")).unwrap(), PathBuf::from(".claude/CLAUDE.md")] {
            request.path = path.to_string_lossy().into_owned();
            assert_eq!(read(&home, &request).unwrap().text, "preview fixture");
        }
        for path in ["../CLAUDE.md".to_owned(), home.join("../CLAUDE.md").to_string_lossy().into_owned(), home.join(".claude/../../CLAUDE.md").to_string_lossy().into_owned()] {
            request.path = path;
            assert!(read(&home, &request).is_err());
        }
        fs::remove_dir_all(home).unwrap();
    }
}
