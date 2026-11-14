use super::{
    filesystem::{replace_file_atomically_with_mode, sha256},
    project::{guard, project_root},
};
use crate::errors::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Target {
    pub agent_id: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub agent_id: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    pub resource_id: String,
    pub service_id: String,
    pub protocol: String,
    pub model: String,
    pub roles: BTreeMap<String, String>,
}
impl Request {
    fn target(&self) -> Target {
        Target {
            agent_id: self.agent_id.clone(),
            scope: self.scope.clone(),
            project_path: self.project_path.clone(),
        }
    }
}
pub use crate::models::api_configuration::Binding;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preview {
    pub request: Request,
    pub checksum: String,
    pub changed: bool,
    pub target_path: String,
    pub managed_fields: Vec<Vec<String>>,
    pub binding: Option<Binding>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultInfo {
    pub changed: bool,
    pub binding: Binding,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rules {
    format: String,
    user_path: String,
    project_path: Option<String>,
    protocols: BTreeMap<String, ProtocolRules>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProtocolRules {
    fields: BTreeMap<String, Vec<String>>,
    constants: BTreeMap<String, Value>,
    remove_paths: Vec<Vec<String>>,
}
struct Context {
    root: PathBuf,
    path: String,
    lock_path: String,
    journal: PathBuf,
    rules: Rules,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    path: String,
    before: Option<String>,
    after: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Journal {
    target: Target,
    changes: Vec<Change>,
}
struct Built {
    preview: Preview,
    changes: Vec<Change>,
    binding: Binding,
}
fn fail() -> AppError {
    AppError::precondition_failed()
}
fn encode<T: Serialize>(v: &T) -> Result<String, AppError> {
    serde_json::to_string_pretty(v).map_err(|_| fail())
}
fn context(home: &Path, target: &Target) -> Result<Context, AppError> {
    let all: Value =
        serde_json::from_str(include_str!("../../../src/adapters/agent-boundaries.json"))
            .map_err(|_| fail())?;
    let rules: Rules = serde_json::from_value(
        all.get(&target.agent_id)
            .and_then(|v| v.get("apiConfiguration"))
            .cloned()
            .ok_or_else(AppError::unsupported)?,
    )
    .map_err(|_| fail())?;
    let (root, path, lock_path) = match target.scope.as_str() {
        "user" if target.project_path.is_none() => (
            fs::canonicalize(home).map_err(|_| fail())?,
            rules.user_path.clone(),
            format!(".ageneat/agents/{}/agent-lock.json", target.agent_id),
        ),
        "project" => (
            project_root(home, target.project_path.as_deref().ok_or_else(fail)?)?,
            rules
                .project_path
                .clone()
                .ok_or_else(AppError::unsupported)?,
            format!(".ageneat/{}/project-lock.json", target.agent_id),
        ),
        _ => return Err(AppError::invalid_request()),
    };
    let id = sha256(format!("{}:{}:{}", root.display(), target.agent_id, target.scope).as_bytes());
    let journal = guard(
        home,
        &format!(".ageneat/api-config-operations/{id}/pending.json"),
    )?;
    guard(&root, &path)?;
    guard(&root, &lock_path)?;
    Ok(Context {
        root,
        path,
        lock_path,
        journal,
        rules,
    })
}
fn read(path: &Path) -> Result<Option<String>, AppError> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && !m.file_type().is_symlink() && m.len() <= 16 * 1024 * 1024 => {
            fs::read_to_string(path).map(Some).map_err(|_| fail())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err(fail()),
    }
}
fn private_write(path: &Path, text: &str) -> Result<(), AppError> {
    fs::create_dir_all(path.parent().ok_or_else(fail)?).map_err(|_| fail())?;
    replace_file_atomically_with_mode(path, text.as_bytes(), Some(0o600))
}
fn json_set(root: &mut Value, path: &[String], value: Option<Value>) -> Result<(), AppError> {
    if path.is_empty() {
        return Err(fail());
    }
    let object = root.as_object_mut().ok_or_else(fail)?;
    if path.len() == 1 {
        if let Some(v) = value {
            object.insert(path[0].clone(), v);
        } else {
            object.remove(&path[0]);
        }
        return Ok(());
    }
    if !object.contains_key(&path[0]) && value.is_none() {
        return Ok(());
    }
    json_set(
        object.entry(path[0].clone()).or_insert_with(|| json!({})),
        &path[1..],
        value,
    )
}
fn toml_set(
    table: &mut dyn toml_edit::TableLike,
    path: &[String],
    value: Option<Value>,
) -> Result<(), AppError> {
    if path.len() == 1 {
        if let Some(v) = value {
            let v = match v {
                Value::String(v) => toml_edit::value(v),
                Value::Bool(v) => toml_edit::value(v),
                _ => return Err(fail()),
            };
            table.insert(&path[0], v);
        } else {
            table.remove(&path[0]);
        }
        return Ok(());
    }
    if !table.contains_key(&path[0]) {
        if value.is_none() {
            return Ok(());
        }
        table.insert(&path[0], toml_edit::Item::Table(toml_edit::Table::new()));
    }
    toml_set(
        table
            .get_mut(&path[0])
            .and_then(toml_edit::Item::as_table_like_mut)
            .ok_or_else(fail)?,
        &path[1..],
        value,
    )
}
fn patch(
    before: Option<&str>,
    format: &str,
    rules: &ProtocolRules,
    values: &BTreeMap<String, Value>,
) -> Result<String, AppError> {
    let mut patches: Vec<(Vec<String>, Option<Value>)> = rules
        .remove_paths
        .iter()
        .map(|p| (p.clone(), None))
        .collect();
    patches.extend(rules.constants.iter().map(|(key, value)| {
        (
            key.split('.').map(String::from).collect(),
            Some(value.clone()),
        )
    }));
    for (key, path) in &rules.fields {
        patches.push((
            path.clone(),
            Some(values.get(key).ok_or_else(fail)?.clone()),
        ));
    }
    match format {
        "json" => {
            let mut value: Value =
                serde_json::from_str(before.unwrap_or("{}")).map_err(|_| fail())?;
            for (p, v) in patches {
                json_set(&mut value, &p, v)?;
            }
            if before.is_some_and(|text| {
                serde_json::from_str::<Value>(text).ok().as_ref() == Some(&value)
            }) {
                return Ok(before.unwrap().into());
            }
            Ok(format!("{}\n", encode(&value)?))
        }
        "toml" => {
            let mut doc = before
                .unwrap_or("")
                .parse::<toml_edit::Document>()
                .map_err(|_| fail())?;
            for (p, v) in patches {
                toml_set(doc.as_table_mut(), &p, v)?;
            }
            let result = doc.to_string();
            if let Some(text) = before {
                if text.parse::<toml::Value>().ok() == result.parse::<toml::Value>().ok() {
                    return Ok(text.into());
                }
            }
            Ok(result)
        }
        _ => Err(AppError::unsupported()),
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Integration {
    agent_id: String,
    supported_protocols: Vec<String>,
    services: BTreeMap<String, Value>,
}

fn integration(agent: &str) -> Result<Integration, AppError> {
    for source in [
        include_str!("../../../src/domain/providers/integrations/claude.json"),
        include_str!("../../../src/domain/providers/integrations/codex.json"),
    ] {
        let value: Integration = serde_json::from_str(source).map_err(|_| fail())?;
        if value.agent_id == agent {
            return Ok(value);
        }
    }
    Err(AppError::unsupported())
}

// 独立复核首个共同协议，防止客户端绕过优先级或提交不支持的协议。 / Recheck native protocol priority independently of the client.
// 型号未收录或服务无例外时继承主规则；仅显式名单参与限制。 / Missing models or overrides inherit service protocols.
fn model_allows_protocol(catalog: &Value, service: &Value, model: &str, protocol: &str) -> bool {
    let provider = service["providerId"].as_str().unwrap_or_default();
    let service_id = service["id"].as_str().unwrap_or_default();
    let Some(overrides) = catalog["providers"][provider]["models"][model].get("protocolOverrides") else { return true };
    let Some(exception) = overrides.get(service_id) else { return true };
    exception["supportedProtocols"].as_array().is_some_and(|items| items.iter().any(|item| item.as_str() == Some(protocol)))
}

fn select_model_protocol<'a>(integration: &'a Integration, service: &Value, catalog: &Value, models: &[&str]) -> Result<&'a str, AppError> {
    integration.supported_protocols.iter().find(|protocol| {
        service["endpoints"][protocol.as_str()]["baseUrl"].as_str().is_some_and(|url| !url.is_empty())
            && models.iter().all(|model| model_allows_protocol(catalog, service, model, protocol))
    }).map(String::as_str).ok_or_else(AppError::unsupported)
}

fn build(home: &Path, request: &Request) -> Result<Built, AppError> {
    let ctx = context(home, &request.target())?;
    if ctx.journal.exists() {
        return Err(fail());
    }
    let pending = if request.scope == "project" {
        super::project::pending(home, &ctx.root.to_string_lossy())?
    } else {
        super::project::pending_agent(home, &request.agent_id)?
    };
    if pending.is_some() {
        return Err(fail());
    }
    let catalog: Value =
        serde_json::from_str(include_str!("../../../src/domain/providers/provider-catalog.json"))
            .map_err(|_| fail())?;
    let service = catalog["services"]
        .as_array()
        .ok_or_else(fail)?
        .iter()
        .find(|s| s["id"].as_str() == Some(&request.service_id))
        .ok_or_else(AppError::unsupported)?;
    let integration = integration(&request.agent_id)?;
    let model_catalog: Value = serde_json::from_str(include_str!("../../../src/domain/providers/model-catalog.json")).map_err(|_| fail())?;
    let models: Vec<&str> = std::iter::once(request.model.as_str()).chain(request.roles.values().map(String::as_str)).collect();
    if !integration.services.contains_key(&request.service_id)
        || select_model_protocol(&integration, service, &model_catalog, &models)? != request.protocol
    {
        return Err(AppError::unsupported());
    }
    let rules = ctx.rules.protocols.get(&request.protocol).ok_or_else(AppError::unsupported)?;
    let key_id = request
        .resource_id
        .strip_prefix("apiKey/")
        .ok_or_else(fail)?;
    let entry = super::api_key_registry::read_entry_at_home(home, key_id)?;
    if entry.service_id != request.service_id
        || service["providerId"].as_str() != Some(&entry.provider_id)
    {
        return Err(fail());
    }
    let role_keys: Vec<_> = rules
        .fields
        .keys()
        .filter(|k| !["secret", "baseUrl", "model", "default"].contains(&k.as_str()))
        .collect();
    if role_keys.len() != request.roles.len()
        || role_keys.iter().any(|k| !request.roles.contains_key(*k))
    {
        return Err(fail());
    }
    for model in std::iter::once(&request.model).chain(request.roles.values()) {
        if model.trim().is_empty() || model.len() > 256 || model.chars().any(char::is_control) {
            return Err(AppError::invalid_request());
        }
    }
    let mut values: BTreeMap<String, Value> = request
        .roles
        .iter()
        .map(|(k, v)| (k.clone(), json!(v)))
        .collect();
    values.insert("model".into(), json!(request.model));
    values.insert("default".into(), json!(request.model));
    values.insert(
        "baseUrl".into(),
        service["endpoints"][&request.protocol]["baseUrl"].clone(),
    );
    if !values["baseUrl"]
        .as_str()
        .is_some_and(|s| s.starts_with("https://"))
    {
        return Err(fail());
    }
    values.insert("secret".into(), json!(entry.value));
    let before = read(&guard(&ctx.root, &ctx.path)?)?;
    let after = patch(before.as_deref(), &ctx.rules.format, rules, &values)?;
    let identity = if request.scope == "project" {
        super::project::identity(home, &ctx.root, false)?
    } else {
        None
    };
    let lock_before = read(&guard(&ctx.root, &ctx.lock_path)?)?;
    let mut lock: Value = if let Some(text) = &lock_before {
        serde_json::from_str(text).map_err(|_| fail())?
    } else {
        let mut value = json!({"schemaVersion":"1.0", "agentId":request.agent_id, "updatedAt":"", "resources":[], "outputs":[]});
        if request.scope == "project" {
            value["projectId"] = json!(identity
                .as_ref()
                .map(|i| i.project_id.clone())
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()));
        }
        value
    };
    if lock["agentId"].as_str() != Some(&request.agent_id)
        || !lock["resources"].is_array()
        || !lock["outputs"].is_array()
    {
        return Err(fail());
    }
    if request.scope == "project"
        && identity
            .as_ref()
            .is_some_and(|i| lock["projectId"].as_str() != Some(i.project_id.as_str()))
    {
        return Err(fail());
    }
    if request.scope == "project" {
        serde_json::from_value::<crate::models::project::ProjectLock>(lock.clone())
            .map_err(|_| fail())?;
    } else {
        serde_json::from_value::<crate::models::project::AgentLock>(lock.clone())
            .map_err(|_| fail())?;
    }
    let previous: Option<Binding> = lock
        .get("apiConfiguration")
        .map(|v| serde_json::from_value(v.clone()))
        .transpose()
        .map_err(|_| fail())?;
    let mut fields: Vec<_> = rules
        .fields
        .values()
        .cloned()
        .chain(
            rules
                .constants
                .keys()
                .map(|k| k.split('.').map(String::from).collect()),
        )
        .chain(rules.remove_paths.clone())
        .collect();
    fields.sort();
    fields.dedup();
    let binding = Binding {
        resource_id: request.resource_id.clone(),
        service_id: request.service_id.clone(),
        protocol: request.protocol.clone(),
        model: request.model.clone(),
        roles: request.roles.clone(),
        target_path: ctx.path.clone(),
        managed_fields: fields.clone(),
    };
    let changed = before.as_deref() != Some(&after) || previous.as_ref() != Some(&binding);
    lock["apiConfiguration"] = serde_json::to_value(&binding).map_err(|_| fail())?;
    lock["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
    // 校验包含原生文件、Lock 和密钥当前值；预览不返回任何凭据。 / Pin files, lock and credential without exposing secrets in previews.
    let checksum = sha256(
        encode(&(
            request,
            &before,
            &lock_before,
            identity.as_ref().map(|i| &i.project_id),
            &entry.value,
        ))?
        .as_bytes(),
    );
    Ok(Built {
        preview: Preview {
            request: request.clone(),
            checksum,
            changed,
            target_path: ctx.path.clone(),
            managed_fields: fields,
            binding: previous,
        },
        changes: vec![
            Change {
                path: ctx.path,
                before,
                after,
            },
            Change {
                path: ctx.lock_path,
                before: lock_before,
                after: format!("{}\n", encode(&lock)?),
            },
        ],
        binding,
    })
}
pub(crate) fn prepare(home: &Path, request: &Request) -> Result<Preview, AppError> {
    Ok(build(home, request)?.preview)
}
pub(crate) fn apply(home: &Path, preview: &Preview) -> Result<ResultInfo, AppError> {
    let ctx = context(home, &preview.request.target())?;
    let built = build(home, &preview.request)?;
    if built.preview.checksum != preview.checksum {
        return Err(fail());
    }
    if !built.preview.changed {
        return Ok(ResultInfo {
            changed: false,
            binding: built.binding,
        });
    }
    let journal = Journal {
        target: preview.request.target(),
        changes: built.changes,
    };
    let journal_text = encode(&journal)?;
    if journal_text.len() > 16 * 1024 * 1024 {
        return Err(AppError::invalid_request());
    }
    private_write(&ctx.journal, &journal_text)?;
    let result = (|| {
        for change in &journal.changes {
            let path = guard(&ctx.root, &change.path)?;
            if read(&path)? != change.before {
                return Err(fail());
            }
            private_write(&path, &change.after)?;
        }
        fs::remove_file(&ctx.journal).map_err(|_| fail())
    })();
    if result.is_err() {
        let _ = recover(home, &preview.request.target());
    }
    result?;
    Ok(ResultInfo {
        changed: true,
        binding: built.binding,
    })
}
pub(crate) fn recover(home: &Path, target: &Target) -> Result<(), AppError> {
    let ctx = context(home, target)?;
    let Some(text) = read(&ctx.journal)? else {
        return Ok(());
    };
    let journal: Journal = serde_json::from_str(&text).map_err(|_| fail())?;
    if encode(&journal.target)? != encode(target)?
        || journal.changes.len() != 2
        || journal.changes[0].path != ctx.path
        || journal.changes[1].path != ctx.lock_path
    {
        return Err(fail());
    }
    // 外部改动后不盲目回滚；保留日志供重新检查。 / Preserve the journal rather than overwrite external changes during recovery.
    for c in &journal.changes {
        let current = read(&guard(&ctx.root, &c.path)?)?;
        if current != c.before && current.as_deref() != Some(&c.after) {
            return Err(fail());
        }
    }
    for c in journal.changes.iter().rev() {
        let path = guard(&ctx.root, &c.path)?;
        if let Some(before) = &c.before {
            private_write(&path, before)?;
        } else if path.exists() {
            fs::remove_file(path).map_err(|_| fail())?;
        }
    }
    fs::remove_file(ctx.journal).map_err(|_| fail())
}

#[cfg(test)]
#[path = "api_configuration_tests.rs"]
mod tests;
