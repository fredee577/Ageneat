use crate::runtime::mcp_probe::{self, Handshake, Listing, ProbeConfig, ProbeError};

#[tauri::command]
pub async fn open_mcp_probe(config: ProbeConfig) -> Result<Handshake, ProbeError> {
    mcp_probe::open_mcp_probe(config).await
}

#[tauri::command]
pub async fn list_mcp_probe(session_id: String, kind: String) -> Result<Listing, ProbeError> {
    mcp_probe::list_mcp_probe(session_id, kind).await
}

#[tauri::command]
pub async fn close_mcp_probe(session_id: String) {
    mcp_probe::close_mcp_probe(session_id).await
}
