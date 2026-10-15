use super::{constants::MAX_TEXT_FILE_BYTES, filesystem::replace_file_atomically};
use crate::errors::AppError;
use std::{fs, io::Read, path::Path};

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preferences {
    pub locale: String,
    pub cli_version_frequency: String,
    pub terminal_id: String,
    pub skill_write_mode: String,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            locale: "en-US".into(),
            cli_version_frequency: "daily".into(),
            terminal_id: "system".into(),
            skill_write_mode: "copy".into(),
        }
    }
}
fn validate(value: &Preferences) -> Result<(), AppError> {
    if !["en-US", "zh-CN"].contains(&value.locale.as_str())
        || !["daily", "weekly", "never"].contains(&value.cli_version_frequency.as_str())
        || value.terminal_id != "system"
        || !["copy", "symlink"].contains(&value.skill_write_mode.as_str())
    {
        return Err(AppError::invalid_request());
    }
    Ok(())
}
fn document(home: &Path) -> Result<(std::path::PathBuf, serde_json::Value), AppError> {
    let root = home.join(".ageneat");
    let path = root.join("setting.json");
    for item in [&root, &path] {
        match fs::symlink_metadata(item) {
            Ok(meta) if meta.file_type().is_symlink() => return Err(AppError::path_out_of_bounds()),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(AppError::operation_failed()),
        }
    }
    let value = match fs::File::open(&path) {
        Ok(file) => {
            if !file
                .metadata()
                .map_err(|_| AppError::operation_failed())?
                .is_file()
            {
                return Err(AppError::invalid_request());
            }
            let mut bytes = Vec::new();
            file.take(MAX_TEXT_FILE_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| AppError::operation_failed())?;
            if bytes.len() as u64 > MAX_TEXT_FILE_BYTES {
                return Err(AppError::invalid_request());
            }
            serde_json::from_slice(&bytes).map_err(|_| AppError::invalid_request())?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            serde_json::from_str(&super::initialization::setting_json())
                .map_err(|_| AppError::operation_failed())?
        }
        Err(_) => return Err(AppError::operation_failed()),
    };
    Ok((path, value))
}
pub(crate) fn read(home: &Path) -> Result<Preferences, AppError> {
    let (_, value) = document(home)?;
    let mut stored = value.get("preferences").cloned().unwrap_or(
        serde_json::to_value(Preferences::default()).map_err(|_| AppError::operation_failed())?,
    );
    // 语言沿用顶层 locale，避免两处配置产生分歧。 / Keep locale at the existing root key to avoid conflicting values.
    stored
        .as_object_mut()
        .ok_or_else(AppError::invalid_request)?
        .insert(
            "locale".into(),
            value
                .get("locale")
                .cloned()
                .unwrap_or(serde_json::json!("en-US")),
        );
    let preferences: Preferences =
        serde_json::from_value(stored).map_err(|_| AppError::invalid_request())?;
    validate(&preferences)?;
    Ok(preferences)
}
pub(crate) fn save(home: &Path, preferences: &Preferences) -> Result<Preferences, AppError> {
    validate(preferences)?;
    let (path, mut value) = document(home)?;
    let mut stored = serde_json::to_value(preferences).map_err(|_| AppError::operation_failed())?;
    stored
        .as_object_mut()
        .ok_or_else(AppError::invalid_request)?
        .remove("locale");
    let object = value
        .as_object_mut()
        .ok_or_else(AppError::invalid_request)?;
    object.insert("preferences".into(), stored);
    object.insert("locale".into(), serde_json::json!(preferences.locale));
    let bytes = serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES {
        return Err(AppError::invalid_request());
    }
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| AppError::operation_failed())?;
    replace_file_atomically(&path, &bytes)?;
    Ok(preferences.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persists_preferences_without_replacing_other_settings() {
        let home = std::env::temp_dir().join(format!("preferences-{}", uuid::Uuid::new_v4()));
        assert_eq!(read(&home).unwrap(), Preferences::default());
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(
            home.join(".ageneat/setting.json"),
            r#"{"window":{"width":1200},"locale":"en-US"}"#,
        )
        .unwrap();
        let preferences = Preferences {
            locale: "zh-CN".into(),
            cli_version_frequency: "weekly".into(),
            terminal_id: "system".into(),
            skill_write_mode: "symlink".into(),
        };
        save(&home, &preferences).unwrap();
        assert_eq!(read(&home).unwrap(), preferences);
        let value: serde_json::Value =
            serde_json::from_slice(&fs::read(home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(value["window"]["width"], 1200);
        assert_eq!(value["locale"], "zh-CN");
        assert!(value["preferences"].get("locale").is_none());
        assert!(save(
            &home,
            &Preferences {
                locale: "invalid".into(),
                ..preferences.clone()
            }
        )
        .is_err());
        assert!(save(
            &home,
            &Preferences {
                terminal_id: "arbitrary".into(),
                ..preferences
            }
        )
        .is_err());
        fs::write(home.join(".ageneat/setting.json"), "invalid").unwrap();
        assert!(save(&home, &Preferences::default()).is_err());
        assert_eq!(
            fs::read_to_string(home.join(".ageneat/setting.json")).unwrap(),
            "invalid"
        );
        fs::remove_dir_all(home).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn rejects_linked_settings() {
        let home = std::env::temp_dir().join(format!("preferences-link-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(home.join("outside.json"), "{}").unwrap();
        std::os::unix::fs::symlink(
            home.join("outside.json"),
            home.join(".ageneat/setting.json"),
        )
        .unwrap();
        assert!(read(&home).is_err());
        assert!(save(&home, &Preferences::default()).is_err());
        assert_eq!(fs::read_to_string(home.join("outside.json")).unwrap(), "{}");
        fs::remove_dir_all(home).unwrap();
    }
}
