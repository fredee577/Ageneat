use super::*;

pub(super) fn allowed(scope: WriteScope, agent: &str, path: &str) -> bool {
    if !is_safe_relative_path(path) || path.chars().any(char::is_control) || path.contains('\\') { return false; }
    let Ok(b) = boundary(agent) else { return false; };
    let (files, roots) = if scope == WriteScope::User { (&b.instruction_files, &b.instruction_roots) } else if scope == WriteScope::Project { (&b.project_instruction_files, &b.project_instruction_roots) } else { return false; };
    files.iter().any(|p| p == path) || roots.iter().any(|root| path.starts_with(&format!("{root}/")) && path.ends_with(".md"))
}

pub(super) fn collect(root: &Path, scope: WriteScope, agent: &str, paths: &mut BTreeSet<String>) -> Result<(), AppError> {
    let b = boundary(agent)?;
    let roots = if scope == WriteScope::User { &b.instruction_roots } else { &b.project_instruction_roots };
    fn walk(root: &Path, path: &str, depth: usize, paths: &mut BTreeSet<String>, count: &mut usize) -> Result<(), AppError> {
        if depth > 32 { return Err(AppError::invalid_request()); }
        let absolute = guard(root, path)?;
        if !absolute.exists() { return Ok(()); }
        for entry in fs::read_dir(absolute).map_err(|_| failure("readFailed", path))? {
            *count += 1;
            if *count > MAX_FILES { return Err(AppError::invalid_request()); }
            let entry = entry.map_err(|_| failure("readFailed", path))?;
            let name = entry.file_name().into_string().map_err(|_| AppError::invalid_request())?;
            let child = format!("{path}/{name}");
            let kind = entry.file_type().map_err(|_| failure("readFailed", &child))?;
            // 编辑写入不沿软链接扫描，避免修改边界外的原文。 / Editing never follows symlinks to external originals.
            if kind.is_symlink() { continue; }
            if kind.is_dir() { walk(root, &child, depth + 1, paths, count)?; }
            else if kind.is_file() && name.ends_with(".md") { paths.insert(child); }
        }
        Ok(())
    }
    let mut count = 0;
    for path in roots { walk(root, path, 0, paths, &mut count)?; }
    Ok(())
}

pub(super) fn snapshot_paths(input: &ProjectInput, scope: WriteScope, paths: &mut BTreeSet<String>) -> Result<(), AppError> {
    if input.instruction_files.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    let mut seen = BTreeSet::new();
    for file in &input.instruction_files {
        if !allowed(scope, &input.agent_id, &file.path) || !seen.insert(file.path.to_lowercase()) || file.blocks.len() > MAX_FILES { return Err(AppError::invalid_request()); }
        paths.insert(file.path.clone());
        for block in &file.blocks {
            if let InstructionBlock::Existing { path, .. } = block {
                if !allowed(scope, &input.agent_id, path) { return Err(AppError::path_out_of_bounds()); }
                paths.insert(path.clone());
            }
        }
    }
    Ok(())
}

fn resource_body(bytes: &[u8]) -> Result<String, AppError> {
    let text = std::str::from_utf8(bytes).map_err(|_| AppError::invalid_request())?;
    let mut body = text;
    if text.starts_with("---\n") || text.starts_with("---\r\n") {
        let mut offset = text.find('\n').unwrap() + 1;
        for line in text[offset..].split_inclusive('\n') {
            offset += line.len();
            if line.trim_end_matches(['\r', '\n']) == "---" { body = &text[offset..]; break; }
        }
    }
    let body = body.trim();
    Ok(if body.is_empty() { String::new() } else { format!("{body}\n") })
}

pub(super) fn validate(snapshot: &ProjectSnapshot, plan: &ProjectPlan, scope: WriteScope) -> Result<(), AppError> {
    let mut seen = BTreeSet::new();
    for draft in &snapshot.input.instruction_files {
        let file = snapshot.files.iter().find(|file| file.path == draft.path).ok_or_else(AppError::invalid_request)?;
        if !allowed(scope, &snapshot.input.agent_id, &draft.path) || file.hash != draft.expected_hash { return Err(failure("previewExpired", &draft.path)); }
        if draft.expected_hash.is_none() && (draft.removed || draft.blocks.is_empty() && snapshot.input.instruction.as_ref().is_some_and(|main| main.path == draft.path)) { continue; }
        let write = plan.writes.iter().find(|write| write.path == draft.path).ok_or_else(AppError::invalid_request)?;
        if draft.removed {
            if write.bytes.is_some() { return Err(AppError::invalid_request()); }
            continue;
        }
        let mut body = String::new();
        for block in &draft.blocks {
            let (id, text) = match block {
                InstructionBlock::Existing { path, expected_hash } => {
                    if !snapshot.input.instruction_files.iter().any(|f| &f.path == path && f.expected_hash.as_ref() == Some(expected_hash)) { return Err(AppError::invalid_request()); }
                    let source = snapshot.files.iter().find(|f| &f.path == path && f.hash.as_ref() == Some(expected_hash)).ok_or_else(AppError::invalid_request)?;
                    (format!("existing:{path}"), String::from_utf8(source.bytes.clone().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::invalid_request())?)
                }
                InstructionBlock::Resource { resource_id } => {
                    let resource = snapshot.resources.iter().find(|r| &r.resource_id == resource_id && r.kind == "instruction").ok_or_else(AppError::invalid_request)?;
                    let source = resource.files.first().and_then(|f| f.bytes.as_deref()).ok_or_else(AppError::invalid_request)?;
                    (format!("resource:{resource_id}"), resource_body(source)?)
                }
            };
            if !seen.insert(id) { return Err(AppError::invalid_request()); }
            if !text.is_empty() {
                if !body.is_empty() { body.push_str(if body.ends_with('\n') { "\n" } else { "\n\n" }); }
                body.push_str(&text);
            }
        }
        if write.bytes.as_deref() != Some(body.as_bytes()) { return Err(AppError::invalid_request()); }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn instruction_paths_and_resource_text_are_bounded() {
        for scope in [WriteScope::Project, WriteScope::User] {
            assert!(allowed(scope, "claude", ".claude/rules/frontend/test.md"));
            for path in [".claude/rules/../CLAUDE.md", ".claude/rules-other/test.md", ".claude/rules/settings.json", ".claude/rules/test\n.md", "/.claude/rules/test.md"] {
                assert!(!allowed(scope, "claude", path), "{path}");
            }
            assert!(!allowed(scope, "codex", ".codex/rules/test.md"));
        }
        assert_eq!(resource_body(b"---\r\nname: test\r\n---\r\nFirst\r\nSecond").unwrap(), "First\r\nSecond\n");
    }
}
