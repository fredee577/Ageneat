use std::{collections::BTreeSet, fs, io::{Read, Write}, path::{Path, PathBuf}};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, Ordering}};
fn tasks() -> &'static Mutex<std::collections::HashMap<String, Arc<AtomicBool>>> { static TASKS: OnceLock<Mutex<std::collections::HashMap<String, Arc<AtomicBool>>>> = OnceLock::new(); TASKS.get_or_init(Default::default) }
pub(crate) fn token(id: &str) -> Result<Arc<AtomicBool>, AppError> { tasks().lock().map_err(|_| AppError::operation_failed())?.get(id).cloned().ok_or_else(AppError::invalid_request) }
pub(crate) fn cancel(id: &str) -> Result<(), AppError> { token(id)?.store(true, Ordering::Relaxed); Ok(()) }
fn check_cancel(flag: &AtomicBool) -> Result<(), AppError> { if flag.load(Ordering::Relaxed) { Err(fail("cancelled")) } else { Ok(()) } }
use crate::errors::AppError;
use super::{library::guarded_library_path, library_skill_copy::{snapshot_filtered, renamed}, skill};

const MAX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_FILES: usize = 10000;
fn fail(reason: &str) -> AppError { AppError::precondition_failed().with_reason(reason) }
fn io(_: std::io::Error) -> AppError { fail("readWriteFailed") }
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Candidate { pub id: String, pub name: String, pub description: String, pub size_bytes: Option<u64>, pub source: String, pub checksum: String, pub status: String, pub reason: Option<String>, pub replacement_checksum: Option<String> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ImportRequest { pub session: String, pub candidate: String, pub checksum: String, pub name: String, pub tags: Vec<String>, pub replacement_checksum: Option<String> }
fn valid_name(name: &str) -> bool { crate::platform::is_portable_file_name(name) && !name.is_empty() && name.len() <= 128 && name.split('-').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())) }
// 任务路径只允许内部生成的 UUID，逐级拒绝软链接。 / UUID-only task paths reject symlinks at every ancestor.
pub(crate) fn root(home: &Path, session: &str) -> Result<PathBuf, AppError> {
    uuid::Uuid::parse_str(session).map_err(|_| AppError::invalid_request())?;
    let mut path = home.to_path_buf();
    for part in [".ageneat", "tmp", "skill-import", session] { path.push(part); if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) { return Err(fail("unsafePath")); } }
    Ok(path)
}
pub(crate) fn begin(home: &Path) -> Result<String, AppError> { let id = uuid::Uuid::new_v4().to_string(); fs::create_dir_all(root(home, &id)?).map_err(io)?; tasks().lock().map_err(|_| AppError::operation_failed())?.insert(id.clone(), Arc::new(AtomicBool::new(false))); Ok(id) }
pub(crate) fn clear(home: &Path, session: &str) -> Result<(), AppError> { super::import_source::clear(session); let path = root(home, session)?; if path.exists() { fs::remove_dir_all(path).map_err(io)?; } tasks().lock().map_err(|_| AppError::operation_failed())?.remove(session); Ok(()) }
// 仅释放任务中的 UUID 候选，不接受路径；缺失候选可重复清理。 / Release UUID candidates only, with idempotent cleanup.
pub(crate) fn discard(home: &Path, session: &str, candidates: &[String]) -> Result<(), AppError> {
    token(session)?;
    let task = root(home, session)?;
    for id in candidates { uuid::Uuid::parse_str(id).map_err(|_| AppError::invalid_request())?; }
    for id in candidates {
        let path = task.join(id);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => fs::remove_dir_all(&path).map_err(io)?,
            Ok(_) => return Err(fail("unsafePath")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
            Err(error) => return Err(io(error)),
        }
        super::import_source::remove(session, id);
    }
    Ok(())
}
fn candidate_path(home: &Path, session: &str, id: &str) -> Result<PathBuf, AppError> {
    uuid::Uuid::parse_str(id).map_err(|_| AppError::invalid_request())?;
    token(session)?;
    let path = root(home, session)?.join(id);
    if fs::symlink_metadata(&path).map_err(io)?.file_type().is_symlink() { return Err(fail("unsafePath")); }
    Ok(path)
}
fn write_snapshot(source: &Path, target: &Path) -> Result<(), AppError> {
    let source = fs::canonicalize(source).map_err(io)?;
    let entries = snapshot_filtered(&source, true)?;
    fs::create_dir(target).map_err(io)?;
    for (relative, entry) in entries { let to = target.join(relative); if let Some(bytes) = entry.bytes { fs::write(&to, bytes).map_err(io)?; fs::set_permissions(&to, entry.permissions).map_err(io)?; } else { fs::create_dir_all(to).map_err(io)?; } }
    Ok(())
}
// 解压不信任 ZIP 文件名、声明大小或权限位，禁止链接及越界路径。 / ZIP paths, declared sizes and modes are untrusted; links and escapes are rejected.
pub(crate) fn extract_zip(source: &Path, target: &Path, cancelled: &AtomicBool) -> Result<Vec<PathBuf>, AppError> {
    if fs::metadata(source).map_err(io)?.len() > MAX_BYTES { return Err(fail("tooLarge")); }
    let mut archive = zip::ZipArchive::new(fs::File::open(source).map_err(io)?).map_err(|_| fail("invalidZip"))?;
    if archive.len() > MAX_FILES { return Err(fail("tooLarge")); }
    fs::create_dir(target).map_err(io)?;
    let mut budget = MAX_BYTES;
    let mut seen = BTreeSet::new();
    let mut rejected = Vec::new();
    for index in 0..archive.len() {
        check_cancel(cancelled)?;
        let mut entry = archive.by_index(index).map_err(|_| fail("invalidZip"))?;
        let name = entry.name();
        if name.contains('\\') || name.contains(':') || name.split('/').any(|p| p == "..") { return Err(fail("unsafePath")); }
        let relative = entry.enclosed_name().ok_or_else(|| fail("unsafePath"))?;
        if relative.as_os_str().is_empty() || !seen.insert(relative.to_path_buf()) { return Err(fail("invalidZip")); }
        let mode = entry.unix_mode().unwrap_or(0);
        if mode & 0o170000 != 0 && mode & 0o170000 != 0o100000 && mode & 0o170000 != 0o040000 { rejected.push(target.join(relative)); continue; }
        let out = target.join(relative);
        if entry.is_dir() { fs::create_dir_all(out).map_err(io)?; continue; }
        if entry.size() > budget { return Err(fail("tooLarge")); }
        let mut bytes = Vec::new(); entry.by_ref().take(budget + 1).read_to_end(&mut bytes).map_err(io)?;
        if bytes.len() as u64 > budget { return Err(fail("tooLarge")); } budget -= bytes.len() as u64;
        fs::create_dir_all(out.parent().unwrap()).map_err(io)?;
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&out).map_err(io)?;
        file.write_all(&bytes).map_err(io)?;
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; fs::set_permissions(out, fs::Permissions::from_mode(if mode & 0o111 != 0 { 0o755 } else { 0o644 })).map_err(io)?; }
    }
    Ok(rejected)
}
fn discover(path: &Path, depth: usize, budget: &mut usize, found: &mut Vec<PathBuf>, issues: &mut Vec<Candidate>, cancelled: &AtomicBool) -> Result<(), AppError> {
    check_cancel(cancelled)?;
    if depth > 32 || *budget == 0 { return Err(fail("tooLarge")); } *budget -= 1;
    if fs::symlink_metadata(path).map_err(io)?.file_type().is_symlink() { return Err(fail("unsafePath")); }
    if !path.is_dir() { return Ok(()); }
    if path.join("SKILL.md").exists() { found.push(path.to_path_buf()); return Ok(()); }
    let mut children = fs::read_dir(path).map_err(io)?.collect::<Result<Vec<_>, _>>().map_err(io)?; children.sort_by_key(|e| e.file_name());
    for child in children { if [".git", "node_modules", "__MACOSX", ".DS_Store"].contains(&child.file_name().to_string_lossy().as_ref()) { continue; } if let Err(error) = discover(&child.path(), depth + 1, budget, found, issues, cancelled) {
            if cancelled.load(Ordering::Relaxed) { return Err(error); }
            issues.push(invalid(&child.path().display().to_string(), error));
            if *budget == 0 { break; }
        } }
    Ok(())
}
// 子模块仅阻止依赖它的候选；不相关技能继续扫描。 / Reject only candidates intersecting a submodule path.
fn check_submodules(source: &Path, boundary: &Path) -> Result<(), AppError> {
    for ancestor in source.ancestors().take_while(|path| path.starts_with(boundary)) {
        let config = ancestor.join(".gitmodules");
        match fs::symlink_metadata(&config) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(io(error)),
            Ok(meta) if !meta.is_file() || meta.len() > 1024 * 1024 => return Err(fail("githubSubmoduleUnsupported")),
            _ => {},
        }
        let text = fs::read_to_string(config).map_err(io)?;
        for line in text.lines() {
            let Some((key, value)) = line.split_once('=') else { continue; };
            if key.trim() != "path" { continue; }
            let value = value.trim().trim_matches('"');
            if value.is_empty() || value.contains('\\') || Path::new(value).components().any(|part| !matches!(part, std::path::Component::Normal(_))) { return Err(fail("githubSubmoduleUnsupported")); }
            let module = ancestor.join(value);
            if module.starts_with(source) || source.starts_with(&module) { return Err(fail("githubSubmoduleUnsupported")); }
        }
    }
    Ok(())
}
fn validate_skill_content(root: &Path, cancelled: &AtomicBool) -> Result<(), AppError> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        check_cancel(cancelled)?;
        for entry in fs::read_dir(dir).map_err(io)? {
            let entry = entry.map_err(io)?;
            if entry.file_type().map_err(io)?.is_dir() { stack.push(entry.path()); continue; }
            if entry.file_name() == ".gitmodules" { return Err(fail("githubSubmoduleUnsupported")); }
            let mut prefix = [0; 128];
            let size = fs::File::open(entry.path()).map_err(io)?.read(&mut prefix).map_err(io)?;
            if prefix[..size].starts_with(b"version https://git-lfs.github.com/spec/v1") { return Err(fail("githubLfsUnsupported")); }
        }
    }
    Ok(())
}
fn replacement_checksum(home: &Path, name: &str) -> Result<Option<String>, AppError> {
    let target = guarded_library_path(home, &format!("skills/{name}"))?;
    if !fs::symlink_metadata(&target).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) { return Ok(None); }
    Ok(skill::skill_package_checksum(&target).ok())
}
fn library_status(home: &Path, name: &str, checksum: &str) -> Result<String, AppError> {
    let catalog = super::library::read_library_at_home(home)?;
    let mut conflict = guarded_library_path(home, &format!("skills/{name}"))?.exists();
    for item in catalog.resources.iter().filter(|r| r.kind == "skill") {
        if let Some(path) = item.path.strip_prefix("~/.ageneat/library/") {
            if let Ok(path) = guarded_library_path(home, path) { if skill::skill_package_checksum(&path).is_ok_and(|hash| hash == checksum) { return Ok("alreadyInLibrary".into()); } }
        }
        conflict |= item.name == name || item.id == format!("skill/{name}");
    }
    Ok(if conflict { "nameConflict" } else { "ready" }.into())
}
pub(crate) fn prepare(home: &Path, session: &str, paths: &[String]) -> Result<Vec<Candidate>, AppError> {
    prepare_with_rejections(home, session, paths, &[])
}
// 被拒绝的归档条目不落盘，并使所属技能失效，避免悄悄导入残缺技能。 / Never extract rejected entries; invalidate affected skills instead of importing incomplete content.
pub(crate) fn prepare_with_rejections(home: &Path, session: &str, paths: &[String], rejected: &[PathBuf]) -> Result<Vec<Candidate>, AppError> {
    let cancelled = token(session)?;
    let task = root(home, session)?; if !task.is_dir() || paths.len() > 100 { return Err(AppError::invalid_request()); }
    let mut staged_bytes = 0;
    let mut staged_count = 0;
    for entry in fs::read_dir(&task).map_err(io)? {
        let entry = entry.map_err(io)?;
        if uuid::Uuid::parse_str(&entry.file_name().to_string_lossy()).is_ok() {
            if entry.file_type().map_err(io)?.is_symlink() { return Err(fail("unsafePath")); }
            staged_count += 1;
            if let Ok(snapshot) = fs::canonicalize(entry.path()).map_err(io).and_then(|path| snapshot_filtered(&path, true)) { staged_bytes += snapshot.values().filter_map(|e| e.bytes.as_ref()).map(|b| b.len() as u64).sum::<u64>(); }
        }
    }
    let mut results = Vec::new();
    for path in paths {
        check_cancel(&cancelled)?;
        let unpack = task.join(format!("unpack-{}", uuid::Uuid::new_v4()));
        let operation = (|| {
            let source = Path::new(path); if !source.is_absolute() { return Err(fail("unsafePath")); }
            if fs::symlink_metadata(source).map_err(io)?.file_type().is_symlink() { return Err(fail("unsafePath")); }
            let mut excluded = rejected.to_vec();
            let scan_root = if source.is_file() && source.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) { excluded.extend(extract_zip(source, &unpack, &cancelled)?); unpack.as_path() } else if source.is_dir() { source } else { return Err(fail("unsupportedFile")); };
            let mut found = Vec::new(); let mut budget = MAX_FILES; let mut issues = Vec::new();
            if let Err(error) = discover(scan_root, 0, &mut budget, &mut found, &mut issues, &cancelled) { issues.push(invalid(path, error)); }
            check_cancel(&cancelled)?;
            for excluded_path in &excluded {
                if !found.iter().any(|source| excluded_path.starts_with(source)) { issues.push(invalid(&excluded_path.display().to_string(), fail("unsafePath"))); }
            }
            let has_issues = !issues.is_empty(); results.extend(issues);
            if found.is_empty() && !has_issues { return Err(fail("noSkills")); }
            for source in found {
                check_cancel(&cancelled)?;
                if staged_count >= 200 { return Err(fail("tooLarge")); }
                let id = uuid::Uuid::new_v4().to_string(); let stage = task.join(&id);
                let display = if scan_root == unpack { format!("{} / {}", path, source.strip_prefix(&unpack).unwrap().display()) } else { source.display().to_string() };
                let result = (|| {
                    if excluded.iter().any(|path| path.starts_with(&source) || source.starts_with(path)) { return Err(fail("unsafePath")); }
                    check_submodules(&source, scan_root)?;
                    write_snapshot(&source, &stage)?;
                    validate_skill_content(&stage, &cancelled)?;
                    let text = fs::read_to_string(stage.join("SKILL.md")).map_err(io)?;
                    let (name, description) = skill::skill_frontmatter_fields(&text);
                    let name = name.filter(|n| valid_name(n)).ok_or_else(|| fail("invalidSkill"))?;
                    // 共用复制逻辑校验 frontmatter 闭合与唯一名称。 / Reuse copy validation for closed frontmatter and a unique name.
                    renamed(&text, &name)?;
                    let metrics = skill::skill_package_metrics(&stage, &name, description.as_deref().unwrap_or_default())?;
                    if staged_bytes + metrics.skill_total_bytes > 256 * 1024 * 1024 { return Err(fail("tooLarge")); }
                    staged_bytes += metrics.skill_total_bytes;
                    staged_count += 1;
                    let checksum = skill::skill_package_checksum(&stage)?;
                    let status = library_status(home, &name, &checksum)?;
                    let replacement_checksum = replacement_checksum(home, &name)?;
                    Ok(Candidate { size_bytes: Some(metrics.skill_total_bytes), id: id.clone(), replacement_checksum, name, description: description.unwrap_or_default(), source: display.clone(), checksum, status, reason: None })
                })();
                match result { Ok(item) => { super::import_source::set(session, &item.id, super::import_source::ResourceSource { method: Some("local".into()), observed_path: Some(path.clone()), archive_path: (scan_root == unpack).then(|| source.strip_prefix(&unpack).unwrap().to_string_lossy().into()), repository: super::import_source::detect(&source, if scan_root == unpack { &unpack } else { source.ancestors().find(|p| p.join(".git").is_dir()).unwrap_or(scan_root) }), ..Default::default() }); results.push(item) }, Err(e) => { let _ = fs::remove_dir_all(stage); let mut item = invalid(&display, e); item.name = source.file_name().unwrap_or_default().to_string_lossy().into(); results.push(item); } }
            }
            Ok(())
        })();
        let _ = fs::remove_dir_all(unpack);
        if let Err(e) = operation { results.push(invalid(path, e)); }
    }
    Ok(results)
}
fn invalid(source: &str, error: AppError) -> Candidate { Candidate { size_bytes: None, id: uuid::Uuid::new_v4().to_string(), name: Path::new(source).file_name().unwrap_or_default().to_string_lossy().into(), description: String::new(), source: source.into(), checksum: String::new(), replacement_checksum: None, status: "invalid".into(), reason: Some(error.params.get("reason").and_then(|v| v.as_str()).unwrap_or(error.code).into()) } }
pub(crate) fn commit(home: &Path, request: &ImportRequest) -> Result<String, AppError> {
    if !valid_name(&request.name) || request.tags.len() > 100 || request.tags.iter().any(|t| t.len() > 128 || t.trim().is_empty()) { return Err(AppError::invalid_request()); }
    check_cancel(token(&request.session)?.as_ref())?;
    let source = candidate_path(home, &request.session, &request.candidate)?;
    if skill::skill_package_checksum(&source)? != request.checksum { return Err(fail("sourceChanged")); }
    let status = library_status(home, &request.name, &request.checksum)?;
    if let Some(expected) = &request.replacement_checksum {
        if replacement_checksum(home, &request.name)?.as_ref() != Some(expected) { return Err(fail("sourceChanged")); }
    } else if status != "ready" { return Ok(status); }
    let stage = guarded_library_path(home, &format!(".skill-import-{}", uuid::Uuid::new_v4()))?;
    let target = guarded_library_path(home, &format!("skills/{}", request.name))?;
    let operation = (|| {
        fs::create_dir_all(target.parent().unwrap()).map_err(io)?;
        write_snapshot(&source, &stage)?;
        let text = fs::read_to_string(stage.join("SKILL.md")).map_err(io)?;
        let (original_name, description) = skill::skill_frontmatter_fields(&text);
        if original_name.as_deref() != Some(&request.name) { fs::write(stage.join("SKILL.md"), renamed(&text, &request.name)?).map_err(io)?; }
        let description = description.unwrap_or_default();
        let mut meta = serde_json::json!({"schemaVersion":"1.0","resourceId":format!("skill/{}", request.name),"type":"skill","name":request.name,"description":description,"tags":request.tags,"importOrigin":"ageneat","createdAt":chrono::Utc::now().to_rfc3339(),"spec":{"resourceTotalChecksum":skill::skill_package_checksum(&stage)?},"metrics":skill::skill_package_metrics(&stage, &request.name, &description)?});
        if let Some(origin) = super::import_source::get(&request.session, &request.candidate) { meta["source"] = serde_json::to_value(origin).map_err(|_| fail("writeFailed"))?; }
        fs::write(stage.join("resource-meta.json"), serde_json::to_vec_pretty(&meta).map_err(|_| fail("writeFailed"))?).map_err(io)?;
        // 原子发布前再次排除目标，已有目录和软链接一律不覆盖。 / Recheck before atomic publish; never replace an existing directory or link.
        if let Some(expected) = &request.replacement_checksum {
            // 替换前复核旧内容，发布失败恢复原目录。 / Recheck old content and restore it if publication fails.
            if replacement_checksum(home, &request.name)?.as_ref() != Some(expected) { return Err(fail("sourceChanged")); }
            let backup = guarded_library_path(home, &format!(".skill-import-backup-{}", uuid::Uuid::new_v4()))?;
            fs::rename(&target, &backup).map_err(io)?;
            if let Err(error) = crate::platform::publish_directory(&stage, &target) {
                crate::platform::publish_directory(&backup, &target).map_err(io)?;
                return Err(io(error));
            }
            let _ = fs::remove_dir_all(backup);
        } else {
            if fs::symlink_metadata(&target).is_ok() { return Err(fail("resourceConflict")); }
            crate::platform::publish_directory(&stage, &target).map_err(io)?;
        }
        super::auto_import_ignore::clear(home, &format!("skill/{}", request.name))?;
        Ok("imported".into())
    })();
    let _ = fs::remove_dir_all(stage);
    if operation.as_ref().is_ok_and(|s| s == "imported") { let _ = fs::remove_dir_all(source); }
    operation
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture { home: PathBuf, session: String }
    impl Fixture {
        fn new() -> Self { let home = std::env::temp_dir().join(format!("ageneat-import-test-{}", uuid::Uuid::new_v4())); fs::create_dir_all(home.join(".ageneat/library/skills")).unwrap(); let session = begin(&home).unwrap(); Self { home, session } }
        fn source(&self, dir: &str, name: &str) -> PathBuf { let path = self.home.join(dir); fs::create_dir_all(path.join("scripts")).unwrap(); fs::write(path.join("SKILL.md"), format!("---\nname: {name}\ndescription: Test skill\n---\nBody\n")).unwrap(); fs::write(path.join("scripts/run.sh"), "echo test").unwrap(); path }
        fn prepare(&self, path: &Path) -> Vec<Candidate> { prepare(&self.home, &self.session, &[path.display().to_string()]).unwrap() }
        fn request(&self, item: &Candidate, name: &str) -> ImportRequest { ImportRequest { session: self.session.clone(), candidate: item.id.clone(), checksum: item.checksum.clone(), name: name.into(), tags: vec!["test".into()], replacement_checksum: None } }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = clear(&self.home, &self.session); let _ = fs::remove_dir_all(&self.home); } }
    #[test]
    fn isolates_bad_skills_and_unrelated_repository_content() {
        let f = Fixture::new();
        f.source("repo/good", "good"); f.source("repo/lfs", "lfs"); f.source("repo/module", "module");
        fs::write(f.home.join("repo/lfs/pointer"), "version https://git-lfs.github.com/spec/v1\noid sha256:abc").unwrap();
        fs::write(f.home.join("repo/unrelated-lfs"), "version https://git-lfs.github.com/spec/v1\n").unwrap();
        fs::write(f.home.join("repo/.gitmodules"), "[submodule \"dependency\"]\npath = module/vendor\n").unwrap();
        let rows = f.prepare(&f.home.join("repo"));
        assert_eq!(rows.iter().find(|r| r.name == "good").unwrap().status, "ready");
        assert_eq!(rows.iter().filter(|r| r.status == "invalid").count(), 2);
        assert!(rows.iter().any(|r| r.reason.as_deref() == Some("githubLfsUnsupported")));
        assert!(rows.iter().any(|r| r.reason.as_deref() == Some("githubSubmoduleUnsupported")));
    }
    #[test]
    #[cfg(unix)]
    fn discovery_isolates_links_and_keeps_healthy_siblings() {
        let f = Fixture::new(); let good = f.source("repo/good", "good");
        std::os::unix::fs::symlink(&good, f.home.join("repo/a-link")).unwrap();
        f.source("repo/bad", "bad");
        std::os::unix::fs::symlink(&good, f.home.join("repo/bad/external")).unwrap();
        let rows = f.prepare(&f.home.join("repo"));
        assert_eq!(rows.iter().filter(|r| r.status == "ready").count(), 1);
        assert_eq!(rows.iter().filter(|r| r.status == "invalid").count(), 2);
        assert_eq!(rows.iter().find(|r| r.status == "ready").unwrap().name, "good");
    }
    #[test]
    fn zip_rejects_only_skills_with_unsupported_entries() {
        let f = Fixture::new(); let zip_path = f.home.join("mixed.zip");
        let mut archive = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
        for name in ["good", "bad"] {
            archive.start_file(format!("{name}/SKILL.md"), zip::write::SimpleFileOptions::default()).unwrap();
            archive.write_all(format!("---\nname: {name}\ndescription: Test\n---\nBody").as_bytes()).unwrap();
        }
        archive.add_symlink("bad/escape", "../../outside", zip::write::SimpleFileOptions::default()).unwrap();
        archive.add_symlink("unrelated-link", "../outside", zip::write::SimpleFileOptions::default()).unwrap();
        archive.finish().unwrap();
        let rows = f.prepare(&zip_path);
        assert_eq!(rows.iter().filter(|r| r.status == "ready").count(), 1);
        assert_eq!(rows.iter().find(|r| r.status == "ready").unwrap().name, "good");
        assert_eq!(rows.iter().find(|r| r.name == "bad").unwrap().status, "invalid");
        assert!(!f.home.join("outside").exists());
    }
    #[test]
    fn repeated_candidates_can_be_released_without_accumulating_staging() {
        let f = Fixture::new(); let path = f.source("input/demo", "demo");
        let first = f.prepare(&path).remove(0);
        for _ in 0..205 {
            let next = f.prepare(&path).remove(0); assert_eq!(next.status, "ready");
            discard(&f.home, &f.session, &[next.id.clone()]).unwrap();
            discard(&f.home, &f.session, &[next.id.clone()]).unwrap();
            assert!(super::super::import_source::get(&f.session, &next.id).is_none());
        }
        assert!(candidate_path(&f.home, &f.session, &first.id).unwrap().exists());
        assert!(discard(&f.home, &f.session, &["../outside".into()]).is_err());
        assert_eq!(fs::read_dir(root(&f.home, &f.session).unwrap()).unwrap().count(), 1);
    }
    #[test]
    fn persists_native_provenance_and_replaces_it_as_a_whole() {
        let f=Fixture::new();let path=f.source("input/demo","demo");let first=f.prepare(&path).remove(0);
        super::super::import_source::set(&f.session,&first.id,super::super::import_source::ResourceSource {method:Some("github".into()),source_url:Some("https://github.com/o/r".into()),..Default::default()});
        commit(&f.home,&f.request(&first,"demo")).unwrap();
        fs::write(path.join("scripts/run.sh"),"changed").unwrap();let second=f.prepare(&path).remove(0);let mut request=f.request(&second,"demo");request.replacement_checksum=second.replacement_checksum.clone();commit(&f.home,&request).unwrap();
        let meta:serde_json::Value=serde_json::from_slice(&fs::read(f.home.join(".ageneat/library/skills/demo/resource-meta.json")).unwrap()).unwrap();
        assert_eq!(meta["source"]["method"],"local");assert!(meta["source"]["sourceUrl"].is_null());assert_eq!(meta["source"]["observedPath"],path.display().to_string());
        let catalog=super::super::library::read_library_at_home(&f.home).unwrap();assert_eq!(catalog.resources[0].source.as_ref().unwrap().method.as_deref(),Some("local"));
    }
    #[test]
    fn imports_copy_and_metadata_then_detects_duplicate() {
        let f = Fixture::new(); let source = f.source("input/demo", "demo"); let items = f.prepare(&source); assert_eq!(items[0].status, "ready");
        let expected_bytes = fs::metadata(source.join("SKILL.md")).unwrap().len() + fs::metadata(source.join("scripts/run.sh")).unwrap().len();
        assert_eq!(items[0].size_bytes, Some(expected_bytes));
        assert_eq!(serde_json::to_value(&items[0]).unwrap()["sizeBytes"], expected_bytes);
        fs::write(f.home.join(".ageneat/setting.json"), r#"{"autoImportIgnoredResources":["skill/demo","mcp/demo"]}"#).unwrap();
        assert_eq!(commit(&f.home, &f.request(&items[0], "demo")).unwrap(), "imported");
        assert_eq!(super::super::auto_import_ignore::read(&f.home).unwrap(), vec!["mcp/demo"]);
        assert!(source.join("SKILL.md").exists()); assert!(source.join("scripts/run.sh").exists());
        let catalog = super::super::library::read_library_at_home(&f.home).unwrap(); assert_eq!(catalog.resources[0].tags, vec!["test"]);
        assert_eq!(f.prepare(&source)[0].status, "alreadyInLibrary");
    }
    #[test]
    fn conflict_requires_rename_and_rechecks_before_commit() {
        let f = Fixture::new(); let source = f.source("input/demo", "demo"); let item = f.prepare(&source).remove(0);
        let other = f.source(".ageneat/library/skills/demo", "demo"); fs::write(other.join("scripts/run.sh"), "different").unwrap();
        assert_eq!(commit(&f.home, &f.request(&item, "demo")).unwrap(), "nameConflict");
        assert_eq!(commit(&f.home, &f.request(&item, "demo-copy")).unwrap(), "imported");
        assert!(fs::read_to_string(f.home.join(".ageneat/library/skills/demo-copy/SKILL.md")).unwrap().contains("name: demo-copy"));
        assert_eq!(fs::read_to_string(other.join("scripts/run.sh")).unwrap(), "different");
    }
    #[test]
    fn replacement_requires_unchanged_library_and_preserves_source() {
        let f = Fixture::new();
        let old = f.source(".ageneat/library/skills/demo", "demo");
        let source = f.source("input/demo", "demo");
        fs::write(source.join("scripts/run.sh"), "new version").unwrap();
        let item = f.prepare(&source).remove(0);
        assert_eq!(item.status, "nameConflict");
        let mut request = f.request(&item, "demo");
        request.replacement_checksum = item.replacement_checksum;
        fs::write(old.join("scripts/run.sh"), "changed meanwhile").unwrap();
        assert!(commit(&f.home, &request).is_err());
        assert_eq!(fs::read_to_string(old.join("scripts/run.sh")).unwrap(), "changed meanwhile");
        request.replacement_checksum = replacement_checksum(&f.home, "demo").unwrap();
        assert_eq!(commit(&f.home, &request).unwrap(), "imported");
        assert_eq!(fs::read_to_string(old.join("scripts/run.sh")).unwrap(), "new version");
        assert!(source.join("SKILL.md").exists());
    }
    #[test]
    fn discovers_multiple_skills_and_ignores_tool_directories() {
        let f = Fixture::new(); f.source("inputs/a", "a"); f.source("inputs/b", "b"); f.source("inputs/node_modules/c", "c");
        let items = f.prepare(&f.home.join("inputs")); assert_eq!(items.len(), 2);
    }
    #[test]
    fn rejects_invalid_changed_and_cancelled_candidates() {
        let f = Fixture::new(); let source = f.source("input/demo", "demo"); fs::write(source.join("SKILL.md"), "not a skill").unwrap(); assert_eq!(f.prepare(&source)[0].status, "invalid");
        f.source("input/demo", "demo"); let item = f.prepare(&source).remove(0); fs::write(candidate_path(&f.home, &f.session, &item.id).unwrap().join("scripts/run.sh"), "tampered").unwrap(); assert!(commit(&f.home, &f.request(&item, "demo")).is_err());
        cancel(&f.session).unwrap(); assert!(prepare(&f.home, &f.session, &[source.display().to_string()]).is_err());
        clear(&f.home, &f.session).unwrap(); assert!(!root(&f.home, &f.session).unwrap().exists()); assert!(source.exists());
    }
    fn zip_file(path: &Path, name: &str) { let mut archive = zip::ZipWriter::new(fs::File::create(path).unwrap()); archive.start_file(name, zip::write::SimpleFileOptions::default()).unwrap(); archive.write_all(b"---\nname: zipped\ndescription: Test\n---\nhello").unwrap(); archive.finish().unwrap(); }
    #[test]
    fn zip_import_and_traversal_rejection() {
        let f = Fixture::new(); let zip = f.home.join("skill.zip"); zip_file(&zip, "folder/SKILL.md"); assert_eq!(f.prepare(&zip)[0].status, "ready");
        let bad = f.home.join("bad.zip"); zip_file(&bad, "../escaped/SKILL.md"); assert_eq!(f.prepare(&bad)[0].status, "invalid"); assert!(!f.home.join("escaped").exists());
    }
    #[cfg(unix)]
    #[test]
    fn rejects_external_links_but_materializes_internal_links() {
        let f = Fixture::new(); let source = f.source("input/demo", "demo"); std::os::unix::fs::symlink("scripts/run.sh", source.join("run.sh")).unwrap(); assert_eq!(f.prepare(&source)[0].status, "ready");
        fs::write(f.home.join("private"), "secret").unwrap(); std::os::unix::fs::symlink(f.home.join("private"), source.join("outside")).unwrap(); assert_eq!(f.prepare(&source)[0].status, "invalid");
    }
}
