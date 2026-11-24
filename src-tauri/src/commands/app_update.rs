use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

const REPOSITORY: &str = "fredee577/Ageneat";
const EVENT: &str = "app-update-progress";

#[derive(Default)]
pub struct UpdateState(pub Mutex<Option<Update>>, std::sync::atomic::AtomicU8);

struct UpdateAttempt<'a>(&'a std::sync::atomic::AtomicU8);
impl Drop for UpdateAttempt<'_> {
    fn drop(&mut self) { self.0.store(0, std::sync::atomic::Ordering::SeqCst); }
}

#[tauri::command]
pub fn cancel_app_update(state: State<'_, UpdateState>) -> bool {
    cancel_download(&state.1)
}
fn cancel_download(phase: &std::sync::atomic::AtomicU8) -> bool {
    phase.compare_exchange(1, 2, std::sync::atomic::Ordering::SeqCst, std::sync::atomic::Ordering::SeqCst).is_ok()
}
fn begin_install(phase: &std::sync::atomic::AtomicU8) -> Result<(), String> {
    phase.compare_exchange(1, 3, std::sync::atomic::Ordering::SeqCst, std::sync::atomic::Ordering::SeqCst).map(|_| ()).map_err(|_| "cancelled".into())
}

async fn wait_cancelled(state: &UpdateState) {
    while state.1.load(std::sync::atomic::Ordering::SeqCst) != 2 {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    notes: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    latest_version: String,
    latest_notes: String,
    update: Option<UpdateInfo>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    phase: &'static str,
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    body: Option<String>,
    assets: Vec<Asset>,
    draft: bool,
    prerelease: bool,
}
#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
}

fn private_token() -> Result<String, String> {
    // 凭证仅在后端读取，不随应用发布。 / Credentials stay in the backend and outside the bundle.
    if let Ok(value) = std::env::var("AGENEAT_UPDATE_TOKEN") {
        if !value.trim().is_empty() {
            return Ok(value.trim().to_owned());
        }
    }
    let home = crate::platform::current_user_home().map_err(|_| "credentialReadFailed")?;
    let path = home.join(".ageneat/secrets/update-token");
    for item in [
        home.join(".ageneat"),
        home.join(".ageneat/secrets"),
        path.clone(),
    ] {
        if fs::symlink_metadata(&item).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err("credentialReadFailed".into());
        }
    }
    let value = fs::read_to_string(path).map_err(|_| "authentication")?;
    if value.trim().is_empty() {
        return Err("authentication".into());
    }
    Ok(value.trim().into())
}

fn asset_url(id: u64) -> String {
    format!("https://api.github.com/repos/{REPOSITORY}/releases/assets/{id}")
}

fn is_asset_url(url: &str) -> bool {
    let prefix = format!("https://api.github.com/repos/{REPOSITORY}/releases/assets/");
    url.strip_prefix(&prefix)
        .is_some_and(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_digit()))
}

fn receipt_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|_| "storage")?;
    fs::create_dir_all(&dir).map_err(|_| "storage")?;
    let path = dir.join("pending-update.json");
    if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("storage".into());
    }
    Ok(path)
}

fn info(update: &Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version.clone(),
        notes: update.body.clone().unwrap_or_default(),
    }
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateCheck, String> {
    let mut pending = state.0.try_lock().map_err(|_| "busy")?;
    *pending = None;
    let token = private_token()?;
    let response = reqwest::Client::new()
        .get(format!(
            "https://api.github.com/repos/{REPOSITORY}/releases/latest"
        ))
        .header("User-Agent", "Ageneat-Updater")
        .bearer_auth(&token)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| "connection")?;
    match response.status().as_u16() {
        401 | 403 => return Err("authentication".into()),
        // 私有仓库无权限和没有 Release 都可能返回 404。 / A private repository denial and no release can both return 404.
        404 => return Err("releaseUnavailable".into()),
        200 => {}
        _ => return Err("connection".into()),
    }
    let release: Release = response.json().await.map_err(|_| "manifest")?;
    if release.draft || release.prerelease {
        return Err("releaseUnavailable".into());
    }
    // 最新版本独立于可安装更新，避免用当前版本代替查询结果。 / Latest release is independent of update availability.
    let latest_version = semver::Version::parse(release.tag_name.trim_start_matches('v'))
        .map_err(|_| "manifest")?.to_string();
    let latest_notes = release.body.clone().unwrap_or_default();
    let manifest = release
        .assets
        .iter()
        .find(|a| a.name == "latest.json")
        .ok_or("manifest")?;
    let updater = app
        .updater_builder()
        .endpoints(vec![asset_url(manifest.id)
            .parse()
            .map_err(|_| "manifest")?])
        .map_err(|_| "manifest")?
        .header("Authorization", format!("Bearer {token}"))
        .map_err(|_| "authentication")?
        .header("Accept", "application/octet-stream")
        .map_err(|_| "manifest")?
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "configuration")?;
    let Some(mut update) = updater.check().await.map_err(|_| "checkFailed")? else {
        return Ok(UpdateCheck { latest_version, latest_notes, update: None });
    };
    // 防止清单把带凭证的下载请求导向任意地址。 / Never send credentials to an arbitrary manifest URL.
    if !is_asset_url(update.download_url.as_str())
        || !release
            .assets
            .iter()
            .any(|a| asset_url(a.id) == update.download_url.as_str())
    {
        return Err("manifest".into());
    }
    update.timeout = Some(Duration::from_secs(1800));
    let result = info(&update);
    *pending = Some(update);
    Ok(UpdateCheck { latest_version, latest_notes, update: Some(result) })
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<(), String> {
    let pending = state.0.try_lock().map_err(|_| "busy")?;
    let mut update = pending.as_ref().ok_or("checkRequired")?.clone();
    update.headers.insert(
        "Authorization",
        format!("Bearer {}", private_token()?)
            .parse()
            .map_err(|_| "authentication")?,
    );
    if cfg!(debug_assertions) {
        return Err("developmentBuild".into());
    }
    state.1.store(1, std::sync::atomic::Ordering::SeqCst);
    let _attempt = UpdateAttempt(&state.1);
    let pause = crate::runtime::UpdateWritePause::begin()?;
    let deadline = std::time::Instant::now() + Duration::from_secs(30);
    while !pause.drained()? {
        if state.1.load(std::sync::atomic::Ordering::SeqCst) == 2 { return Err("cancelled".into()); }
        if std::time::Instant::now() >= deadline { return Err("writesBusy".into()); }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let mut downloaded = 0_u64;
    let mut last = std::time::Instant::now() - Duration::from_secs(1);
    let download = update
        .download(
            |length, total| {
                downloaded = downloaded.saturating_add(length as u64);
                if last.elapsed() >= Duration::from_millis(100) || total == Some(downloaded) {
                    let _ = app.emit(
                        EVENT,
                        Progress {
                            phase: "downloading",
                            downloaded,
                            total,
                        },
                    );
                    last = std::time::Instant::now();
                }
            },
            || {},
        );
    let bytes = tokio::select! {
        result = download => result.map_err(|_| "downloadFailed")?,
        _ = wait_cancelled(&state) => return Err("cancelled".into()),
    };
    // 取消与安装只允许一个胜出，安装开始后不可取消。 / Cancellation and installation are mutually exclusive.
    begin_install(&state.1)?;
    // download 已验签；重启后仅当版本匹配才展示日志。 / Download verifies the signature; show notes only after matching the installed version.
    let receipt = receipt_path(&app)?;
    crate::runtime::filesystem::replace_file_atomically_with_mode(
        &receipt,
        &serde_json::to_vec(&info(&update)).map_err(|_| "storage")?,
        Some(0o600),
    )
    .map_err(|_| "storage")?;
    let _ = app.emit(
        EVENT,
        Progress {
            phase: "installing",
            downloaded,
            total: Some(downloaded),
        },
    );
    let install = tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|_| "installFailed")?;
    if install.is_err() {
        let _ = fs::remove_file(receipt);
        return Err("installFailed".into());
    }
    let _ = app.emit(
        EVENT,
        Progress {
            phase: "restarting",
            downloaded,
            total: Some(downloaded),
        },
    );
    app.restart();
}

fn completed_receipt(bytes: &[u8], version: &str) -> Result<Option<UpdateInfo>, String> {
    let receipt: UpdateInfo = serde_json::from_slice(bytes).map_err(|_| "storage")?;
    Ok((receipt.version == version).then_some(receipt))
}

#[tauri::command]
pub fn read_completed_app_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let path = receipt_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    completed_receipt(
        &fs::read(path).map_err(|_| "storage")?,
        &app.package_info().version.to_string(),
    )
}

#[tauri::command]
pub fn dismiss_completed_app_update(app: AppHandle) -> Result<(), String> {
    let path = receipt_path(&app)?;
    if path.exists() {
        fs::remove_file(path).map_err(|_| "storage")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancel_and_install_are_mutually_exclusive() {
        let phase = std::sync::atomic::AtomicU8::new(1);
        assert!(cancel_download(&phase));
        assert!(begin_install(&phase).is_err());
        phase.store(1, std::sync::atomic::Ordering::SeqCst);
        assert!(begin_install(&phase).is_ok());
        assert!(!cancel_download(&phase));
        drop(UpdateAttempt(&phase));
        assert_eq!(phase.load(std::sync::atomic::Ordering::SeqCst), 0);
    }
    #[test]
    fn receipt_requires_successfully_installed_version() {
        let bytes = br#"{"version":"0.2.0","notes":"Changes"}"#;
        assert!(completed_receipt(bytes, "0.1.0").unwrap().is_none());
        assert_eq!(
            completed_receipt(bytes, "0.2.0").unwrap().unwrap().notes,
            "Changes"
        );
        assert!(completed_receipt(b"invalid", "0.2.0").is_err());
    }
    #[test]
    fn only_exact_repository_asset_urls_receive_credentials() {
        assert!(is_asset_url(&asset_url(123)));
        for url in [
            "https://evil.test/123",
            "https://api.github.com/repos/other/repo/releases/assets/123",
            "https://api.github.com/repos/fredee577/Ageneat/releases/assets/123?redirect=x",
            "https://api.github.com/repos/fredee577/Ageneat/releases/assets/",
        ] {
            assert!(!is_asset_url(url));
        }
    }
}
