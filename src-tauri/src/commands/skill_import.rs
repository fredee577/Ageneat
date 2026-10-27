use crate::{errors::AppError, runtime::skill_import::{self, Candidate, ImportRequest}};
#[tauri::command]
pub async fn begin_skill_import() -> Result<String, AppError> { tauri::async_runtime::spawn_blocking(|| crate::runtime::with_write_lock(|| skill_import::begin(&crate::platform::current_user_home()?))).await.map_err(|_| AppError::operation_failed())? }
#[tauri::command]
pub async fn prepare_skill_import(session: String, paths: Vec<String>) -> Result<Vec<Candidate>, AppError> { tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| skill_import::prepare(&crate::platform::current_user_home()?, &session, &paths))).await.map_err(|_| AppError::operation_failed())? }
#[tauri::command]
pub async fn commit_skill_import(request: ImportRequest) -> Result<String, AppError> { tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| skill_import::commit(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())? }
#[tauri::command]
pub async fn clear_skill_import(session: String) -> Result<(), AppError> { tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| skill_import::clear(&crate::platform::current_user_home()?, &session))).await.map_err(|_| AppError::operation_failed())? }

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Connectivity { endpoint: String, connected: bool, milliseconds: u128, runtime_available: Option<bool> }
#[tauri::command]
pub async fn check_skill_import_connection(endpoint: String, request_id: String) -> Result<Connectivity, AppError> {
    uuid::Uuid::parse_str(&request_id).map_err(|_| AppError::invalid_request())?;
    let url = match endpoint.as_str() {
        "githubApi" => "https://api.github.com/rate_limit",
        "githubFiles" => "https://raw.githubusercontent.com/vercel-labs/skills/main/package.json",
        "npm" => "https://registry.npmjs.org/-/ping",
        _ => return Err(AppError::invalid_request()),
    };
    let cancelled = probe_token(&request_id)?;
    let runtime_available = if endpoint == "npm" { let resolver = crate::platform::PlatformCommandResolver::from_current_environment()?; Some(resolver.find_executable(&["node".into()])?.is_some() && resolver.find_executable(&["npx".into()])?.is_some()) } else { None };
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(5)).redirect(reqwest::redirect::Policy::limited(3)).user_agent("Ageneat").build().map_err(|_| AppError::operation_failed())?;
    let now = std::time::Instant::now();
    let request = client.head(url).send();
    let mut request = std::pin::pin!(request);
    let connected = loop {
        if cancelled.load(std::sync::atomic::Ordering::Relaxed) { break false; }
        match tokio::time::timeout(std::time::Duration::from_millis(100), request.as_mut()).await {
            Ok(response) => break response.is_ok_and(|r| r.status().is_success()),
            Err(_) => continue,
        }
    };
    if let Ok(mut probes) = probes().lock() { probes.remove(&request_id); }
    Ok(Connectivity { endpoint, connected, milliseconds: now.elapsed().as_millis(), runtime_available })
}

#[tauri::command]
pub fn cancel_skill_import(session: String) -> Result<(), AppError> { skill_import::cancel(&session) }

fn probes() -> &'static std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>> {
    static PROBES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>>> = std::sync::OnceLock::new();
    PROBES.get_or_init(Default::default)
}
fn probe_token(id: &str) -> Result<std::sync::Arc<std::sync::atomic::AtomicBool>, AppError> {
    Ok(probes().lock().map_err(|_| AppError::operation_failed())?.entry(id.into()).or_default().clone())
}
#[tauri::command]
pub fn cancel_skill_import_connection(request_id: String) -> Result<(), AppError> {
    uuid::Uuid::parse_str(&request_id).map_err(|_| AppError::invalid_request())?;
    if let Some(token) = probes().lock().map_err(|_| AppError::operation_failed())?.get(&request_id) { token.store(true, std::sync::atomic::Ordering::Relaxed); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_arbitrary_probe_endpoints() {
        let result = tauri::async_runtime::block_on(check_skill_import_connection("https://example.com".into(), uuid::Uuid::new_v4().to_string()));
        assert!(result.is_err());
    }
    #[test]
    #[ignore = "手动网络验证，不进入离线回归 / Manual network check, excluded from offline regression"]
    fn live_import_connectivity() {
        tauri::async_runtime::block_on(async {
            for endpoint in ["githubApi", "githubFiles", "npm"] {
                let result = check_skill_import_connection(endpoint.into(), uuid::Uuid::new_v4().to_string()).await.unwrap();
                println!("{} connected={} ms={} runtime={:?}", result.endpoint, result.connected, result.milliseconds, result.runtime_available);
                assert!(result.milliseconds < 6500);
            }
        });
    }
}
