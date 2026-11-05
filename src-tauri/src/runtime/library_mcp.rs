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
    Ok(InstructionDocument { name: None,
        description: None,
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
    if super::resource_policy::metadata_access(&meta) == "readOnly" { return Err(AppError::precondition_failed().with_reason("readOnlyResource")); }
    if sha256(text.as_bytes()) != request.expected_checksum {
        return Err(AppError::precondition_failed());
    }
    // MCP 配置只读；仅允许更新标签。 / MCP configuration is read-only; only tags may change.
    if request.name.is_some() || request.body.is_some() || request.description.is_some() {
        return Err(AppError::invalid_request());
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
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saves_connection_and_tags_preserving_metadata_and_rejects_invalid_writes() {
        let home = std::env::temp_dir().join(format!("mcp-editor-{}", uuid::Uuid::new_v4()));
        let dir = home.join(".ageneat/library/mcp/demo");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("resource-meta.json");
        std::fs::write(&file, r#"{"resourceId":"mcp/demo","type":"mcp","name":"Demo","source":{"keep":true},"spec":{"connection":{"command":"old"}}}"#).unwrap();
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
        assert!(save(&home, &request).is_err());
        assert_eq!(read(&home, "mcp/demo", path).unwrap().body, doc.body);
        request.body = None;
        request.tags = Some(vec!["coding".into()]);
        let tagged = save(&home, &request).unwrap();
        assert_eq!(tagged.body, doc.body);
        assert_eq!(tagged.tags, vec!["coding"]);
        assert!(save(&home, &request).is_err());
        let meta: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(meta["source"]["keep"], true);
        assert_eq!(meta["spec"]["connection"]["command"], "old");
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
