use crate::runtime::mcp_probe::{self, Handshake, Listing, ProbeError};

#[tauri::command]
pub async fn open_mcp_probe(config: serde_json::Value, allow_anonymous_tools: Option<bool>) -> Result<Handshake, ProbeError> {
    let (_, _, config) = crate::runtime::mcp_transport::parse_connection(config)
        .map_err(|_| ProbeError { code: "invalidConfig".into(), http_status: None })?;
    if allow_anonymous_tools.unwrap_or(false) {
        mcp_probe::open_mcp_tools_probe(config).await
    } else {
        mcp_probe::open_mcp_probe(config).await
    }
}

#[tauri::command]
pub async fn list_mcp_probe(session_id: String, kind: String) -> Result<Listing, ProbeError> {
    mcp_probe::list_mcp_probe(session_id, kind).await
}

#[tauri::command]
pub async fn close_mcp_probe(session_id: String) {
    mcp_probe::close_mcp_probe(session_id).await
}
