use std::{collections::BTreeMap, fs, path::{Path, PathBuf}};
use crate::errors::AppError;
use super::{library::{guarded_library_path, read_resource}, skill};
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SkillCopyRequest { pub resource_id: String, pub path: String, pub name: String }
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SkillCopyResult { pub resource_id: String, pub path: String }
#[derive(PartialEq)]
pub(crate) struct Entry { pub bytes: Option<Vec<u8>>, pub permissions: fs::Permissions }
fn fail(reason: &str) -> AppError { AppError::precondition_failed().with_reason(reason) }
// 内部链接实体化，拒绝越界与环；快照限量，避免无限递归及内存占用。 / Materialize internal links; reject escapes/cycles and bound snapshots.
pub(crate) fn snapshot(root: &Path) -> Result<BTreeMap<PathBuf, Entry>, AppError> { snapshot_filtered(root, false) }
pub(crate) fn snapshot_filtered(root: &Path, exclude_tools: bool) -> Result<BTreeMap<PathBuf, Entry>, AppError> {
    fn walk(root: &Path, path: &Path, relative: &Path, parents: &mut Vec<PathBuf>, entries: &mut BTreeMap<PathBuf, Entry>, budget: &mut usize, exclude_tools: bool) -> Result<(), AppError> {
        let resolved = fs::canonicalize(path).map_err(|_| fail("readFailed"))?;
        if !resolved.starts_with(root) || parents.contains(&resolved) { return Err(fail("unsafePath")); }
        if entries.len() >= 10000 || parents.len() >= 64 { return Err(fail("tooLarge")); }
        let meta = fs::metadata(&resolved).map_err(|_| fail("readFailed"))?;
        if meta.is_dir() {
            entries.insert(relative.into(), Entry { bytes: None, permissions: meta.permissions() });
            parents.push(resolved.clone());
            for child in fs::read_dir(&resolved).map_err(|_| fail("readFailed"))? {
                let child = child.map_err(|_| fail("readFailed"))?;
                if exclude_tools && [".git", "node_modules", "__MACOSX", ".DS_Store"].contains(&child.file_name().to_string_lossy().as_ref()) { continue; }
                if relative.as_os_str().is_empty() && child.file_name() == "resource-meta.json" { continue; }
                walk(root, &child.path(), &relative.join(child.file_name()), parents, entries, budget, exclude_tools)?;
            }
            parents.pop();
        } else if meta.is_file() {
            use std::io::Read;
            let mut bytes = Vec::new();
            fs::File::open(&resolved).map_err(|_| fail("readFailed"))?.take(*budget as u64 + 1).read_to_end(&mut bytes).map_err(|_| fail("readFailed"))?;
            if bytes.len() > *budget { return Err(fail("tooLarge")); }
            *budget -= bytes.len();
            entries.insert(relative.into(), Entry { bytes: Some(bytes), permissions: meta.permissions() });
        } else { return Err(fail("invalidFile")); }
        Ok(())
    }
    let mut entries = BTreeMap::new();
    walk(root, root, Path::new(""), &mut Vec::new(), &mut entries, &mut (64 * 1024 * 1024), exclude_tools)?;
    Ok(entries)
}
// 仅替换 frontmatter 的 name 行，保留正文、换行和其他元数据。 / Replace only the frontmatter name line, preserving all other text.
pub(crate) fn renamed(text: &str, name: &str) -> Result<String, AppError> {
    let mut lines = text.split_inclusive('\n');
    let first = lines.next().ok_or_else(|| fail("invalidSkill"))?;
    if first.trim_end_matches(['\r', '\n']) != "---" { return Err(fail("invalidSkill")); }
    let mut output = first.to_owned(); let mut in_header = true; let mut found = false; let mut closed = false;
    for line in lines {
        if in_header && line.trim_end_matches(['\r', '\n']) == "---" { in_header = false; closed = true; }
        if in_header && line.starts_with("name:") {
            if found { return Err(fail("invalidSkill")); }
            found = true;
            output.push_str(&format!("name: {name}{}", if line.ends_with("\r\n") { "\r\n" } else if line.ends_with('\n') { "\n" } else { "" }));
        } else { output.push_str(line); }
    }
    if !found || !closed { return Err(fail("invalidSkill")); }
    Ok(output)
}
pub(crate) fn copy(home: &Path, request: &SkillCopyRequest) -> Result<SkillCopyResult, AppError> {
    if !crate::platform::is_portable_file_name(&request.name) || request.name.is_empty() || request.name.len() > 128 || !request.name.split('-').all(|part| !part.is_empty() && part.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())) || !request.resource_id.starts_with("skill/") { return Err(AppError::invalid_request()); }
    let relative = request.path.strip_prefix("~/.ageneat/library/").ok_or_else(AppError::path_out_of_bounds)?;
    let current = read_resource(home, &request.resource_id, &serde_json::json!({"type":"skill","path":relative}), &mut (3 * super::constants::MAX_TEXT_FILE_BYTES))?;
    if current.access == "readOnly" { return Err(fail("readOnlyResource")); }
    let source = fs::canonicalize(guarded_library_path(home, relative)?).map_err(|_| fail("readFailed"))?;
    let target_relative = format!("skills/{}", request.name);
    let target = guarded_library_path(home, &target_relative)?;
    if fs::symlink_metadata(&target).is_ok() || super::library::read_library_at_home(home)?.resources.iter().any(|item| item.id == format!("skill/{}", request.name) || item.kind == "skill" && item.name == request.name) { return Err(fail("resourceConflict")); }
    let original = snapshot(&source)?;
    let text = original.get(Path::new("SKILL.md")).and_then(|entry| entry.bytes.as_ref()).and_then(|bytes| std::str::from_utf8(bytes).ok()).ok_or_else(|| fail("invalidSkill"))?;
    let content = renamed(text, &request.name)?;
    let stage = guarded_library_path(home, &format!(".skill-copy-{}", uuid::Uuid::new_v4()))?;
    let result = (|| {
        fs::create_dir(&stage).map_err(|_| fail("writeFailed"))?;
        for (path, entry) in &original {
            let to = stage.join(path);
            if let Some(bytes) = &entry.bytes { fs::write(&to, if path == Path::new("SKILL.md") { content.as_bytes() } else { bytes }).map_err(|_| fail("writeFailed"))?; fs::set_permissions(&to, entry.permissions.clone()).map_err(|_| fail("writeFailed"))?; }
            else { fs::create_dir_all(&to).map_err(|_| fail("writeFailed"))?; }
        }
        let (_, description) = skill::skill_frontmatter_fields(&content);
        let description = description.unwrap_or_default();
        let id = format!("skill/{}", request.name);
        let meta = serde_json::json!({"schemaVersion":"1.0","resourceId":id,"type":"skill","name":request.name,"description":description,"tags":current.tags,"importOrigin":"ageneat","createdAt":chrono::Utc::now().to_rfc3339(),"spec":{"resourceTotalChecksum":skill::skill_package_checksum(&stage)?},"metrics":skill::skill_package_metrics(&stage, &request.name, &description)?});
        fs::write(stage.join("resource-meta.json"), serde_json::to_vec_pretty(&meta).map_err(|_| fail("writeFailed"))?).map_err(|_| fail("writeFailed"))?;
        if original != snapshot(&source)? { return Err(fail("sourceChanged")); }
        if fs::symlink_metadata(&target).is_ok() { return Err(fail("resourceConflict")); }
        fs::rename(&stage, &target).map_err(|_| fail("writeFailed"))?;
        Ok(SkillCopyResult { resource_id: id, path: format!("~/.ageneat/library/{target_relative}") })
    })();
    let _ = fs::remove_dir_all(&stage);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture { home: PathBuf }
    impl Fixture {
        fn new() -> Self {
            let home = std::env::temp_dir().join(format!("ageneat-copy-{}", uuid::Uuid::new_v4()));
            let root = home.join(".ageneat/library/skills/demo");
            fs::create_dir_all(root.join("scripts")).unwrap();
            fs::write(root.join("SKILL.md"), "---\r\nname: demo\r\ndescription: sample\r\n---\r\nname: body unchanged").unwrap();
            fs::write(root.join("scripts/run.sh"), "echo demo").unwrap();
            fs::write(root.join("resource-meta.json"), r#"{"resourceId":"skill/demo","type":"skill","name":"demo","description":"stale","tags":["tools"]}"#).unwrap();
            Self { home }
        }
        fn request(&self) -> SkillCopyRequest { SkillCopyRequest { resource_id: "skill/demo".into(), path: "~/.ageneat/library/skills/demo".into(), name: "demo-02".into() } }
        fn root(&self) -> PathBuf { self.home.join(".ageneat/library/skills") }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.home); } }
    #[test]
    fn copy_preserves_content_and_updates_identity_without_lock() {
        let f = Fixture::new();
        let before = fs::read(f.root().join("demo/SKILL.md")).unwrap();
        let result = copy(&f.home, &f.request()).unwrap();
        assert_eq!(result.resource_id, "skill/demo-02");
        assert_eq!(fs::read(f.root().join("demo/SKILL.md")).unwrap(), before);
        assert_eq!(fs::read_to_string(f.root().join("demo-02/SKILL.md")).unwrap(), "---\r\nname: demo-02\r\ndescription: sample\r\n---\r\nname: body unchanged");
        assert_eq!(fs::read_to_string(f.root().join("demo-02/scripts/run.sh")).unwrap(), "echo demo");
        let meta: serde_json::Value = serde_json::from_slice(&fs::read(f.root().join("demo-02/resource-meta.json")).unwrap()).unwrap();
        assert_eq!(meta["description"], "sample");
        assert_eq!(meta["metrics"]["preloadBytes"], "demo-02\nsample".len());
        assert_eq!(meta["resourceId"], "skill/demo-02"); assert_eq!(meta["tags"][0], "tools");
        assert_eq!(meta["spec"]["resourceTotalChecksum"], skill::skill_package_checksum(&f.root().join("demo-02")).unwrap());
        assert!(super::super::library::read_library_at_home(&f.home).unwrap().resources.iter().any(|item| item.id == "skill/demo-02"));
        assert!(copy(&f.home, &f.request()).is_err());
        assert!(!f.home.join(".ageneat/project-lock.json").exists());
    }
    #[test]
    fn rejects_bad_names_paths_and_non_skill_sources() {
        let f = Fixture::new(); let mut request = f.request();
        for name in ["", "../bad", "Bad", "a--b"] { request.name = name.into(); assert!(copy(&f.home, &request).is_err()); }
        request = f.request(); request.path = "~/.ageneat/library/skills/../../outside".into(); assert!(copy(&f.home, &request).is_err());
        fs::write(f.root().join("demo/resource-meta.json"), r#"{"resourceId":"skill/demo","type":"plugin","name":"demo"}"#).unwrap();
        assert!(copy(&f.home, &f.request()).is_err());
    }
    #[test]
    fn invalid_header_leaves_no_copy_or_staging_directory() {
        let f = Fixture::new();
        fs::write(f.root().join("demo/SKILL.md"), "# Demo\nname: body").unwrap();
        assert!(copy(&f.home, &f.request()).is_err());
        assert!(!f.root().join("demo-02").exists());
        assert!(!fs::read_dir(f.home.join(".ageneat/library")).unwrap().any(|entry| entry.unwrap().file_name().to_string_lossy().starts_with(".skill-copy-")));
    }
    #[test]
    #[cfg(unix)]
    fn materializes_internal_links_and_rejects_external_links_and_cycles() {
        let f = Fixture::new(); let root = f.root().join("demo");
        std::os::unix::fs::symlink("scripts/run.sh", root.join("linked.sh")).unwrap();
        copy(&f.home, &f.request()).unwrap();
        assert!(!fs::symlink_metadata(f.root().join("demo-02/linked.sh")).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(f.root().join("demo-02/linked.sh")).unwrap(), "echo demo");
        let mut request = f.request(); request.name = "demo-03".into();
        std::os::unix::fs::symlink(".", root.join("cycle")).unwrap();
        assert!(copy(&f.home, &request).is_err()); fs::remove_file(root.join("cycle")).unwrap();
        fs::write(f.home.join("outside"), "outside").unwrap(); std::os::unix::fs::symlink(f.home.join("outside"), root.join("outside")).unwrap();
        assert!(copy(&f.home, &request).is_err());
    }
}
