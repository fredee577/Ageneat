use super::{constants::MAX_TEXT_FILE_BYTES, library::guarded_library_path, library_instruction::CreateInstructionRequest, mcp_transport::{ProbeConfig, transport_kind}};
use crate::errors::AppError;
use serde_json::{json, Value};
use std::{fs, path::Path};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Inspection { pub name: Option<String>, pub transport: String }

fn parse(body: &str) -> Result<(Inspection, Value), AppError> {
    if body.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let mut connection: Value = serde_json::from_str(body).map_err(|_| AppError::invalid_request())?;
    let mut name = None;
    if let Some(servers) = connection.get("mcpServers") {
        let entries = servers.as_object().ok_or_else(AppError::invalid_request)?;
        if entries.len() != 1 { return Err(AppError::invalid_request().with_reason("multipleMcpEntries")); }
        let (key, value) = entries.iter().next().unwrap();
        name = Some(key.clone());
        connection = value.clone();
    }
    let config: ProbeConfig = serde_json::from_value(connection.clone()).map_err(|_| AppError::invalid_request())?;
    let transport = transport_kind(&config).map_err(|_| AppError::invalid_request())?.to_owned();
    if let Some(url) = config.url {
        let url = reqwest::Url::parse(&url).map_err(|_| AppError::invalid_request())?;
        if !matches!(url.scheme(), "http" | "https") { return Err(AppError::invalid_request()); }
    }
    Ok((Inspection { name, transport }, connection))
}
pub(crate) fn inspect(body: &str) -> Result<Inspection, AppError> { parse(body).map(|(info, _)| info) }

pub(crate) fn create(home: &Path, request: &CreateInstructionRequest) -> Result<String, AppError> {
    let name = request.name.trim();
    if name.is_empty() || name.chars().count() > 100 || name.contains(['\r', '\n', '\0']) { return Err(AppError::invalid_request()); }
    let note = super::library_note::normalize(&request.description)?;
    let (info, connection) = parse(&request.body)?;
    let catalog = super::library::read_library_at_home(home)?;
    if catalog.resources.iter().any(|r| r.kind == "mcp" && r.name == name) { return Err(AppError::precondition_failed().with_reason("resourceConflict")); }
    let mut slug = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() { slug.push(c.to_ascii_lowercase()); }
        else if !slug.is_empty() && !slug.ends_with('-') { slug.push('-'); }
    }
    let base = slug.trim_end_matches('-');
    let base = if base.is_empty() { "mcp" } else { base };
    let mut index = if base == "mcp" { 1u32 } else { 0u32 };
    let (id, relative, target) = loop {
        let slug = if index == 0 { base.to_owned() } else { format!("{base}-{index:02}") };
        let id = format!("mcp/{slug}");
        let relative = format!("mcp/{slug}");
        let target = guarded_library_path(home, &relative)?;
        let occupied = match fs::symlink_metadata(&target) { Ok(_) => true, Err(e) if e.kind() == std::io::ErrorKind::NotFound => false, Err(_) => return Err(AppError::operation_failed()) };
        if !occupied && !catalog.resources.iter().any(|r| r.id == id) { break (id, relative, target); }
        index = index.checked_add(1).ok_or_else(AppError::operation_failed)?;
    };
    let mut tags: Vec<_> = request.tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect();
    if tags.iter().any(|t| t.contains(['\r', '\n', '\0'])) { return Err(AppError::invalid_request()); }
    tags.sort(); tags.dedup();
    let meta = json!({"schemaVersion":"1.0","resourceId":id,"type":"mcp","name":name,"note":note,"tags":tags,"transport":info.transport,"importOrigin":"ageneat","createdAt":chrono::Utc::now().to_rfc3339(),"spec":{"definitionChecksum":super::resource::json_checksum(&connection)?,"connection":connection}});
    let bytes = serde_json::to_vec_pretty(&meta).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let root = guarded_library_path(home, "mcp")?;
    fs::create_dir_all(&root).map_err(|_| AppError::operation_failed())?;
    let stage = guarded_library_path(home, &format!(".mcp-import-{}", uuid::Uuid::new_v4()))?;
    // 暂存完成后发布，失败不遗留半成品。 / Publish complete staging only; failures leave no partial entry.
    let result = (|| {
        fs::create_dir(&stage).map_err(|_| AppError::operation_failed())?;
        fs::write(stage.join("resource-meta.json"), bytes).map_err(|_| AppError::operation_failed())?;
        if guarded_library_path(home, &relative)? != target { return Err(AppError::path_out_of_bounds()); }
        crate::platform::publish_directory(&stage, &target).map_err(|_| AppError::operation_failed())?;
        Ok(id)
    })();
    let _ = fs::remove_dir_all(stage);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn classification_matches_probe_and_extracts_single_entry() {
        for (body, expected) in [
            (json!({"command":"npx","args":["example"]}), "stdio"),
            (json!({"url":"https://example.com/mcp"}), "http"),
            (json!({"type":"streamableHttp","url":"https://example.com/mcp"}), "streamableHttp"),
            (json!({"type":"sse","url":"https://example.com/sse"}), "sse"),
        ] {
            let (info, value) = parse(&body.to_string()).unwrap();
            assert_eq!(info.transport, expected);
            assert_eq!(value, body);
        }
        let (info, value) = parse(r#"{"mcpServers":{"example":{"command":"node"}}}"#).unwrap();
        assert_eq!(info.name.as_deref(), Some("example"));
        assert_eq!(value, json!({"command":"node"}));
        for invalid in ["{", "[]", "{}", r#"{"mcpServers":{"a":{},"b":{}}}"#, r#"{"command":"node","url":"https://example.com"}"#, r#"{"command":"node","headers":{"a":"b"}}"#, r#"{"url":"https://example.com","env":{"a":"b"}}"#, r#"{"url":"file:///tmp/test"}"#] {
            assert!(inspect(invalid).is_err(), "{invalid}");
        }
    }
    #[test]
    fn creates_metadata_without_execution_and_rejects_duplicates() {
        let home = std::env::temp_dir().join(format!("mcp-import-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat/library")).unwrap();
        let mut request = CreateInstructionRequest { name: "Example MCP".into(), description: " note ".into(), tags: vec!["work".into()], body: r#"{"mcpServers":{"example":{"command":"nonexistent-command","args":["test"]}}}"#.into() };
        let id = create(&home, &request).unwrap();
        assert_eq!(id, "mcp/example-mcp");
        let file = home.join(".ageneat/library/mcp/example-mcp/resource-meta.json");
        let original = fs::read(&file).unwrap();
        let meta: Value = serde_json::from_slice(&original).unwrap();
        assert_eq!(meta["note"], "note");
        assert_eq!(meta["transport"], "stdio");
        assert_eq!(meta["spec"]["connection"]["command"], "nonexistent-command");
        assert!(create(&home, &request).is_err());
        assert_eq!(fs::read(file).unwrap(), original);
        request.name = "中文".into();
        assert_eq!(create(&home, &request).unwrap(), "mcp/mcp-01");
        request.name = "第二个".into();
        assert_eq!(create(&home, &request).unwrap(), "mcp/mcp-02");
        assert_eq!(super::super::library::read_library_at_home(&home).unwrap().resources.len(), 3);
        fs::remove_dir_all(home).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn refuses_symlink_write_root() {
        let home = std::env::temp_dir().join(format!("mcp-import-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat/library")).unwrap();
        fs::create_dir_all(home.join("outside")).unwrap();
        std::os::unix::fs::symlink(home.join("outside"), home.join(".ageneat/library/mcp")).unwrap();
        let request = CreateInstructionRequest { name: "test".into(), description: "".into(), tags: vec![], body: r#"{"command":"node"}"#.into() };
        assert!(create(&home, &request).is_err());
        assert_eq!(fs::read_dir(home.join("outside")).unwrap().count(), 0);
        fs::remove_dir_all(home).unwrap();
    }
}
