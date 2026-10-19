use super::{
    constants::MAX_TEXT_FILE_BYTES,
    library::{guarded_library_path, read_resource, read_text},
};
use crate::errors::AppError;
use std::path::Path;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveLibraryTagsRequest {
    pub resource_id: String,
    pub path: String,
    pub expected_tags: Vec<String>,
    pub tags: Vec<String>,
}

pub(crate) fn save(home: &Path, request: &SaveLibraryTagsRequest) -> Result<Vec<String>, AppError> {
    let relative = request
        .path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::path_out_of_bounds)?;
    let kind = request
        .resource_id
        .split('/')
        .next()
        .filter(|kind| matches!(*kind, "skill" | "plugin"))
        .ok_or_else(AppError::invalid_request)?;
    let mut budget = 3 * MAX_TEXT_FILE_BYTES;
    let current = read_resource(
        home,
        &request.resource_id,
        &serde_json::json!({"type":kind, "path":relative}),
        &mut budget,
    )?;
    if current.access == "readOnly" { return Err(AppError::precondition_failed().with_reason("readOnlyResource")); }
    let normalize = |values: &[String]| {
        let mut tags: Vec<String> = values
            .iter()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
            .collect();
        tags.sort();
        tags.dedup();
        tags
    };
    if current.tags != normalize(&request.expected_tags) {
        return Err(AppError::precondition_failed());
    }
    let tags = normalize(&request.tags);
    let path = guarded_library_path(home, &format!("{relative}/resource-meta.json"))?;
    let mut meta: serde_json::Value = serde_json::from_str(&read_text(&path, &mut budget)?)
        .map_err(|_| AppError::precondition_failed())?;
    meta["tags"] = serde_json::json!(tags);
    let bytes = serde_json::to_vec_pretty(&meta).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES {
        return Err(AppError::invalid_request());
    }
    super::filesystem::replace_file_atomically(&path, &bytes)?;
    Ok(tags)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn saves_tags_without_changing_skill_and_rejects_stale_or_unsafe_requests() {
        let home = std::env::temp_dir().join(format!("ageneat-tags-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library/skills/demo");
        fs::create_dir_all(&root).unwrap();
        let content = "---\nname: demo\ntags: [doc]\n---\n# Demo\n";
        fs::write(root.join("SKILL.md"), content).unwrap();
        fs::write(root.join("resource-meta.json"), r#"{"resourceId":"skill/demo","type":"skill","description":"keep","spec":{"resourceTotalChecksum":"keep"}}"#).unwrap();
        let mut request = SaveLibraryTagsRequest {
            resource_id: "skill/demo".into(),
            path: "~/.ageneat/library/skills/demo".into(),
            expected_tags: vec!["doc".into()],
            tags: vec![" coding ".into(), "coding".into(), "".into()],
        };
        assert_eq!(save(&home, &request).unwrap(), vec!["coding"]);
        assert!(save(&home, &request).is_err());
        request.expected_tags = vec!["coding".into()];
        request.tags.clear();
        assert!(save(&home, &request).unwrap().is_empty());
        request.expected_tags.clear();
        assert!(save(&home, &request).unwrap().is_empty());
        let meta: serde_json::Value =
            serde_json::from_slice(&fs::read(root.join("resource-meta.json")).unwrap()).unwrap();
        assert_eq!(meta["description"], "keep");
        assert_eq!(meta["spec"]["resourceTotalChecksum"], "keep");
        assert_eq!(fs::read_to_string(root.join("SKILL.md")).unwrap(), content);
        request.path = "~/.ageneat/library/skills/../../outside".into();
        assert!(save(&home, &request).is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
