use std::{fs, path::Path};

use serde_json::Value;

use crate::{
    errors::AppError,
    models::window_settings::WindowSettings,
    platform::{current_platform, current_user_home},
    runtime::{filesystem::replace_file_atomically, initialization::setting_json},
};

const MIN_WINDOW_WIDTH: u32 = 1080;
const MIN_WINDOW_HEIGHT: u32 = 800;
const MAX_WINDOW_WIDTH: u32 = 10_000;
const MAX_WINDOW_HEIGHT: u32 = 10_000;

pub(crate) fn read() -> Result<WindowSettings, AppError> {
    current_platform()?;
    read_at_home(&current_user_home()?)
}

pub(crate) fn save(settings: &WindowSettings) -> Result<WindowSettings, AppError> {
    current_platform()?;
    save_at_home(&current_user_home()?, settings)
}

pub(crate) fn read_at_home(home: &Path) -> Result<WindowSettings, AppError> {
    let path = home.join(".ageneat/setting.json");
    let contents = match fs::read(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(WindowSettings::default())
        }
        Err(_) => return Err(AppError::operation_failed()),
    };
    let value = serde_json::from_slice::<Value>(&contents).unwrap_or(Value::Null);
    let width = value
        .get("window")
        .and_then(|value| value.get("width"))
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|width| is_valid_width(*width));
    let height = value
        .get("window")
        .and_then(|value| value.get("height"))
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|height| is_valid_height(*height));
    Ok(WindowSettings { height, width })
}

pub(crate) fn save_at_home(
    home: &Path,
    settings: &WindowSettings,
) -> Result<WindowSettings, AppError> {
    if settings.width.is_some_and(|width| !is_valid_width(width))
        || settings
            .height
            .is_some_and(|height| !is_valid_height(height))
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
    object.insert("window".into(), serde_json::json!({ "schemaVersion": 1, "height": settings.height, "width": settings.width }));
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(settings.clone())
}

fn is_valid_width(width: u32) -> bool {
    (MIN_WINDOW_WIDTH..=MAX_WINDOW_WIDTH).contains(&width)
}

fn is_valid_height(height: u32) -> bool {
    (MIN_WINDOW_HEIGHT..=MAX_WINDOW_HEIGHT).contains(&height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_width_without_replacing_other_settings() {
        let home =
            std::env::temp_dir().join(format!("ageneat-window-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(
            home.join(".ageneat/setting.json"),
            r#"{"locale":"en-US","projectListFilters":{"states":{}}}"#,
        )
        .unwrap();
        save_at_home(
            &home,
            &WindowSettings {
                height: Some(900),
                width: Some(1440),
            },
        )
        .unwrap();
        let value: Value =
            serde_json::from_slice(&fs::read(home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(value["locale"], "en-US");
        assert_eq!(value["window"]["height"], 900);
        assert_eq!(value["window"]["width"], 1440);
        assert_eq!(
            read_at_home(&home).unwrap(),
            WindowSettings {
                height: Some(900),
                width: Some(1440)
            }
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn ignores_invalid_saved_width_and_rejects_invalid_writes() {
        let home =
            std::env::temp_dir().join(format!("ageneat-window-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        fs::write(
            home.join(".ageneat/setting.json"),
            r#"{"window":{"width":640}}"#,
        )
        .unwrap();
        assert_eq!(read_at_home(&home).unwrap(), WindowSettings::default());
        assert!(save_at_home(
            &home,
            &WindowSettings {
                height: Some(800),
                width: Some(640)
            }
        )
        .is_err());
        assert!(save_at_home(
            &home,
            &WindowSettings {
                height: Some(640),
                width: Some(1080)
            }
        )
        .is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
