use std::{fs, path::Path};

use serde_json::Value;

use crate::{
    errors::AppError,
    models::ui_state::ProjectUiState,
    platform::{current_platform, current_user_home},
    runtime::{filesystem::replace_file_atomically, initialization::setting_json},
};

const MAX_AGENT_FILTER_LENGTH: usize = 64;
const MAX_PROJECT_ID_LENGTH: usize = 2048;

pub(crate) fn read_project() -> Result<ProjectUiState, AppError> {
    current_platform()?;
    read_project_at_home(&current_user_home()?)
}

pub(crate) fn save_project(state: &ProjectUiState) -> Result<ProjectUiState, AppError> {
    current_platform()?;
    save_project_at_home(&current_user_home()?, state)
}

pub(crate) fn read_project_at_home(home: &Path) -> Result<ProjectUiState, AppError> {
    let path = home.join(".ageneat/setting.json");
    let contents = match fs::read(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ProjectUiState::default())
        }
        Err(_) => return Err(AppError::operation_failed()),
    };
    let value = serde_json::from_slice::<Value>(&contents).unwrap_or(Value::Null);
    let state = value.get("uiState").and_then(|item| item.get("projects"));
    let agent_filter = state
        .and_then(|item| item.get("agentFilter"))
        .and_then(Value::as_str)
        .filter(|value| is_valid_agent_filter(value))
        .unwrap_or("all")
        .to_owned();
    let selected_project_id = state
        .and_then(|item| item.get("selectedProjectId"))
        .and_then(Value::as_str)
        .filter(|value| is_valid_project_id(value))
        .map(str::to_owned);
    Ok(ProjectUiState {
        agent_filter,
        selected_project_id,
        hidden_project_ids: read_project_ids(state, "hiddenProjectIds")?,
        project_highlights: read_project_highlights(state)?,
    })
}

pub(crate) fn save_project_at_home(
    home: &Path,
    state: &ProjectUiState,
) -> Result<ProjectUiState, AppError> {
    if !valid_project_ids(&state.hidden_project_ids) || !valid_project_highlights(&state.project_highlights)
        || !is_valid_agent_filter(&state.agent_filter)
        || state
            .selected_project_id
            .as_deref()
            .is_some_and(|value| !is_valid_project_id(value))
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
    let ui_state = object
        .entry("uiState")
        .or_insert_with(|| serde_json::json!({}));
    let ui_state = ui_state
        .as_object_mut()
        .ok_or_else(AppError::operation_failed)?;
    ui_state.insert("projects".into(), serde_json::json!({ "schemaVersion": 1, "agentFilter": state.agent_filter, "selectedProjectId": state.selected_project_id, "hiddenProjectIds": state.hidden_project_ids, "projectHighlights": state.project_highlights }));
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(state.clone())
}

fn valid_project_highlights(values: &std::collections::BTreeMap<String, String>) -> bool {
    values.len() <= 10000 && values.iter().all(|(id, level)| is_valid_project_id(id) && ["highlight1", "highlight2"].contains(&level.as_str()))
}
fn read_project_highlights(state: Option<&Value>) -> Result<std::collections::BTreeMap<String, String>, AppError> {
    let values = match state.and_then(|value| value.get("projectHighlights")) {
        None => Default::default(),
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| AppError::invalid_request())?,
    };
    if !valid_project_highlights(&values) { return Err(AppError::invalid_request()); }
    Ok(values)
}

fn valid_project_ids(ids: &[String]) -> bool {
    ids.len() <= 10000 && ids.iter().all(|id| is_valid_project_id(id))
}

fn read_project_ids(state: Option<&Value>, key: &str) -> Result<Vec<String>, AppError> {
    let ids: Vec<String> = match state.and_then(|value| value.get(key)) {
        None => Vec::new(),
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| AppError::invalid_request())?,
    };
    if !valid_project_ids(&ids) { return Err(AppError::invalid_request()); }
    Ok(ids)
}

fn is_valid_agent_filter(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_AGENT_FILTER_LENGTH
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn is_valid_project_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_PROJECT_ID_LENGTH
        && !value.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_project_highlight_levels() {
        assert!(valid_project_highlights(&[("codex:/demo".into(), "highlight1".into())].into()));
        assert!(!valid_project_highlights(&[("codex:/demo".into(), "highlight3".into())].into()));
        assert!(!valid_project_highlights(&[("".into(), "highlight2".into())].into()));
    }
    #[test]
    fn preserves_other_settings_when_saving_project_state() {
        let home = std::env::temp_dir().join(format!("ageneat-ui-state-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(
            home.join(".ageneat/setting.json"),
            r#"{"window":{"width":1440}}"#,
        )
        .unwrap();
        let state = ProjectUiState {
            agent_filter: "claude".into(),
            selected_project_id: Some("claude:/project".into()),
            hidden_project_ids: vec!["codex:/hidden".into()],
            project_highlights: [("claude:/project".into(), "highlight2".into())].into(),
        };
        save_project_at_home(&home, &state).unwrap();
        let value: Value =
            serde_json::from_slice(&fs::read(home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(value["window"]["width"], 1440);
        assert_eq!(
            read_project_at_home(&home).unwrap().selected_project_id,
            state.selected_project_id
        );
        let loaded = read_project_at_home(&home).unwrap();
        assert_eq!(loaded.hidden_project_ids, state.hidden_project_ids);
        assert_eq!(loaded.project_highlights, state.project_highlights);
        fs::remove_dir_all(home).unwrap();
    }
}

fn library_settings(home: &Path) -> Result<Value, AppError> {
    for path in [home.join(".ageneat"), home.join(".ageneat/setting.json")] {
        match fs::symlink_metadata(path) {
            Ok(meta) if meta.file_type().is_symlink() => return Err(AppError::path_out_of_bounds()),
            Ok(_) => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(AppError::operation_failed()),
        }
    }
    let path = home.join(".ageneat/setting.json");
    if !path.exists() {
        return serde_json::from_str(&setting_json()).map_err(|_| AppError::operation_failed());
    }
    let mut budget = super::constants::MAX_TEXT_FILE_BYTES;
    let text = super::library::read_text(&path, &mut budget)?;
    serde_json::from_str(&text).map_err(|_| AppError::operation_failed())
}

fn library_state(value: &Value) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    let state: crate::models::ui_state::LibraryUiState =
        match value.get("uiState").and_then(|v| v.get("library")) {
            Some(value) => {
                serde_json::from_value(value.clone()).map_err(|_| AppError::invalid_request())?
            }
            None => Default::default(),
        };
    if state.pinned_resource_ids.len() > 5000
        || state
            .pinned_resource_ids
            .iter()
            .any(|id| !valid_resource_id(id))
    {
        return Err(AppError::invalid_request());
    }
    Ok(state)
}
fn valid_resource_id(id: &str) -> bool {
    id.len() <= 2048
        && id.contains('/')
        && !id.chars().any(char::is_control)
        && super::path_guard::is_safe_relative_path(id)
}

pub(crate) fn read_library_at_home(
    home: &Path,
) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    library_state(&library_settings(home)?)
}

// 仅修改单个置顶状态，合并保存以保留其他界面设置。 / Patch one pin while preserving other UI settings.
pub(crate) fn set_library_pin_at_home(
    home: &Path,
    resource_id: &str,
    pinned: bool,
) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    if !valid_resource_id(resource_id) {
        return Err(AppError::invalid_request());
    }
    let value = library_settings(home)?;
    let mut state = library_state(&value)?;
    state.pinned_resource_ids.retain(|id| id != resource_id);
    if pinned {
        state.pinned_resource_ids.push(resource_id.to_owned());
    }
    if state.pinned_resource_ids.len() > 5000 {
        return Err(AppError::invalid_request());
    }
    save_library_state(home, value, state)
}

pub(crate) fn set_archive_confirmation(home: &Path, skip: bool) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    let value = library_settings(home)?;
    let mut state = library_state(&value)?;
    state.skip_archive_confirmation = skip;
    save_library_state(home, value, state)
}

fn save_library_state(home: &Path, mut value: Value, state: crate::models::ui_state::LibraryUiState) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    let ui = value
        .as_object_mut()
        .ok_or_else(AppError::invalid_request)?
        .entry("uiState")
        .or_insert_with(|| serde_json::json!({}));
    ui.as_object_mut()
        .ok_or_else(AppError::invalid_request)?
        .insert(
            "library".into(),
            serde_json::to_value(&state).map_err(|_| AppError::operation_failed())?,
        );
    fs::create_dir_all(home.join(".ageneat")).map_err(|_| AppError::operation_failed())?;
    let bytes = serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > super::constants::MAX_TEXT_FILE_BYTES {
        return Err(AppError::invalid_request());
    }
    replace_file_atomically(&home.join(".ageneat/setting.json"), &bytes)?;
    Ok(state)
}

#[cfg(test)]
mod library_tests {
    use super::*;
    #[test]
    fn archive_confirmation_defaults_to_ask_and_preserves_pins() {
        let home = std::env::temp_dir().join(format!("archive-preference-{}", uuid::Uuid::new_v4()));
        assert!(!read_library_at_home(&home).unwrap().skip_archive_confirmation);
        set_library_pin_at_home(&home, "skill/demo", true).unwrap();
        set_archive_confirmation(&home, true).unwrap();
        set_library_pin_at_home(&home, "skill/another", true).unwrap();
        let state = read_library_at_home(&home).unwrap();
        assert!(state.skip_archive_confirmation);
        assert_eq!(state.pinned_resource_ids, vec!["skill/demo", "skill/another"]);
        set_archive_confirmation(&home, false).unwrap();
        assert!(!read_library_at_home(&home).unwrap().skip_archive_confirmation);
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn pin_roundtrip_preserves_settings_and_other_categories() {
        let home = std::env::temp_dir().join(format!("library-pins-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        let path = home.join(".ageneat/setting.json");
        fs::write(
            &path,
            r#"{"window":{"width":1440},"uiState":{"projects":{"agentFilter":"claude"}}}"#,
        )
        .unwrap();
        assert!(read_library_at_home(&home)
            .unwrap()
            .pinned_resource_ids
            .is_empty());
        set_library_pin_at_home(&home, "skill/demo", true).unwrap();
        set_library_pin_at_home(&home, "skill/demo", true).unwrap();
        set_library_pin_at_home(&home, "plugin/claude/demo", true).unwrap();
        assert_eq!(
            read_library_at_home(&home).unwrap().pinned_resource_ids,
            vec!["skill/demo", "plugin/claude/demo"]
        );
        set_library_pin_at_home(&home, "skill/demo", false).unwrap();
        assert_eq!(
            read_library_at_home(&home).unwrap().pinned_resource_ids,
            vec!["plugin/claude/demo"]
        );
        let value: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(value["window"]["width"], 1440);
        assert_eq!(value["uiState"]["projects"]["agentFilter"], "claude");
        assert!(set_library_pin_at_home(&home, "../demo", true).is_err());
        fs::write(&path, "invalid").unwrap();
        assert!(set_library_pin_at_home(&home, "skill/demo", true).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "invalid");
        #[cfg(unix)]
        {
            fs::remove_file(&path).unwrap();
            fs::write(home.join("target"), "{}").unwrap();
            std::os::unix::fs::symlink(home.join("target"), &path).unwrap();
            assert!(set_library_pin_at_home(&home, "skill/demo", true).is_err());
            assert_eq!(fs::read_to_string(home.join("target")).unwrap(), "{}");
        }
        fs::remove_dir_all(home).unwrap();
    }
}

fn check_plugin_prompt_agent(agent: &str) -> Result<(), AppError> {
    if !super::path_guard::boundary(agent)?.allow_user_plugin_entry_addition { return Err(AppError::unsupported()); }
    Ok(())
}
pub(crate) fn read_plugin_prompt_dismissed(home: &Path, agent: &str) -> Result<bool, AppError> {
    check_plugin_prompt_agent(agent)?;
    let value = library_settings(home)?;
    let dismissed = value.get("uiState").and_then(|v| v.get("pluginConfigurationPrompts")).and_then(|v| v.get(agent)).and_then(|v| v.get("dismissed"));
    match dismissed { None => Ok(false), Some(value) => value.as_bool().ok_or_else(AppError::invalid_request) }
}
pub(crate) fn dismiss_plugin_prompt(home: &Path, agent: &str) -> Result<(), AppError> {
    check_plugin_prompt_agent(agent)?;
    let mut value = library_settings(home)?;
    let ui = value.as_object_mut().ok_or_else(AppError::invalid_request)?.entry("uiState").or_insert_with(|| serde_json::json!({}));
    let prompts = ui.as_object_mut().ok_or_else(AppError::invalid_request)?.entry("pluginConfigurationPrompts").or_insert_with(|| serde_json::json!({}));
    prompts.as_object_mut().ok_or_else(AppError::invalid_request)?.insert(agent.into(), serde_json::json!({ "dismissed": true }));
    let bytes = serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > super::constants::MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let path = super::project::guard(home, ".ageneat/setting.json")?;
    fs::create_dir_all(path.parent().ok_or_else(AppError::invalid_request)?).map_err(|_| AppError::operation_failed())?;
    replace_file_atomically(&super::project::guard(home, ".ageneat/setting.json")?, &bytes)
}

#[cfg(test)]
mod plugin_prompt_tests {
    use super::*;
    #[test]
    fn plugin_prompt_dismissal_preserves_other_settings_and_is_scoped() {
        let home = std::env::temp_dir().join(format!("ageneat-plugin-prompt-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(home.join(".ageneat/setting.json"), r#"{"locale":"zh-CN","uiState":{"projects":{"agentFilter":"codex"}}}"#).unwrap();
        assert!(!read_plugin_prompt_dismissed(&home, "claude").unwrap());
        dismiss_plugin_prompt(&home, "claude").unwrap();
        assert!(read_plugin_prompt_dismissed(&home, "claude").unwrap());
        assert!(dismiss_plugin_prompt(&home, "codex").is_err());
        let value = library_settings(&home).unwrap();
        assert_eq!(value["locale"], "zh-CN");
        assert_eq!(value["uiState"]["projects"]["agentFilter"], "codex");
        fs::remove_dir_all(home).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn plugin_prompt_dismissal_rejects_symlink_settings() {
        let home = std::env::temp_dir().join(format!("ageneat-plugin-prompt-link-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(home.join("outside.json"), "{}").unwrap();
        std::os::unix::fs::symlink(home.join("outside.json"), home.join(".ageneat/setting.json")).unwrap();
        assert!(dismiss_plugin_prompt(&home, "claude").is_err());
        assert!(read_plugin_prompt_dismissed(&home, "claude").is_err());
        assert_eq!(fs::read_to_string(home.join("outside.json")).unwrap(), "{}");
        fs::remove_dir_all(home).unwrap();
    }
}
