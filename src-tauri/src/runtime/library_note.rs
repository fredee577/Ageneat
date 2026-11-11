use super::{constants::MAX_TEXT_FILE_BYTES, library::{guarded_library_path, read_resource, read_text}};
use crate::errors::AppError;
use std::path::Path;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SaveLibraryNoteRequest {
    pub resource_id: String,
    pub path: String,
    pub expected_note: String,
    pub note: String,
}
pub(crate) fn normalize(note: &str) -> Result<String, AppError> {
    let note = note.trim();
    if note.len() > 2000 || note.contains(['\r', '\n', '\0']) { return Err(AppError::invalid_request()); }
    Ok(note.to_owned())
}
pub(crate) fn save(home: &Path, request: &SaveLibraryNoteRequest) -> Result<String, AppError> {
    if !request.resource_id.starts_with("skill/") { return Err(AppError::invalid_request()); }
    let relative = request.path.strip_prefix("~/.ageneat/library/").ok_or_else(AppError::path_out_of_bounds)?;
    let mut budget = 3 * MAX_TEXT_FILE_BYTES;
    let resource = read_resource(home, &request.resource_id, &serde_json::json!({"type":"skill","path":relative}), &mut budget)?;
    if resource.access == "readOnly" || resource.note.as_deref().unwrap_or_default() != request.expected_note { return Err(AppError::precondition_failed()); }
    let note = normalize(&request.note)?;
    let path = guarded_library_path(home, &format!("{relative}/resource-meta.json"))?;
    let mut meta: serde_json::Value = serde_json::from_str(&read_text(&path, &mut budget)?).map_err(|_| AppError::precondition_failed())?;
    // 备注仅属于 Library，不改技能正文、原始描述或内容基线。 / Notes belong to Library; preserve skill content, descriptions and baselines.
    meta["note"] = serde_json::json!(note);
    let bytes = serde_json::to_vec_pretty(&meta).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    super::filesystem::replace_file_atomically(&path, &bytes)?;
    Ok(note)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn notes_preserve_skill_content_and_baselines() {
        let home = std::env::temp_dir().join(format!("ageneat-note-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library/skills/demo");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("SKILL.md"), "# Demo").unwrap();
        fs::write(root.join("resource-meta.json"), r#"{"resourceId":"skill/demo","type":"skill","description":"original","spec":{"resourceTotalChecksum":"baseline"}}"#).unwrap();
        let mut request = SaveLibraryNoteRequest { resource_id: "skill/demo".into(), path: "~/.ageneat/library/skills/demo".into(), expected_note: "".into(), note: "  自定义备注  ".into() };
        assert_eq!(save(&home, &request).unwrap(), "自定义备注");
        assert!(save(&home, &request).is_err());
        request.expected_note = "自定义备注".into();
        request.note.clear();
        assert_eq!(save(&home, &request).unwrap(), "");
        let meta: serde_json::Value = serde_json::from_slice(&fs::read(root.join("resource-meta.json")).unwrap()).unwrap();
        assert_eq!(meta["description"], "original");
        assert_eq!(meta["spec"]["resourceTotalChecksum"], "baseline");
        assert_eq!(fs::read_to_string(root.join("SKILL.md")).unwrap(), "# Demo");
        request.path = "~/.ageneat/library/../../outside".into();
        assert!(save(&home, &request).is_err());
        assert!(normalize("line\nbreak").is_err());
        assert!(normalize(&"a".repeat(2001)).is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
