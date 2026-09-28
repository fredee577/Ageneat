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
    })
}

pub(crate) fn save_project_at_home(
    home: &Path,
    state: &ProjectUiState,
) -> Result<ProjectUiState, AppError> {
    if !is_valid_agent_filter(&state.agent_filter)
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
    ui_state.insert("projects".into(), serde_json::json!({ "schemaVersion": 1, "agentFilter": state.agent_filter, "selectedProjectId": state.selected_project_id }));
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(state.clone())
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
    fn preserves_other_settings_when_saving_project_state() {
        let home = std::env::temp_dir().join(format!("ageneat-ui-state-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(
            home.join(".ageneat/setting.json"),
            r#"{"window":{"width":1440}}"#,
        )
        .unwrap();
        let state = ProjectUiState {
            agent_filter: "claudeCli".into(),
            selected_project_id: Some("claudeCli:/project".into()),
        };
        save_project_at_home(&home, &state).unwrap();
        let value: Value =
            serde_json::from_slice(&fs::read(home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(value["window"]["width"], 1440);
        assert_eq!(
            read_project_at_home(&home).unwrap().selected_project_id,
            state.selected_project_id
        );
        fs::remove_dir_all(home).unwrap();
    }
}
