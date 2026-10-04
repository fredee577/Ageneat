use std::time::Duration;

use serde_json::Value;

use crate::{
    errors::AppError,
    models::agent_version::{LatestVersionCheck, LatestVersionSource},
};

const VERSION_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_PACKAGE_NAME_BYTES: usize = 214;
const MAX_VERSION_BYTES: usize = 128;

#[tauri::command]
pub async fn check_latest_version(
    source: LatestVersionSource,
) -> Result<LatestVersionCheck, AppError> {
    let url = match source_url(&source) {
        Some(url) => url,
        None => return Err(AppError::invalid_request()),
    };
    let checking = async {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| ())?;
        let response = client.get(url).send().await.map_err(|_| ())?;
        if !response.status().is_success() {
            return Ok(LatestVersionCheck::Failed);
        }
        let value = response.json::<Value>().await.map_err(|_| ())?;
        Ok(version_from_response(&source, &value)
            .map(|version| LatestVersionCheck::Available { version })
            .unwrap_or(LatestVersionCheck::Failed))
    };
    match tokio::time::timeout(VERSION_CHECK_TIMEOUT, checking).await {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(())) => Ok(LatestVersionCheck::Failed),
        Err(_) => Ok(LatestVersionCheck::Timeout),
    }
}

fn source_url(source: &LatestVersionSource) -> Option<String> {
    match source {
        LatestVersionSource::NpmDistTag { package_name, tag }
            if tag == "latest" && valid_npm_package(package_name) =>
        {
            Some(format!(
                "https://registry.npmjs.org/-/package/{}/dist-tags",
                package_name.replace('@', "%40").replace('/', "%2F")
            ))
        }
        LatestVersionSource::Pypi { package_name } if valid_pypi_package(package_name) => {
            Some(format!("https://pypi.org/pypi/{package_name}/json"))
        }
        _ => None,
    }
}

fn version_from_response(source: &LatestVersionSource, value: &Value) -> Option<String> {
    let version = match source {
        LatestVersionSource::NpmDistTag { tag, .. } => value.get(tag)?.as_str(),
        LatestVersionSource::Pypi { .. } => value.get("info")?.get("version")?.as_str(),
    }?;
    let trimmed = version.trim();
    (1..=MAX_VERSION_BYTES)
        .contains(&trimmed.len())
        .then(|| trimmed.to_owned())
}

fn valid_npm_package(name: &str) -> bool {
    (1..=MAX_PACKAGE_NAME_BYTES).contains(&name.len())
        && name.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'@' | b'/' | b'.' | b'_' | b'-')
        })
}

fn valid_pypi_package(name: &str) -> bool {
    (1..=MAX_PACKAGE_NAME_BYTES).contains(&name.len())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_allows_fixed_registry_sources() {
        assert_eq!(
            source_url(&LatestVersionSource::NpmDistTag {
                package_name: "@openai/codex".into(),
                tag: "latest".into()
            })
            .as_deref(),
            Some("https://registry.npmjs.org/-/package/%40openai%2Fcodex/dist-tags")
        );
        assert!(source_url(&LatestVersionSource::NpmDistTag {
            package_name: "@openai/codex".into(),
            tag: "next".into()
        })
        .is_none());
        assert!(source_url(&LatestVersionSource::Pypi {
            package_name: "../../other".into()
        })
        .is_none());
    }

    #[test]
    fn reads_only_the_declared_version_field() {
        let npm = LatestVersionSource::NpmDistTag {
            package_name: "openclaw".into(),
            tag: "latest".into(),
        };
        let pypi = LatestVersionSource::Pypi {
            package_name: "hermes-agent".into(),
        };
        assert_eq!(
            version_from_response(
                &npm,
                &serde_json::json!({ "latest": "1.2.3", "next": "2.0.0" })
            ),
            Some("1.2.3".into())
        );
        assert_eq!(
            version_from_response(
                &pypi,
                &serde_json::json!({ "info": { "version": "4.5.6" } })
            ),
            Some("4.5.6".into())
        );
    }

    #[test]
    fn accepts_the_frontend_source_shape() {
        let source: LatestVersionSource = serde_json::from_value(serde_json::json!({
            "kind": "npmDistTag",
            "packageName": "@anthropic-ai/claude-code",
            "tag": "latest"
        }))
        .unwrap();
        assert_eq!(
            source_url(&source).as_deref(),
            Some("https://registry.npmjs.org/-/package/%40anthropic-ai%2Fclaude-code/dist-tags")
        );
    }

    #[test]
    fn accepts_the_frontend_pypi_source_shape() {
        let source: LatestVersionSource = serde_json::from_value(serde_json::json!({
            "kind": "pypi",
            "packageName": "hermes-agent"
        }))
        .unwrap();
        assert_eq!(
            source_url(&source).as_deref(),
            Some("https://pypi.org/pypi/hermes-agent/json")
        );
    }
}
