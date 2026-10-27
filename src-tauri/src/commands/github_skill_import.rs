use std::{fs, future::Future, io::{Read, Write}, path::Path, process::{Command, Stdio}, sync::{atomic::{AtomicBool, Ordering}}, time::{Duration, Instant}};
use serde::Serialize;
use crate::{errors::AppError, runtime::skill_import::{self, Candidate}};
const MAX_BYTES: u64 = 64 * 1024 * 1024;
fn fail(reason: &str) -> AppError { AppError::precondition_failed().with_reason(reason) }
fn io(_: std::io::Error) -> AppError { fail("readWriteFailed") }
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress { downloaded_bytes: u64, total_bytes: Option<u64>, phase: &'static str, bytes_per_second: Option<u64> }
pub(super) fn emit(channel: &tauri::ipc::Channel<Progress>, phase: &'static str, bytes: u64, total: Option<u64>) { let _ = channel.send(Progress { downloaded_bytes: bytes, total_bytes: total, phase, bytes_per_second: None }); }
// 三秒滑动窗口平滑离散上报；半秒刷新，首次收到字节前不显示速率。 / Smooth sparse reports over three seconds; refresh twice per second, hide speed before data arrives.
struct TransferMeter { at: Instant, bytes: u64, speed: Option<u64>, samples: std::collections::VecDeque<(Instant, u64)>, last_growth: Option<Instant> }
impl TransferMeter {
    fn new() -> Self {
        let at = Instant::now();
        Self { at, bytes: 0, speed: None, samples: std::collections::VecDeque::from([(at, 0)]), last_growth: None }
    }
    fn sample(&mut self, bytes: u64, now: Instant) -> Option<u64> {
        if now.duration_since(self.at) >= Duration::from_millis(500) {
            let bytes = bytes.max(self.bytes);
            if bytes > self.bytes { self.last_growth = Some(now); }
            self.at = now; self.bytes = bytes;
            self.samples.push_back((now, bytes));
            while self.samples.len() > 2 && now.duration_since(self.samples[1].0) >= Duration::from_secs(3) { self.samples.pop_front(); }
            self.speed = self.last_growth.map(|last| {
                if now.duration_since(last) >= Duration::from_secs(3) { return 0; }
                let (start, previous) = self.samples.front().unwrap();
                (bytes.saturating_sub(*previous) as f64 / now.duration_since(*start).as_secs_f64()) as u64
            });
        }
        self.speed
    }
    fn emit(&mut self, channel: &tauri::ipc::Channel<Progress>, phase: &'static str, bytes: u64, total: Option<u64>) {
        let _ = channel.send(Progress { downloaded_bytes: bytes, total_bytes: total, phase, bytes_per_second: self.sample(bytes, Instant::now()) });
    }
}
fn repo_name(input: &str) -> Result<String, AppError> {
    let url = reqwest::Url::parse(input.trim()).map_err(|_| fail("invalidGithubUrl"))?;
    if url.scheme() != "https" || url.host_str() != Some("github.com") || !url.username().is_empty() || url.password().is_some() || url.port().is_some() || url.query().is_some() || url.fragment().is_some() { return Err(fail("invalidGithubUrl")); }
    let parts: Vec<_> = url.path().trim_matches('/').split('/').collect();
    if parts.len() != 2 { return Err(fail("invalidGithubUrl")); }
    let repo = parts[1].strip_suffix(".git").unwrap_or(parts[1]);
    if [parts[0], repo].iter().any(|p| p.is_empty() || *p == "." || *p == ".." || !p.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))) { return Err(fail("invalidGithubUrl")); }
    Ok(format!("{}/{repo}", parts[0]))
}
async fn cancellable<T>(future: impl Future<Output = Result<T, reqwest::Error>>, cancelled: &AtomicBool) -> Result<T, AppError> {
    let mut future = std::pin::pin!(future);
    loop {
        if cancelled.load(Ordering::Relaxed) { return Err(fail("cancelled")); }
        match tokio::time::timeout(Duration::from_millis(100), future.as_mut()).await {
            Ok(result) => return result.map_err(|e| fail(if e.is_timeout() { "networkTimeout" } else { "networkFailed" })),
            Err(_) => continue,
        }
    }
}

fn retryable(error: &AppError) -> bool {
    matches!(error.params.get("reason").and_then(|v| v.as_str()), Some("networkFailed" | "networkTimeout" | "githubServerError"))
}
fn clone_fallback_allowed(error: &AppError) -> bool {
    matches!(error.params.get("reason").and_then(|v| v.as_str()), Some("gitUnavailable" | "gitDownloadFailed" | "networkTimeout"))
}
// 克隆版本只取本地 HEAD；归档缺少 Git 元数据时不推测版本。 / Use local HEAD only; never infer an archive commit.
fn repository_source(repo: &str, target: &Path, from_zip: bool) -> crate::runtime::import_source::RepositorySource {
    let detected = if from_zip { None } else {
        fs::canonicalize(target).ok().and_then(|root| crate::runtime::import_source::detect(&root, &root))
    };
    let sha = detected.as_ref().and_then(|s| s.commit_sha.clone());
    crate::runtime::import_source::RepositorySource {
        reference: detected.and_then(|s| s.reference), provider: "github".into(),
        url: format!("https://github.com/{repo}"), path: String::new(),
        verification: if sha.is_some() { "verified" } else { "detected" }.into(), commit_sha: sha,
    }
}
async fn download_zip(repo: &str, target: &Path, flag: &AtomicBool, progress: &tauri::ipc::Channel<Progress>) -> Result<(), AppError> {
    emit(progress, "downloading", 0, None);
    let client = reqwest::Client::builder().user_agent("Ageneat").timeout(Duration::from_secs(180)).redirect(reqwest::redirect::Policy::none()).build().map_err(|_| fail("networkFailed"))?;
    let mut response = cancellable(client.get(format!("https://codeload.github.com/{repo}/zip/HEAD")).send(), flag).await?;
    if !response.status().is_success() { return Err(fail(match response.status().as_u16() { 403 | 429 => "githubRateLimit", 404 => "githubNotFound", 500..=599 => "githubServerError", _ => "githubDenied" })); }
    let total = response.content_length(); if total.is_some_and(|v| v > MAX_BYTES) { return Err(fail("tooLarge")); }
    let mut file = fs::File::create(target).map_err(io)?; let mut downloaded = 0; let mut meter = TransferMeter::new();
    loop {
        let request = cancellable(response.chunk(), flag); let mut request = std::pin::pin!(request);
        let chunk = loop {
            match tokio::time::timeout(Duration::from_millis(500), request.as_mut()).await {
                Ok(result) => break result?,
                Err(_) => meter.emit(progress, "downloading", downloaded, total),
            }
        };
        let Some(chunk) = chunk else { break; };
        downloaded += chunk.len() as u64; if downloaded > MAX_BYTES { return Err(fail("tooLarge")); }
        file.write_all(&chunk).map_err(io)?; meter.emit(progress, "downloading", downloaded, total);
    }
    Ok(())
}
fn git_bytes(line: &str) -> Option<u64> {
    let (_, rest) = line.split_once(", ")?; let mut words = rest.split_whitespace();
    let value: f64 = words.next()?.parse().ok()?;
    let factor = match words.next()? { "bytes" => 1., "KiB" => 1024., "MiB" => 1048576., "GiB" => 1073741824., _ => return None };
    Some((value * factor) as u64)
}
fn directory_size(path: &Path) -> std::io::Result<u64> {
    let mut size = 0; let mut stack = vec![path.to_path_buf()]; let mut count = 0;
    while let Some(dir) = stack.pop() { for entry in fs::read_dir(dir)? { let entry = entry?; count += 1; if count > 20000 { return Ok(MAX_BYTES + 1); } if entry.file_type()?.is_symlink() { continue; } let meta = entry.metadata()?; if meta.is_dir() { stack.push(entry.path()); } else { size += meta.len(); } if size > MAX_BYTES { return Ok(size); } } }
    Ok(size)
}
pub(super) fn stop_git(child: &mut std::process::Child) {
    #[cfg(unix)] unsafe { libc::kill(-(child.id() as i32), libc::SIGKILL); }
    let _ = child.kill(); let _ = child.wait();
}
fn clone_timed_out(total: Duration, idle: Duration) -> bool {
    total > Duration::from_secs(180) || idle > Duration::from_secs(20)
}
// 禁止交互、仓库钩子与自动 LFS 下载；失败进度独立计数。 / Disable prompts, hooks and automatic LFS downloads; reset fallback progress.
fn clone_repo(repo: &str, target: &Path, flag: &AtomicBool, progress: &tauri::ipc::Channel<Progress>) -> Result<(), AppError> {
    emit(progress, "cloning", 0, None);
    let hooks = target.parent().unwrap().join("empty-hooks"); fs::create_dir_all(&hooks).map_err(io)?;
    let mut command = Command::new("git");
    command.args(["-c", &format!("core.hooksPath={}", hooks.display()), "-c", "protocol.file.allow=never", "clone", "--depth", "1", "--single-branch", "--no-tags", "--progress", "--template=", "--", &format!("https://github.com/{repo}.git")]).arg(target)
        .env("GIT_TERMINAL_PROMPT", "0").env("GIT_LFS_SKIP_SMUDGE", "1").env("LC_ALL", "C").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(unix)] { use std::os::unix::process::CommandExt; command.process_group(0); }
    let mut child = command.spawn().map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { fail("gitUnavailable") } else { io(e) })?;
    let stderr = child.stderr.take().unwrap(); let (send, receive) = std::sync::mpsc::channel();
    let reader = std::thread::spawn(move || { let mut reader = std::io::BufReader::new(stderr); let mut byte = [0]; let mut line = Vec::new(); while reader.read(&mut byte).unwrap_or(0) != 0 { if byte[0] == b'\r' || byte[0] == b'\n' { let _ = send.send(String::from_utf8_lossy(&line).into_owned()); line.clear(); } else if line.len() < 4096 { line.push(byte[0]); } } });
    let started = Instant::now(); let mut error = None;
    let mut last_activity = started; let mut last_size = 0; let mut transferred = 0; let mut meter = TransferMeter::new();
    let result = loop {
        for line in receive.try_iter() { last_activity = Instant::now(); if let Some(bytes) = git_bytes(&line) { transferred = bytes; } }
        if meter.at.elapsed() >= Duration::from_millis(500) { meter.emit(progress, "cloning", transferred, None); }
        if flag.load(Ordering::Relaxed) { error = Some(fail("cancelled")); }
        if clone_timed_out(started.elapsed(), last_activity.elapsed()) { error = Some(fail("networkTimeout")); }
        if target.exists() { match directory_size(target) { Ok(size) if size > MAX_BYTES => error = Some(fail("tooLarge")), Ok(size) if size != last_size => { last_size = size; last_activity = Instant::now(); }, Err(e) if e.kind() != std::io::ErrorKind::NotFound => error = Some(fail("readWriteFailed")), _ => {} } }
        if let Some(error) = error.take() { stop_git(&mut child); break Err(error); }
        match child.try_wait() { Ok(Some(status)) => break if status.success() { Ok(()) } else { Err(fail("gitDownloadFailed")) }, Err(e) => { stop_git(&mut child); break Err(io(e)); }, _ => std::thread::sleep(Duration::from_millis(100)) }
    };
    let _ = reader.join(); result
}
// 两种传输共用本地校验，避免 Git 回退绕过 ZIP 的资源边界。 / Both transports share validation so Git cannot bypass ZIP limits.
pub(super) fn validate_repository(root: &Path, flag: &AtomicBool) -> Result<(), AppError> {
    let mut stack = vec![(root.to_path_buf(), 0)]; let mut bytes = 0; let mut count = 0;
    while let Some((dir, depth)) = stack.pop() {
        if flag.load(Ordering::Relaxed) { return Err(fail("cancelled")); }
        if depth > 32 { return Err(fail("tooLarge")); }
        for entry in fs::read_dir(dir).map_err(io)? {
            let entry = entry.map_err(io)?; let kind = entry.file_type().map_err(io)?;
            if kind.is_symlink() || (!kind.is_file() && !kind.is_dir()) { return Err(fail("unsafePath")); }
            if entry.file_name() == ".git" { continue; }
            count += 1; if count > 10000 { return Err(fail("tooLarge")); }
            if kind.is_dir() { stack.push((entry.path(), depth + 1)); continue; }
            if entry.file_name() == ".gitmodules" { return Err(fail("githubSubmoduleUnsupported")); }
            bytes += entry.metadata().map_err(io)?.len(); if bytes > MAX_BYTES { return Err(fail("tooLarge")); }
            let mut prefix = [0; 128]; let n = fs::File::open(entry.path()).map_err(io)?.read(&mut prefix).map_err(io)?;
            if prefix[..n].starts_with(b"version https://git-lfs.github.com/spec/v1") { return Err(fail("githubLfsUnsupported")); }
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn prepare_github_skills(session: String, url: String, progress: tauri::ipc::Channel<Progress>) -> Result<Vec<Candidate>, AppError> {
    let repo = repo_name(&url)?; let flag = skill_import::token(&session)?;
    let home = crate::platform::current_user_home()?; let root = skill_import::root(&home, &session)?;
    if !root.is_dir() { return Err(fail("unsafePath")); }
    let attempt = root.join(format!("github-{}", uuid::Uuid::new_v4())); fs::create_dir(&attempt).map_err(io)?;
    let target = attempt.join("repository");
    let clone_target = target.clone(); let clone_repo_name = repo.clone();
    let clone_flag = flag.clone(); let clone_progress = progress.clone();
    let cloned = tauri::async_runtime::spawn_blocking(move || clone_repo(&clone_repo_name, &clone_target, &clone_flag, &clone_progress))
        .await.map_err(|_| fail("operationFailed")).and_then(|result| result);
    let from_zip = match cloned {
        Ok(()) => false,
        Err(error) if clone_fallback_allowed(&error) => {
            let zip = attempt.join("repository.zip");
            if target.exists() { if let Err(error) = fs::remove_dir_all(&target) { let _ = fs::remove_dir_all(&attempt); return Err(io(error)); } }
            let mut result = download_zip(&repo, &zip, &flag, &progress).await;
            if result.as_ref().is_err_and(retryable) { result = download_zip(&repo, &zip, &flag, &progress).await; }
            if let Err(error) = result { let _ = fs::remove_dir_all(&attempt); return Err(error); }
            true
        }
        Err(error) => { let _ = fs::remove_dir_all(&attempt); return Err(error); }
    };
    let cleanup = attempt.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        if from_zip { emit(&progress, "extracting", 0, None); skill_import::extract_zip(&attempt.join("repository.zip"), &target, &flag)?; }
        let source = repository_source(&repo, &target, from_zip);
        emit(&progress, "checking", 0, None);
        validate_repository(&target, &flag)?;
        crate::runtime::with_write_lock(|| {
            let mut rows = skill_import::prepare(&home, &session, &[target.display().to_string()])?;
            for row in &mut rows {
                let relative = row.source.strip_prefix(&target.display().to_string()).unwrap_or("").trim_start_matches('/');
                let relative = if from_zip { relative.split_once('/').map(|(_,r)|r).unwrap_or("") } else { relative };
                super::super::runtime::import_source::set(&session,&row.id,crate::runtime::import_source::ResourceSource { method:Some("github".into()), repository:Some(crate::runtime::import_source::RepositorySource { path:relative.into(), ..source.clone() }),..Default::default() });
                row.source = format!("https://github.com/{repo} / {relative}");
            }
            Ok(rows)
        })
    }).await.map_err(|_| fail("operationFailed"));
    let _ = fs::remove_dir_all(cleanup); outcome?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "联网下载到隔离临时目录 / Live download in an isolated temporary directory"]
    fn live_repository_zip_and_clone() {
        let home = std::env::temp_dir().join(format!("ageneat-repository-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&home).unwrap();
        let session = skill_import::begin(&home).unwrap(); let flag = skill_import::token(&session).unwrap();
        let channel = tauri::ipc::Channel::new(|_| Ok(()));
        let zip = home.join("repo.zip"); let unpack = home.join("unpack");
        tauri::async_runtime::block_on(download_zip("anthropics/skills", &zip, &flag, &channel)).unwrap();
        skill_import::extract_zip(&zip, &unpack, &flag).unwrap();
        validate_repository(&unpack, &flag).unwrap();
        let rows = skill_import::prepare(&home, &session, &[unpack.display().to_string()]).unwrap();
        assert!(rows.len() > 1); assert!(rows.iter().any(|r| r.name == "pdf" && r.status == "ready"));
        assert!(!home.join(".ageneat/library/skills").exists());
        let clone = home.join("clone"); clone_repo("anthropics/skills", &clone, &flag, &channel).unwrap();
        let source = repository_source("anthropics/skills", &clone, false);
        assert_eq!(source.verification, "verified"); assert!(source.commit_sha.is_some());
        assert!(repository_source("anthropics/skills", &unpack, true).commit_sha.is_none());
        let count = Command::new("git").arg("-C").arg(&clone).args(["rev-list", "--count", "HEAD"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&count.stdout).trim(), "1");
        println!("ZIP scanned {} skills; shallow clone contains one commit", rows.len());
        skill_import::clear(&home, &session).unwrap(); fs::remove_dir_all(home).unwrap();
    }
    #[test] fn urls_and_fallback_policy() {
        assert_eq!(repo_name("https://github.com/o/r.git").unwrap(), "o/r");
        for url in ["http://github.com/o/r", "https://evil.com/o/r", "https://github.com/o/r/tree/main", "https://user@github.com/o/r"] { assert!(repo_name(url).is_err()); }
        for reason in ["githubRateLimit", "githubNotFound", "unsafePath", "tooLarge", "cancelled", "invalidZip", "readWriteFailed"] { assert!(!retryable(&fail(reason))); }
        for reason in ["networkTimeout", "networkFailed", "githubServerError"] { assert!(retryable(&fail(reason))); }
    }
    #[test] fn local_commit_and_archive_provenance() {
        let root = std::env::temp_dir().join(format!("ageneat-github-source-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
        fs::write(root.join(".git/config"), "[remote \"origin\"]\nurl = https://github.com/o/r.git\n").unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let sha = "a".repeat(40);
        fs::write(root.join(".git/refs/heads/main"), &sha).unwrap();
        let source = repository_source("o/r", &root, false);
        assert_eq!(source.commit_sha.as_deref(), Some(sha.as_str())); assert_eq!(source.verification, "verified");
        fs::remove_file(root.join(".git/refs/heads/main")).unwrap();
        fs::write(root.join(".git/packed-refs"), format!("{sha} refs/heads/main\n")).unwrap();
        assert_eq!(repository_source("o/r", &root, false).commit_sha, Some(sha.clone()));
        fs::write(root.join(".git/HEAD"), &sha).unwrap();
        assert_eq!(repository_source("o/r", &root, false).commit_sha, Some(sha));
        let archive = repository_source("o/r", &root, true);
        assert!(archive.commit_sha.is_none()); assert!(archive.reference.is_none()); assert_eq!(archive.verification, "detected");
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn clone_fallback_preserves_security_and_cancellation() {
        for reason in ["gitUnavailable", "gitDownloadFailed", "networkTimeout"] { assert!(clone_fallback_allowed(&fail(reason))); }
        for reason in ["cancelled", "unsafePath", "tooLarge", "readWriteFailed", "githubRateLimit"] { assert!(!clone_fallback_allowed(&fail(reason))); }
    }
    #[test] fn clone_timeout_limits_idle_and_total_time() {
        assert!(!clone_timed_out(Duration::from_secs(60), Duration::from_secs(5)));
        assert!(clone_timed_out(Duration::from_secs(21), Duration::from_secs(21)));
        assert!(clone_timed_out(Duration::from_secs(181), Duration::ZERO));
    }
    #[test] fn transfer_speed_smooths_sparse_reports_and_still_detects_stalls() {
        let mut meter = TransferMeter::new(); let start = meter.at;
        assert_eq!(meter.sample(0, start + Duration::from_millis(500)), None);
        assert_eq!(meter.sample(1024, start + Duration::from_secs(1)), Some(1024));
        assert_eq!(meter.sample(1024, start + Duration::from_millis(1500)), Some(682));
        assert_eq!(meter.sample(2048, start + Duration::from_secs(2)), Some(1024));
        assert!(meter.sample(2048, start + Duration::from_secs(3)).unwrap() > 0);
        assert!(meter.sample(2048, start + Duration::from_secs(4)).unwrap() > 0);
        assert_eq!(meter.sample(2048, start + Duration::from_secs(5)), Some(0));
        assert!(meter.sample(4096, start + Duration::from_secs(6)).unwrap() > 0);
        assert_eq!(TransferMeter::new().speed, None);
    }
    #[test] fn transfer_speed_window_drops_old_bursts_and_ignores_counter_regression() {
        let mut meter = TransferMeter::new(); let start = meter.at;
        for step in 1..=10 {
            assert_eq!(meter.sample(step * 1024, start + Duration::from_secs(step)), Some(1024));
        }
        assert!(meter.samples.len() <= 4);
        meter.sample(1, start + Duration::from_millis(10500));
        assert_eq!(meter.bytes, 10240);
    }
    #[test] fn parses_actual_git_bytes_without_inventing_total() { assert_eq!(git_bytes("Receiving objects:  30% (10/30), 1.20 MiB | 400 KiB/s"), Some(1258291)); assert_eq!(git_bytes("Resolving deltas: 100%"), None); }
    #[test] fn cancels_pending_request() { let result: Result<(), _> = tauri::async_runtime::block_on(cancellable(std::future::pending(), &AtomicBool::new(true))); assert!(result.is_err()); }
}
