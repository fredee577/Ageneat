use std::{fs, path::Path};

use serde_json::Value;

use crate::{
    errors::AppError,
    models::project_filters::ProjectListFilterSettings,
    platform::{current_platform, current_user_home},
    runtime::{filesystem::replace_file_atomically, initialization::setting_json},
};

const MAX_FILTER_STATES: usize = 64;
const MAX_FILTER_ID_LENGTH: usize = 120;

pub(crate) fn read() -> Result<ProjectListFilterSettings, AppError> {
    current_platform()?;
    read_at_home(&current_user_home()?)
}

pub(crate) fn save(
    settings: &ProjectListFilterSettings,
) -> Result<ProjectListFilterSettings, AppError> {
    current_platform()?;
    save_at_home(&current_user_home()?, settings)
}

pub(crate) fn read_at_home(home: &Path) -> Result<ProjectListFilterSettings, AppError> {
    let path = home.join(".ageneat/setting.json");
    let contents = match fs::read(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ProjectListFilterSettings::default())
        }
        Err(_) => return Err(AppError::operation_failed()),
    };
    let value = serde_json::from_slice::<Value>(&contents).unwrap_or(Value::Null);
    let states = value
        .get("projectListFilters")
        .and_then(|value| value.get("states"))
        .and_then(Value::as_object)
        .map(|states| {
            states
                .iter()
                .filter_map(|(id, enabled)| {
                    (is_valid_filter_id(id) && enabled.is_boolean())
                        .then(|| (id.clone(), enabled.as_bool().unwrap_or(false)))
                })
                .take(MAX_FILTER_STATES)
                .collect()
        })
        .unwrap_or_default();
    Ok(ProjectListFilterSettings { states })
}

pub(crate) fn save_at_home(
    home: &Path,
    settings: &ProjectListFilterSettings,
) -> Result<ProjectListFilterSettings, AppError> {
    if settings.states.len() > MAX_FILTER_STATES
        || settings.states.keys().any(|id| !is_valid_filter_id(id))
    {
        return Err(AppError::invalid_request());
    }
    let path = home.join(".ageneat/setting.json");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| AppError::operation_failed())?;
    }
    let mut value = match fs::read(&path) {
        Ok(contents) => {
            serde_json::from_slice::<Value>(&contents).map_err(|_| AppError::operation_failed())?
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            serde_json::from_str(&setting_json()).map_err(|_| AppError::operation_failed())?
        }
        Err(_) => return Err(AppError::operation_failed()),
    };
    let object = value
        .as_object_mut()
        .ok_or_else(AppError::operation_failed)?;
    object.insert(
        "projectListFilters".into(),
        serde_json::json!({ "schemaVersion": 1, "states": settings.states }),
    );
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(settings.clone())
}

fn is_valid_filter_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_FILTER_ID_LENGTH
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn preserves_other_settings_when_saving_filter_states() {
        let home =
            std::env::temp_dir().join(format!("ageneat-project-filter-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(
            home.join(".ageneat/setting.json"),
            r#"{"locale":"en-US","initialization":{"status":"done"}}"#,
        )
        .unwrap();
        let states = BTreeMap::from([("codexCli.desktopScratchPath".into(), true)]);
        save_at_home(&home, &ProjectListFilterSettings { states }).unwrap();
        let setting: Value =
            serde_json::from_slice(&fs::read(home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(setting["locale"], "en-US");
        assert_eq!(
            setting["projectListFilters"]["states"]["codexCli.desktopScratchPath"],
            true
        );
        assert_eq!(
            read_at_home(&home).unwrap().states["codexCli.desktopScratchPath"],
            true
        );
        fs::remove_dir_all(home).unwrap();
    }
}
