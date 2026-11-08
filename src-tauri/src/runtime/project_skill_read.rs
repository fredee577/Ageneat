use super::*;

// 仅供已通过 Adapter 路径边界检查的只读入口；不得替代写入 guard。 / Read-only callers validate Adapter paths first; never use this instead of write guards.
pub(super) fn path(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    super::super::path_guard::read_only_path(root, relative)
}

pub(super) fn entity(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let source = path(root, relative)?;
    let resolved = link_inspection::resolve_target(&source).map_err(|error| AppError::filesystem(crate::errors::FilesystemOperation::Read, &source, &error))?;
    if !resolved.is_dir() || !resolved.join("SKILL.md").is_file() { return Err(failure("invalidFile", relative)); }
    Ok(resolved)
}

pub(super) fn file(home: &Path, root: &Path, relative: &str) -> Result<ProjectFile, AppError> {
    let leaf = path(root, relative)?;
    let parent = leaf.parent().ok_or_else(AppError::path_out_of_bounds)?;
    // 保留末级链接语义；只解析父目录，不把普通子目录误标成链接。 / Resolve parents while retaining the leaf's actual link identity.
    let resolved_parent = match fs::canonicalize(parent) {
        Ok(parent) => parent,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(ProjectFile { direct_target: None, path: relative.into(), bytes: None, hash: None, content_hash: None, directory: true, target: None }),
        Err(_) => return Err(failure("readFailed", relative)),
    };
    let name = leaf.file_name().and_then(|name| name.to_str()).ok_or_else(AppError::invalid_request)?;
    let resolved_leaf = resolved_parent.join(name);
    let node = link_inspection::inspect_node(&resolved_leaf).ok();
    let linked = node.as_ref().filter(|node| node.is_symlink());
    let target = if let Some(node) = linked { Some(skill_target_label(home, &node.resolved_target().map_err(|_| failure("readFailed", relative))?)) } else { None };
    let hash = if let Some(node) = linked {
        let target = node.raw_target().map_err(|_| failure("readFailed", relative))?;
        Some(sha256(format!("symlink:{}", target.to_string_lossy()).as_bytes()))
    } else { skill_directory_hash(&resolved_parent, name)? };
    Ok(ProjectFile { direct_target: linked.and_then(|node| node.direct_target().ok()).map(|target| skill_target_label(home, &target)), path: relative.into(), bytes: None, hash, content_hash: None, directory: true, target })
}

pub(super) fn inspected(home: &Path, root: &Path, relative: &str) -> Result<ProjectFile, AppError> {
    inspected_with_entity(home, root, relative).map(|(file, _)| file)
}

pub(super) fn inspected_with_entity(home: &Path, root: &Path, relative: &str) -> Result<(ProjectFile, PathBuf), AppError> {
    let mut result = file(home, root, relative)?;
    let resolved = entity(root, relative)?;
    let parent = resolved.parent().ok_or_else(AppError::path_out_of_bounds)?;
    let name = resolved.file_name().and_then(|name| name.to_str()).ok_or_else(AppError::invalid_request)?;
    result.content_hash = skill_source_hash(parent, name)?;
    Ok((result, resolved))
}
