use super::{
    constants::MAX_TEXT_FILE_BYTES,
    filesystem::{replace_file_atomically, sha256},
    library::{guarded_library_path, read_resource, read_text},
    library_instruction::{InstructionDocument, SaveInstructionRequest},
};
use crate::errors::AppError;
use std::path::Path;

fn source(
    home: &Path,
    id: &str,
    path: &str,
) -> Result<(std::path::PathBuf, String, serde_json::Value, Vec<String>), AppError> {
    let relative = path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    let mut budget = 3 * MAX_TEXT_FILE_BYTES;
    let resource = read_resource(
        home,
        id,
        &serde_json::json!({"type":"mcp","path":relative}),
        &mut budget,
    )?;
    let path = guarded_library_path(home, &format!("{relative}/resource-meta.json"))?;
    let text = read_text(&path, &mut budget)?;
    let meta: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| AppError::precondition_failed())?;
    if !meta["spec"]["connection"].is_object() {
        return Err(AppError::precondition_failed());
    }
    Ok((path, text, meta, resource.tags))
}
pub(crate) fn read(home: &Path, id: &str, path: &str) -> Result<InstructionDocument, AppError> {
    let (_, text, meta, tags) = source(home, id, path)?;
    Ok(InstructionDocument { tools_catalog: read_catalog(home, path, &meta)?, name: None,
        description: meta["note"].as_str().map(str::to_owned),
        body: serde_json::to_string_pretty(&meta["spec"]["connection"])
            .map_err(|_| AppError::operation_failed())?,
        tags,
        checksum: sha256(text.as_bytes()),
    })
}
pub(crate) fn save(
    home: &Path,
    request: &SaveInstructionRequest,
) -> Result<InstructionDocument, AppError> {
    let (path, text, mut meta, _) = source(home, &request.resource_id, &request.path)?;
    // 只读资源允许维护 Library 备注，连接、标签及名称仍不可改。 / Readonly resources allow Library notes only; protect connection, tags and name.
    let note_only = request.description.is_some() && request.body.is_none() && request.tags.is_none() && request.name.is_none();
    if super::resource_policy::metadata_access(&meta) == "readOnly" && !note_only { return Err(AppError::precondition_failed().with_reason("readOnlyResource")); }
    if sha256(text.as_bytes()) != request.expected_checksum {
        return Err(AppError::precondition_failed());
    }
    // 仅编辑 Library 的连接对象，不改标识或已有 Agent/Project 配置。 / Edit only the Library connection, never identity or deployed configurations.
    if request.name.is_some() {
        return Err(AppError::invalid_request());
    }
    // 编辑器的备注字段写入独立 note，保留来源描述和连接参数。 / Store editor notes separately from source descriptions and connection data.
    if let Some(note) = &request.description { meta["note"] = serde_json::json!(super::library_note::normalize(note)?); }
    if let Some(body) = &request.body {
        let (inspection, connection) = super::library_mcp_import::parse(body)?;
        meta["spec"]["connection"] = connection;
        meta["transport"] = serde_json::json!(inspection.transport);
    }
    if let Some(tags) = &request.tags {
        let mut tags: Vec<_> = tags
            .iter()
            .map(|tag| tag.trim())
            .filter(|tag| !tag.is_empty())
            .collect();
        tags.sort();
        tags.dedup();
        meta["tags"] = serde_json::json!(tags);
    }
    let bytes = serde_json::to_vec_pretty(&meta).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES {
        return Err(AppError::invalid_request());
    }
    replace_file_atomically(&path, &bytes)?;
    read(home, &request.resource_id, &request.path)
}
// 副本只新增 Library 记录；不继承来源归属，也不改已有引用。 / Copies add Library records only; never inherit ownership or rewrite existing references.
pub(crate) fn copy(home: &Path, request: &super::library_skill_copy::SkillCopyRequest) -> Result<super::library_skill_copy::SkillCopyResult, AppError> {
    use std::fs;
    let fail = |reason: &str| AppError::precondition_failed().with_reason(reason);
    if !crate::platform::is_portable_file_name(&request.name) || !request.resource_id.starts_with("mcp/") || request.name.is_empty() || request.name.len() > 128
        || !request.name.split('-').all(|part| !part.is_empty() && part.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())) {
        return Err(AppError::invalid_request());
    }
    let (source_path, original, meta, tags) = source(home, &request.resource_id, &request.path)?;
    if super::resource_policy::metadata_access(&meta) == "readOnly" { return Err(fail("readOnlyResource")); }
    let id = format!("mcp/{}", request.name);
    let relative = format!("mcp/{}", request.name);
    let target = guarded_library_path(home, &relative)?;
    if fs::symlink_metadata(&target).is_ok() || super::library::read_library_at_home(home)?.resources.iter().any(|item| item.id == id || item.kind == "mcp" && item.name == request.name) {
        return Err(fail("resourceConflict"));
    }
    let mut copied = serde_json::json!({
        "schemaVersion": "1.0", "resourceId": id, "type": "mcp", "name": request.name,
        "tags": tags, "importOrigin": "ageneat", "createdAt": chrono::Utc::now().to_rfc3339(),
        "spec": meta["spec"]
    });
    if let Some(note) = meta.get("note") { copied["note"] = note.clone(); }
    if let Some(description) = meta.get("description") { copied["description"] = description.clone(); }
    let bytes = serde_json::to_vec_pretty(&copied).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let stage = guarded_library_path(home, &format!(".mcp-copy-{}", uuid::Uuid::new_v4()))?;
    let result = (|| {
        fs::create_dir(&stage).map_err(|_| fail("writeFailed"))?;
        fs::write(stage.join("resource-meta.json"), bytes).map_err(|_| fail("writeFailed"))?;
        let (current_path, current, _, _) = source(home, &request.resource_id, &request.path)?;
        if current_path != source_path || current != original { return Err(fail("sourceChanged")); }
        if guarded_library_path(home, &relative)? != target || fs::symlink_metadata(&target).is_ok() { return Err(fail("resourceConflict")); }
        crate::platform::publish_directory(&stage, &target).map_err(|_| fail("writeFailed"))?;
        Ok(super::library_skill_copy::SkillCopyResult { resource_id: id, path: format!("~/.ageneat/library/{relative}") })
    })();
    let _ = fs::remove_dir_all(&stage);
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn save_unwraps_single_server_and_rejects_invalid_without_writing() {
        let home = std::env::temp_dir().join(format!("mcp-save-config-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/mcp/demo");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("resource-meta.json");
        std::fs::write(&file, r#"{"resourceId":"mcp/demo","type":"mcp","name":"Demo","spec":{"connection":{"command":"old"}}}"#).unwrap();
        let path = "~/.ageneat/library/mcp/demo";
        for wrapper in ["mcpServers", "servers"] {
            let doc = read(&home, "mcp/demo", path).unwrap();
            let request = SaveInstructionRequest { resource_id: "mcp/demo".into(), path: path.into(), expected_checksum: doc.checksum, body: Some(serde_json::json!({wrapper:{"demo":{"type":"http","url":"https://example.test/mcp"}}}).to_string()), name: None, description: None, tags: None };
            let saved = save(&home, &request).unwrap();
            let body: serde_json::Value = serde_json::from_str(&saved.body).unwrap();
            assert_eq!(body["url"], "https://example.test/mcp");
            assert!(body.get(wrapper).is_none());
            let before = std::fs::read(&file).unwrap();
            let mut invalid = request;
            invalid.expected_checksum = saved.checksum;
            invalid.body = Some(r#"{"servers":{"a":{"command":"node"},"b":{"command":"node"}}}"#.into());
            assert!(save(&home, &invalid).is_err());
            assert_eq!(std::fs::read(&file).unwrap(), before);
        }
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn tools_catalog_validates_source_and_expires_after_connection_change() {
        let home = std::env::temp_dir().join(format!("mcp-tools-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/mcp/demo");
        std::fs::create_dir_all(&dir).unwrap();
        let meta = dir.join("resource-meta.json");
        std::fs::write(&meta, r#"{"resourceId":"mcp/demo","type":"mcp","name":"Demo","spec":{"connection":{"command":"old"}}}"#).unwrap();
        std::fs::write(dir.join("catalog.json"), r#"{"tools":[],"prompts":[{"name":"kept"}]}"#).unwrap();
        let path = "~/.ageneat/library/mcp/demo";
        let doc = read(&home, "mcp/demo", path).unwrap();
        assert!(doc.tools_catalog.is_none());
        let saved = save_tools(&home, SaveToolsRequest { resource_id: "mcp/demo".into(), path: path.into(), expected_checksum: doc.checksum.clone(), tools: vec![] }).unwrap();
        let catalog = saved.tools_catalog.unwrap();
        assert_eq!(catalog["tools"], serde_json::json!([]));
        assert!(catalog["fetchedAt"].is_string());
        assert_eq!(catalog["prompts"][0]["name"], "kept");
        let updated = save(&home, &SaveInstructionRequest { resource_id: "mcp/demo".into(), path: path.into(), expected_checksum: doc.checksum.clone(), body: Some(r#"{"command":"new"}"#.into()), name: None, description: None, tags: None }).unwrap();
        assert!(updated.tools_catalog.is_none());
        assert!(save_tools(&home, SaveToolsRequest { resource_id: "mcp/demo".into(), path: path.into(), expected_checksum: doc.checksum, tools: vec![] }).is_err());
        #[cfg(unix)] {
            std::fs::remove_file(dir.join("catalog.json")).unwrap();
            std::os::unix::fs::symlink(&meta, dir.join("catalog.json")).unwrap();
            assert!(save_tools(&home, SaveToolsRequest { resource_id: "mcp/demo".into(), path: path.into(), expected_checksum: updated.checksum, tools: vec![] }).is_err());
        }
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn readonly_mcp_allows_only_library_note_updates() {
        let home = std::env::temp_dir().join(format!("mcp-note-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/mcp/node-repl");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("resource-meta.json"), r#"{"resourceId":"mcp/node-repl","type":"mcp","name":"node_repl","source":{"discoveredBy":"codex"},"spec":{"connection":{"command":"node"}}}"#).unwrap();
        let path = "~/.ageneat/library/mcp/node-repl";
        let doc = read(&home, "mcp/node-repl", path).unwrap();
        let mut request = SaveInstructionRequest { resource_id: "mcp/node-repl".into(), path: path.into(), expected_checksum: doc.checksum, name: None, description: Some("备注".into()), body: None, tags: None };
        let saved = save(&home, &request).unwrap();
        assert_eq!(saved.description.as_deref(), Some("备注"));
        assert_eq!(saved.body, doc.body);
        request.expected_checksum = saved.checksum;
        request.body = Some("{}".into());
        assert!(save(&home, &request).is_err());
        request.body = None;
        request.tags = Some(vec![]);
        assert!(save(&home, &request).is_err());
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn copy_preserves_connection_rejects_readonly_and_never_overwrites() {
        let home = std::env::temp_dir().join(format!("mcp-copy-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/mcp/demo");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("resource-meta.json");
        let original = serde_json::json!({"resourceId":"mcp/demo","type":"mcp","name":"Demo","description":"Note","tags":["work"],"source":{"discoveredBy":"claude"},"archivedAt":"old","spec":{"connection":{"url":"https://example.test/mcp","headers":{"Authorization":"test-only"}}}});
        std::fs::write(&file, serde_json::to_vec(&original).unwrap()).unwrap();
        let bytes = std::fs::read(&file).unwrap();
        let mut request = super::super::library_skill_copy::SkillCopyRequest { resource_id:"mcp/demo".into(),path:"~/.ageneat/library/mcp/demo".into(),name:"demo-01".into() };
        let result = copy(&home, &request).unwrap();
        assert_eq!(result.resource_id, "mcp/demo-01");
        let copied: serde_json::Value = serde_json::from_slice(&std::fs::read(home.join(".ageneat/library/mcp/demo-01/resource-meta.json")).unwrap()).unwrap();
        assert_eq!(copied["spec"], original["spec"]);
        assert_eq!(copied["tags"], original["tags"]);
        assert_eq!(copied["description"], "Note");
        assert!(copied.get("source").is_none());
        assert!(copied.get("archivedAt").is_none());
        assert_eq!(std::fs::read(&file).unwrap(), bytes);
        assert_eq!(copy(&home, &request).err().unwrap().params["reason"], "resourceConflict");
        request.name = "../escape".into();
        assert!(copy(&home, &request).is_err());
        let mut protected = original.clone();
        protected["name"] = serde_json::json!("node_repl");
        protected["source"]["discoveredBy"] = serde_json::json!("codex");
        std::fs::write(&file, serde_json::to_vec(&protected).unwrap()).unwrap();
        request.name = "demo-02".into();
        assert_eq!(copy(&home, &request).err().unwrap().params["reason"], "readOnlyResource");
        assert!(!home.join(".ageneat/library/mcp/demo-02").exists());
        #[cfg(unix)] {
            std::fs::rename(&file, dir.join("original.json")).unwrap();
            std::os::unix::fs::symlink(dir.join("original.json"), &file).unwrap();
            assert!(copy(&home, &request).is_err());
        }
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn saves_connection_and_tags_preserving_metadata_and_rejects_invalid_writes() {
        let home = std::env::temp_dir().join(format!("mcp-editor-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/mcp/demo");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("resource-meta.json");
        std::fs::write(&file, r#"{"resourceId":"mcp/demo","type":"mcp","name":"Demo","description":"original","source":{"keep":true},"spec":{"connection":{"command":"old"}}}"#).unwrap();
        let path = "~/.ageneat/library/mcp/demo";
        let doc = read(&home, "mcp/demo", path).unwrap();
        assert!(!doc.body.contains("resourceId"));
        let mut request = SaveInstructionRequest { name: None,
            description: None,            resource_id: "mcp/demo".into(),
            path: path.into(),
            expected_checksum: doc.checksum,
            body: Some(r#"{"command":"new","env":{"EXAMPLE":"value"}}"#.into()),
            tags: None,
        };
        let updated = save(&home, &request).unwrap();
        assert!(updated.body.contains("new"));
        assert!(save(&home, &request).is_err());
        request.expected_checksum = updated.checksum.clone();
        let saved_bytes = std::fs::read(&file).unwrap();
        for body in ["{invalid", "[]", "null", "\"text\""] {
            request.body = Some(body.into());
            assert!(save(&home, &request).is_err());
            assert_eq!(std::fs::read(&file).unwrap(), saved_bytes);
        }
        request.body = None;
        request.tags = Some(vec!["coding".into()]);
        let tagged = save(&home, &request).unwrap();
        assert_eq!(tagged.body, updated.body);
        assert_eq!(tagged.tags, vec!["coding"]);
        assert!(save(&home, &request).is_err());
        request.expected_checksum = tagged.checksum;
        request.tags = None;
        request.description = Some(" 自定义备注 ".into());
        let noted = save(&home, &request).unwrap();
        assert_eq!(noted.description.as_deref(), Some("自定义备注"));
        assert_eq!(noted.body, updated.body);
        assert_eq!(noted.tags, vec!["coding"]);
        request.expected_checksum = noted.checksum;
        request.description = Some(String::new());
        assert_eq!(save(&home, &request).unwrap().description.as_deref(), Some(""));
        let meta: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(meta["description"], "original");
        assert_eq!(meta["source"]["keep"], true);
        assert_eq!(meta["spec"]["connection"]["command"], "new");
        request.path = "~/.ageneat/library/../outside".into();
        assert!(save(&home, &request).is_err());
        assert!(read(&home, "mcp/other", path).is_err());
        #[cfg(unix)]
        {
            let target = dir.join("original.json");
            std::fs::rename(&file, &target).unwrap();
            std::os::unix::fs::symlink(&target, &file).unwrap();
            assert!(read(&home, "mcp/demo", path).is_err());
        }
        std::fs::remove_dir_all(home).unwrap();
    }
}

fn read_catalog(home: &Path, path: &str, meta: &serde_json::Value) -> Result<Option<serde_json::Value>, AppError> {
    let relative = path.strip_prefix("~/.ageneat/library/").ok_or_else(AppError::path_out_of_bounds)?;
    let file = guarded_library_path(home, &format!("{relative}/catalog.json"))?;
    if !file.exists() { return Ok(None); }
    let mut budget = MAX_TEXT_FILE_BYTES;
    let value: serde_json::Value = serde_json::from_str(&read_text(&file, &mut budget)?).map_err(|_| AppError::precondition_failed())?;
    // 配置指纹只校验有效性，不保存解析后的凭证。 / Fingerprint validates freshness without persisting resolved credentials.
    let checksum = sha256(serde_json::to_string(&meta["spec"]["connection"]).unwrap().as_bytes());
    Ok((value["connectionChecksum"].as_str() == Some(&checksum) && value["fetchedAt"].is_string() && serde_json::from_value::<Vec<ToolSummary>>(value["tools"].clone()).is_ok()).then_some(value))
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SaveToolsRequest {
    resource_id: String, path: String, expected_checksum: String, tools: Vec<ToolSummary>,
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolSummary { name: String, size_bytes: u64, #[serde(skip_serializing_if = "Option::is_none")] description: Option<String> }
pub(crate) fn save_tools(home: &Path, request: SaveToolsRequest) -> Result<InstructionDocument, AppError> {
    let (_, text, meta, _) = source(home, &request.resource_id, &request.path)?;
    if sha256(text.as_bytes()) != request.expected_checksum { return Err(AppError::precondition_failed()); }
    if request.tools.len() > 10000 || request.tools.iter().any(|t| t.name.trim().is_empty()) { return Err(AppError::invalid_request()); }
    let relative = request.path.strip_prefix("~/.ageneat/library/").ok_or_else(AppError::path_out_of_bounds)?;
    let file = guarded_library_path(home, &format!("{relative}/catalog.json"))?;
    let mut budget = MAX_TEXT_FILE_BYTES;
    let mut catalog = if file.exists() { serde_json::from_str::<serde_json::Value>(&read_text(&file, &mut budget)?).map_err(|_| AppError::precondition_failed())? } else { serde_json::json!({}) };
    if !catalog.is_object() { return Err(AppError::precondition_failed()); }
    catalog["tools"] = serde_json::to_value(request.tools).map_err(|_| AppError::invalid_request())?;
    catalog["fetchedAt"] = serde_json::json!(chrono::Utc::now().to_rfc3339());
    catalog["connectionChecksum"] = serde_json::json!(sha256(serde_json::to_string(&meta["spec"]["connection"]).unwrap().as_bytes()));
    let bytes = serde_json::to_vec_pretty(&catalog).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    replace_file_atomically(&file, &bytes)?;
    read(home, &request.resource_id, &request.path)
}
