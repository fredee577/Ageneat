use std::{collections::BTreeSet, path::Path};
use serde_json::Value;
use crate::errors::AppError;

pub(crate) const PATH: &str = ".ageneat/setting.json";
pub(crate) fn read(home: &Path) -> Result<Vec<String>, AppError> {
    let path = super::project::guard(home, PATH)?;
    if !path.exists() { return Ok(vec![]); }
    let mut budget = super::constants::MAX_TEXT_FILE_BYTES;
    let value: Value = serde_json::from_str(&super::library::read_text(&path, &mut budget)?).map_err(|_| AppError::invalid_request())?;
    ids(&value)
}
fn ids(value: &Value) -> Result<Vec<String>, AppError> {
    match value.get("autoImportIgnoredResources") {
        None => Ok(vec![]),
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| AppError::invalid_request()),
    }
}
pub(crate) fn update(value: &mut Value, id: &str, ignored: bool) -> Result<(), AppError> {
    if !value.is_object() { return Err(AppError::invalid_request()); }
    let mut entries: BTreeSet<String> = ids(value)?.into_iter().collect();
    if ignored { entries.insert(id.into()); } else { entries.remove(id); }
    value["autoImportIgnoredResources"] = serde_json::json!(entries);
    Ok(())
}
// 手动重新入库只解除同一身份的忽略，不影响其他资源。 / Manual import clears only the same resource identity.
pub(crate) fn clear(home: &Path, id: &str) -> Result<(), AppError> {
    if !read(home)?.iter().any(|entry| entry == id) { return Ok(()); }
    let path = super::project::guard(home, PATH)?;
    let mut budget = super::constants::MAX_TEXT_FILE_BYTES;
    let mut value: Value = serde_json::from_str(&super::library::read_text(&path, &mut budget)?).map_err(|_| AppError::invalid_request())?;
    update(&mut value, id, false)?;
    super::filesystem::replace_file_atomically(&path, &serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_identity_and_manual_clear_preserve_other_settings() {
        let home = std::env::temp_dir().join(format!("ignore-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(home.join(".ageneat")).unwrap();
        let mut value = serde_json::json!({"keep":true});
        for id in ["skill/demo", "mcp/demo", "plugin/codex/demo"] { update(&mut value, id, true).unwrap(); }
        update(&mut value, "skill/demo", true).unwrap();
        std::fs::write(home.join(PATH), value.to_string()).unwrap();
        assert_eq!(read(&home).unwrap().len(), 3);
        clear(&home, "skill/demo").unwrap();
        assert_eq!(read(&home).unwrap(), vec!["mcp/demo", "plugin/codex/demo"]);
        let saved: Value = serde_json::from_slice(&std::fs::read(home.join(PATH)).unwrap()).unwrap();
        assert_eq!(saved["keep"], true);
        std::fs::remove_dir_all(home).unwrap();
    }
}
