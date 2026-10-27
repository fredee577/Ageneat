use std::{collections::HashMap, fs, path::Path, sync::{Mutex, OnceLock}};
use crate::errors::AppError;
pub use crate::models::library::{ResourceSource, RepositorySource, RepositoryRef};
fn store() -> &'static Mutex<HashMap<String, HashMap<String, ResourceSource>>> { static STORE: OnceLock<Mutex<HashMap<String, HashMap<String, ResourceSource>>>> = OnceLock::new(); STORE.get_or_init(Default::default) }
pub fn set(session: &str, id: &str, value: ResourceSource) { store().lock().unwrap().entry(session.into()).or_default().insert(id.into(), value); }
pub fn get(session: &str, id: &str) -> Option<ResourceSource> { store().lock().unwrap().get(session)?.get(id).cloned() }
pub fn clear(session: &str) { store().lock().unwrap().remove(session); }
pub fn github_url(input: &str) -> Option<String> {
    let normalized = if let Some(path) = input.strip_prefix("git@github.com:") { format!("https://github.com/{path}") } else { input.to_owned() };
    let url = reqwest::Url::parse(&normalized).ok()?;
    if url.scheme() != "https" || url.host_str() != Some("github.com") || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() { return None; }
    let path = url.path().trim_matches('/').trim_end_matches(".git");
    if path.split('/').count() != 2 || !path.split('/').all(|v| !v.is_empty() && v != "." && v != ".." && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))) { return None; }
    Some(format!("https://github.com/{path}"))
}
fn text(path: &Path) -> Option<String> { let m = fs::symlink_metadata(path).ok()?; if !m.is_file() || m.len() > 1024 * 1024 { return None; } fs::read_to_string(path).ok() }
// 只读取归档内的 Git 数据，不执行不可信配置；检测值不声称文件与提交一致。 / Read Git data only; detected metadata does not verify working-tree contents.
pub fn detect(skill: &Path, boundary: &Path) -> Option<RepositorySource> {
    for root in skill.ancestors() {
        if !root.starts_with(boundary) { break; }
        let git = root.join(".git");
        if fs::symlink_metadata(&git).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            let config = text(&git.join("config"))?; let mut origin = false; let mut url = None;
            for line in config.lines().map(str::trim) { if line.starts_with('[') { origin = line == "[remote \"origin\"]"; } else if origin { if let Some((key, value)) = line.split_once('=') { if key.trim() == "url" { url = github_url(value.trim()); } } } }
            let head = text(&git.join("HEAD"))?; let head = head.trim();
            let sha = if let Some(reference) = head.strip_prefix("ref: ") {
                if !reference.starts_with("refs/") || reference.split('/').any(|p| p == ".." || p.is_empty()) || reference.contains('\\') { return None; }
                let file = git.join(reference); let canonical = fs::canonicalize(&file).ok();
                if canonical.as_ref().is_some_and(|p| p.starts_with(&git)) { text(&file).map(|s| s.trim().to_owned()) }
                else { text(&git.join("packed-refs")).and_then(|s| s.lines().find_map(|l| l.split_once(' ').filter(|(_, r)| *r == reference).map(|(sha,_)| sha.to_owned()))) }
            } else { Some(head.to_owned()) };
            return Some(RepositorySource { reference: head.strip_prefix("ref: refs/heads/").map(|name| RepositoryRef {kind:"branch".into(),name:name.into()}), provider: "github".into(), url: url?, path: skill.strip_prefix(root).ok()?.to_string_lossy().replace('\\', "/"), commit_sha: sha.filter(|s| s.len()==40 && s.bytes().all(|b| b.is_ascii_hexdigit())), verification: "detected".into() });
        }
    }
    None
}
pub fn validate_url(value: &str) -> Result<String, AppError> {
    let value = if value.split('/').count() == 2 && !value.contains(':') { format!("https://github.com/{value}") } else { value.to_owned() };
    let url = reqwest::Url::parse(&value).map_err(|_| AppError::invalid_request())?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() || !matches!(url.host_str(), Some("github.com" | "open.feishu.cn")) { return Err(AppError::invalid_request()); }
    Ok(value)
}

#[cfg(test)] mod tests {
    use super::*;
    #[test] fn detects_git_without_trusting_working_tree() {
        let root=std::env::temp_dir().join(format!("ageneat-source-test-{}",uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join(".git/refs/heads")).unwrap();fs::create_dir_all(root.join("skills/demo")).unwrap();
        fs::write(root.join(".git/config"), r#"[remote "origin"]
url = https://github.com/owner/repo.git
"#).unwrap();
        fs::write(root.join(".git/HEAD"),"ref: refs/heads/main").unwrap();fs::write(root.join(".git/refs/heads/main"),"a".repeat(40)).unwrap();
        let source=detect(&root.join("skills/demo"),&root).unwrap();assert_eq!(source.verification,"detected");assert_eq!(source.path,"skills/demo");assert_eq!(source.url,"https://github.com/owner/repo");
        assert!(github_url("https://token@github.com/owner/repo").is_none());
        fs::remove_dir_all(root).unwrap();
    }
}

pub fn remove(session: &str, id: &str) { if let Some(values) = store().lock().unwrap().get_mut(session) { values.remove(id); } }
