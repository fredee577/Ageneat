use super::{constants::MAX_TEXT_FILE_BYTES, filesystem::replace_file_atomically};
use crate::errors::AppError;
use std::{fs, io::Read, path::Path};

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectHighlightStyles {
    pub highlight1: String,
    pub highlight2: String,
}
impl Default for ProjectHighlightStyles {
    fn default() -> Self { Self { highlight1: "rainbow".into(), highlight2: "shimmer".into() } }
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preferences {
    #[serde(default = "default_markdown_preview_mode")]
    pub markdown_preview_mode: String,
    #[serde(default)]
    pub use_system_font: bool,
    pub locale: String,
    #[serde(default)]
    pub cli_command_check: bool,
    pub cli_version_frequency: String,
    pub terminal_id: String,
    pub skill_write_mode: String,
    #[serde(default)]
    pub project_highlight_styles: ProjectHighlightStyles,
    #[serde(default = "default_project_time_range")]
    pub project_time_range: String,
    #[serde(default = "default_auto_import_project_resources")]
    pub auto_import_project_resources: bool,
    #[serde(default)]
    pub auto_manage_project_resources: bool,
    #[serde(default)]
    pub auto_relink_skills: bool,
    #[serde(default = "default_show_modified_status")]
    pub show_modified_status_in_overview: bool,
}
fn default_markdown_preview_mode() -> String { "rendered".into() }
fn default_show_modified_status() -> bool { true }
fn default_auto_import_project_resources() -> bool { true }
fn default_project_time_range() -> String { "all".into() }

impl Default for Preferences {
    fn default() -> Self {
        Self {
            markdown_preview_mode: default_markdown_preview_mode(),
            use_system_font: false,
            locale: "en-US".into(),
            cli_command_check: false,
            cli_version_frequency: "daily".into(),
            terminal_id: "system".into(),
            skill_write_mode: "symlink".into(),
            project_highlight_styles: Default::default(),
            project_time_range: default_project_time_range(),
            auto_import_project_resources: true,
            auto_manage_project_resources: false,
            auto_relink_skills: false,
            show_modified_status_in_overview: default_show_modified_status(),
        }
    }
}
fn validate(value: &Preferences) -> Result<(), AppError> {
    if !["all", "oneMonth", "threeMonths", "sixMonths", "oneYear"].contains(&value.project_time_range.as_str())
        || [&value.project_highlight_styles.highlight1, &value.project_highlight_styles.highlight2].iter().any(|style| !["bold", "green", "red", "rainbow", "shimmer", "gradient", "blink"].contains(&style.as_str()))
        || !["en-US", "zh-CN"].contains(&value.locale.as_str())
        || !["daily", "weekly", "never"].contains(&value.cli_version_frequency.as_str())
        || !["source", "rendered"].contains(&value.markdown_preview_mode.as_str())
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
pub(crate) fn read_initial(home: &Path, system_locale: Option<&str>) -> Result<Preferences, AppError> {
    let (_, document) = document(home)?;
    let mut preferences = read(home)?;
    if document.get("locale").is_none() {
        // 仅首次读取采用系统语言；之后保留用户选择。 / Use system language only until a preference is saved.
        preferences.locale = if system_locale == Some("zh-CN") { "zh-CN" } else { "en-US" }.into();
        return save(home, &preferences);
    }
    Ok(preferences)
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
    fn initial_locale_is_saved_once() {
        for locale in ["zh-CN", "en-US", "invalid"] {
            let home = std::env::temp_dir().join(format!("initial-locale-{}", uuid::Uuid::new_v4()));
            let expected = if locale == "zh-CN" { "zh-CN" } else { "en-US" };
            assert_eq!(read_initial(&home, Some(locale)).unwrap().locale, expected);
            assert_eq!(read_initial(&home, Some("zh-CN")).unwrap().locale, expected);
            assert_eq!(read_initial(&home, Some("en-US")).unwrap().locale, expected);
            fs::remove_dir_all(home).unwrap();
        }
    }

    #[test]
    fn validates_markdown_preview_mode() {
        let mut preferences = Preferences::default();
        assert_eq!(preferences.markdown_preview_mode, "rendered");
        assert!(preferences.show_modified_status_in_overview);
        for mode in ["source", "rendered"] {
            preferences.markdown_preview_mode = mode.into();
            assert!(validate(&preferences).is_ok());
        }
        let mut saved = serde_json::to_value(Preferences::default()).unwrap();
        saved["markdownPreviewMode"] = serde_json::json!("source");
        saved["showModifiedStatusInOverview"] = serde_json::json!(false);
        let existing: Preferences = serde_json::from_value(saved).unwrap();
        assert_eq!(existing.markdown_preview_mode, "source");
        assert!(!existing.show_modified_status_in_overview);
        preferences.markdown_preview_mode = "invalid".into();
        assert!(validate(&preferences).is_err());
    }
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
            markdown_preview_mode: "rendered".into(),
            use_system_font: true,
            locale: "zh-CN".into(),
            cli_command_check: true,
            cli_version_frequency: "weekly".into(),
            terminal_id: "system".into(),
            skill_write_mode: "symlink".into(),
            project_highlight_styles: ProjectHighlightStyles { highlight1: "bold".into(), highlight2: "red".into() },
            project_time_range: "threeMonths".into(),
            auto_import_project_resources: true,
            auto_manage_project_resources: false,
            auto_relink_skills: false,
            show_modified_status_in_overview: true,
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
    #[test]
    fn persists_animated_project_highlight_styles() {
        let home = std::env::temp_dir().join(format!("highlight-effects-{}", uuid::Uuid::new_v4()));
        for style in ["rainbow", "shimmer", "gradient", "blink"] {
            let mut preferences = Preferences::default();
            preferences.project_highlight_styles.highlight1 = style.into();
            preferences.project_highlight_styles.highlight2 = style.into();
            save(&home, &preferences).unwrap();
            assert_eq!(read(&home).unwrap(), preferences);
        }
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn validates_and_persists_project_time_range() {
        let home = std::env::temp_dir().join(format!("project-time-range-{}", uuid::Uuid::new_v4()));
        assert_eq!(read(&home).unwrap().project_time_range, "all");
        let mut preferences = Preferences::default();
        for range in ["all", "oneMonth", "threeMonths", "sixMonths", "oneYear"] {
            preferences.project_time_range = range.into();
            save(&home, &preferences).unwrap();
            assert_eq!(read(&home).unwrap().project_time_range, range);
        }
        preferences.project_time_range = "invalid".into();
        assert!(save(&home, &preferences).is_err());
        assert_eq!(read(&home).unwrap().project_time_range, "oneYear");
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn rejects_unknown_project_highlight_styles() {
        let mut preferences = Preferences::default();
        preferences.project_highlight_styles.highlight2 = "unknown".into();
        assert!(validate(&preferences).is_err());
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
