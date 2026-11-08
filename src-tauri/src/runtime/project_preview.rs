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
        let relative = Path::new(&request.path).strip_prefix(&root).ok().and_then(Path::to_str).unwrap_or(&request.path);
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
