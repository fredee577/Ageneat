use std::{fs, path::Path, process::{Command, Stdio}, sync::atomic::Ordering, time::{Duration, Instant}};
use crate::{errors::AppError, runtime::{skill_import::{self, Candidate}, import_source::{self, ResourceSource, RepositorySource}}};
use super::github_skill_import::{Progress, emit, stop_git, validate_repository};
fn fail(reason: &str) -> AppError { AppError::precondition_failed().with_reason(reason) }
fn parse(input: &str) -> Result<(String, Vec<String>), AppError> {
    if input.len() > 4096 || input.chars().any(|c| ";&|`$\n\r<>".contains(c)) { return Err(fail("invalidNpxCommand")); }
    let parts: Vec<_> = input.split_whitespace().collect();
    let parts = if parts.starts_with(&["npx", "skills", "add"]) { &parts[3..] } else { &parts[..] };
    let source = import_source::validate_url(parts.first().ok_or_else(|| fail("invalidNpxCommand"))?).map_err(|_| fail("invalidNpxCommand"))?;
    let mut names = Vec::new();
    if parts.len() > 1 {
        if parts[1] != "--skill" || parts.len() < 3 { return Err(fail("invalidNpxCommand")); }
        for name in &parts[2..] { if name.len()>128 || name.is_empty() || name.starts_with('-') || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) { return Err(fail("invalidNpxCommand")); } names.push(name.to_string()); }
    }
    Ok((source, names))
}
fn over_budget(root: &Path) -> bool {
    let mut stack=vec![root.to_path_buf()];let mut bytes=0u64;let mut count=0;
    while let Some(dir)=stack.pop() { let Ok(entries)=fs::read_dir(dir) else {continue}; for entry in entries.flatten() { count+=1;if count>50000{return true;} let Ok(kind)=entry.file_type() else {continue};if kind.is_symlink(){continue;} if kind.is_dir(){stack.push(entry.path());}else{bytes+=entry.metadata().map(|m|m.len()).unwrap_or(0);}if bytes>512*1024*1024{return true;} } }
    false
}
fn install(work: &Path, input: &str, session: &str, progress: &tauri::ipc::Channel<Progress>) -> Result<String, AppError> {
    let (source, names) = parse(input)?; let flag = skill_import::token(session)?;
    let resolver = crate::platform::PlatformCommandResolver::from_current_environment()?;
    let executable = resolver.find_executable(&["npx".into()])?.ok_or_else(|| fail("npxUnavailable"))?;
    for dir in ["home", "tmp", "cache", "config"] { fs::create_dir_all(work.join(dir)).map_err(|_| fail("readWriteFailed"))?; }
    let log = fs::File::create(work.join("download.log")).map_err(|_| fail("readWriteFailed"))?;
    // 固定包及安装参数；amp 是 CLI 的共享目录目标，不使用用户 Agent 配置。 / Pin package and arguments; amp selects the CLI shared-directory target, not user Agent configuration.
    let mut command = Command::new(&executable);
    command.args(["--yes", "skills@1.7.4", "add", &source, "--agent", "amp", "--yes", "--copy", "--skill"]);
    if names.is_empty() { command.arg("*"); } else { command.args(names); }
    let mut paths = vec![executable.parent().unwrap().to_path_buf()];
    if let Some(path) = std::env::var_os("PATH") { paths.extend(std::env::split_paths(&path)); }
    command.env("PATH",std::env::join_paths(paths).map_err(|_|fail("npxUnavailable"))?).env("npm_config_ignore_scripts","true");
    command.current_dir(work).env("HOME", work.join("home")).env("USERPROFILE",work.join("home")).env("XDG_CONFIG_HOME",work.join("config")).env("CODEX_HOME",work.join("home/codex")).env("TMPDIR",work.join("tmp")).env("TMP",work.join("tmp")).env("TEMP",work.join("tmp")).env("npm_config_cache",work.join("cache")).env("npm_config_userconfig",work.join("empty-npmrc")).env("DISABLE_TELEMETRY","1").env("DO_NOT_TRACK","1").env("CI","1").env("GIT_TERMINAL_PROMPT","0").env("GIT_LFS_SKIP_SMUDGE","1").stdin(Stdio::null()).stdout(log.try_clone().map_err(|_| fail("readWriteFailed"))?).stderr(log);
    #[cfg(unix)] { use std::os::unix::process::CommandExt; command.process_group(0); }
    emit(progress,"installing",0,None);
    let mut child = command.spawn().map_err(|_| fail("npxUnavailable"))?; let start = Instant::now();
    loop {
        if flag.load(Ordering::Relaxed) || start.elapsed()>Duration::from_secs(300) { stop_git(&mut child); return Err(fail(if flag.load(Ordering::Relaxed) { "cancelled" } else { "networkTimeout" })); }
        if over_budget(work) || fs::metadata(work.join("download.log")).is_ok_and(|m| m.len()>4*1024*1024) { stop_git(&mut child); return Err(fail("tooLarge")); }
        match child.try_wait() { Ok(Some(status)) => { if !status.success() { return Err(fail("npxDownloadFailed")); } break; }, Err(_) => { stop_git(&mut child); return Err(fail("npxDownloadFailed")); }, _ => std::thread::sleep(Duration::from_millis(100)) }
    }
    Ok(source)
}
#[tauri::command]
pub async fn prepare_npx_skills(session: String, input: String, progress: tauri::ipc::Channel<Progress>) -> Result<Vec<Candidate>, AppError> {
    parse(&input)?;
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?; let task = skill_import::root(&home,&session)?;
        let work = task.join(format!("npx-{}",uuid::Uuid::new_v4())); fs::create_dir(&work).map_err(|_| fail("readWriteFailed"))?;
        let result = (|| {
            let source = install(&work,&input,&session,&progress)?;
            let output = work.join(".agents/skills");
            // CLI 输出仍视为不可信输入，入库前重复校验。 / Treat CLI output as untrusted and validate before staging.
            validate_repository(&output,skill_import::token(&session)?.as_ref())?;
            emit(&progress,"checking",0,None);
            let lock: serde_json::Value = fs::read(work.join("skills-lock.json")).ok().filter(|v| v.len()<1024*1024).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
            crate::runtime::with_write_lock(|| {
                let mut rows = skill_import::prepare(&home,&session,&[output.display().to_string()])?;
                for row in &mut rows {
                    let entry = &lock["skills"][&row.name];
                    let repository = import_source::github_url(&source).and_then(|url| entry["skillPath"].as_str().filter(|p| !p.starts_with('/') && !p.split('/').any(|v|v=="..") && !p.contains('\\')).map(|path| RepositorySource { reference:None, provider:"github".into(),url,path:path.trim_end_matches("/SKILL.md").trim_end_matches("SKILL.md").into(),commit_sha:None,verification:"detected".into() }));
                    import_source::set(&session,&row.id,ResourceSource { method:Some("npx".into()),source_url:Some(source.clone()),skill_name:Some(row.name.clone()),repository,..Default::default() });
                    row.source = source.clone();
                }
                Ok(rows)
            })
        })();
        if result.is_err() { let _=fs::copy(work.join("download.log"),task.join("npx-error.log")); }
        let _ = fs::remove_dir_all(work); result
    }).await.map_err(|_| fail("operationFailed"))?
}
#[cfg(test)] mod tests { use super::*;
    #[test]
    #[ignore = "联网验证 CLI 隔离输出 / Live CLI isolated-output verification"]
    fn live_npx_sources() {
        let home = std::env::temp_dir().join(format!("ageneat-npx-test-{}",uuid::Uuid::new_v4())); fs::create_dir_all(&home).unwrap();
        let session=skill_import::begin(&home).unwrap(); let channel=tauri::ipc::Channel::new(|_|Ok(()));
        for (index,input) in ["npx skills add https://github.com/anthropics/skills --skill pdf docx", "npx skills add https://open.feishu.cn/lark-cli/skills/regular --skill lark-approval"].iter().enumerate() {
            let work=home.join(format!("case-{index}")); fs::create_dir(&work).unwrap();
            let result=install(&work,input,&session,&channel);
            if let Err(error)=&result { println!("CLI failed: {error:?}"); }
            result.unwrap();
            let output=work.join(".agents/skills"); validate_repository(&output,skill_import::token(&session).unwrap().as_ref()).unwrap();
            let rows=skill_import::prepare(&home,&session,&[output.display().to_string()]).unwrap();
            assert_eq!(rows.len(),if index==0 {2} else {1}); assert!(rows.iter().all(|r|r.status=="ready"));
            assert!(!home.join(".ageneat/library/skills").exists());
            println!("npx case {index}: {} ready skills in isolated directory",rows.len());
        }
        skill_import::clear(&home,&session).unwrap();fs::remove_dir_all(home).unwrap();
    }
    #[test] fn command_scope_is_not_user_controlled() {
        assert_eq!(parse("npx skills add anthropics/skills --skill pdf").unwrap().1,vec!["pdf"]);
        for bad in ["npx skills add o/r --global","npx skills add o/r --agent claude","npx evil add o/r","https://user:pass@github.com/o/r","o/r; echo bad","https://evil.example/a","o/r --skill ../bad"] { assert!(parse(bad).is_err(),"{bad}"); }
    }
}
