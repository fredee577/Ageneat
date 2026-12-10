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
pub struct InlineModel {
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context_window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    input: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reasoning: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thinking_level_map: Option<BTreeMap<String, Option<String>>>,
}

fn inline_models(request: &Request, selected: &[String], allowed: bool) -> Result<Value, AppError> {
    let Some(models) = &request.inline_models else {
        return Ok(json!(selected.iter().map(|id| json!({"id": id})).collect::<Vec<_>>()));
    };
    if !allowed || models.len() != selected.len() || models.len() > 5 { return Err(AppError::invalid_request()); }
    let levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
    let efforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
    for (model, id) in models.iter().zip(selected) {
        if &model.id != id
            || model.name.as_ref().is_some_and(|name| name.trim().is_empty() || name.len() > 512 || name.chars().any(char::is_control))
            || [model.context_window, model.max_tokens].into_iter().flatten().any(|limit| limit == 0 || limit > 100_000_000)
            || model.input.as_ref().is_some_and(|input| input.len() > 2 || input.iter().any(|kind| !["text", "image"].contains(&kind.as_str())) || input.iter().collect::<std::collections::BTreeSet<_>>().len() != input.len())
            || model.thinking_level_map.as_ref().is_some_and(|map| model.reasoning != Some(true) || map.len() > 7 || map.iter().any(|(key, value)| !levels.contains(&key.as_str()) || value.as_ref().is_some_and(|effort| !efforts.contains(&effort.as_str()))))
        { return Err(AppError::invalid_request()); }
    }
    serde_json::to_value(models).map_err(|_| fail())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adaptation_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native_catalog_hash: Option<String>,
    pub agent_id: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    pub resource_id: String,
    pub service_id: String,
    pub protocol: String,
    pub model: String,
    pub roles: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalog_models: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_models: Option<Vec<InlineModel>>,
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
    #[serde(default)]
    desktop_constants: BTreeMap<String, Value>,
    #[serde(default)]
    in_use_ignored_paths: Vec<Vec<String>>,
    format: String,
    #[serde(default)]
    secret_encoding: Option<String>,
    model_context_suffix: Option<ModelContextSuffix>,
    model_catalog: Option<ModelCatalogRules>,
    native_catalog_cache_path: Option<String>,
    official: ProtocolRules,
    #[serde(default)]
    display_name_fields: BTreeMap<String, Vec<String>>,
    user_path: String,
    project_path: Option<String>,
    protocols: BTreeMap<String, ProtocolRules>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelContextSuffix {
    min_tokens: u64,
    suffix: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelCatalogRules {
    #[serde(default)]
    required_metadata: Vec<String>,
    #[serde(default)]
    capability_fields: BTreeMap<String, String>,
    #[serde(default)]
    supported_input_modalities: Vec<String>,
    file_prefix: String,
    config_field: Vec<String>,
    identity_fields: Vec<String>,
    fields: BTreeMap<String, String>,
    template: Value,
    #[serde(default)]
    model_overrides: BTreeMap<String, Value>,
    #[serde(default)]
    provider_overrides: BTreeMap<String, Value>,
}

fn catalog_path(agent: &str, key: &str, rules: &ModelCatalogRules) -> Result<String, AppError> {
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(AppError::invalid_request());
    }
    Ok(format!(".ageneat/agents/{agent}/{}{key}-models.json", rules.file_prefix))
}

// 原生字段映射来自 Adapter；只读取已确认模型资料。 / Adapter rules own native fields; use verified model metadata only.
fn catalog_contents(rules: &ModelCatalogRules, catalog: &Value, provider: &str, models: &[String]) -> Result<String, AppError> {
    let entries = models.iter().map(|id| {
        let definition = &catalog["providers"][provider]["models"][id];
        if !definition.is_object() { return Err(AppError::unsupported()); }
        let mut entry = rules.template.clone();
        if let Some(overrides) = rules.provider_overrides.get(provider).and_then(Value::as_object) {
            for (field, value) in overrides { entry[field] = value.clone(); }
        }
        for field in &rules.identity_fields { entry[field] = json!(id); }
        for (field, pointer) in &rules.fields {
            entry[field] = definition.pointer(pointer).ok_or_else(fail)?.clone();
        }
        // 能力只取共享资料；字段名与缺省值由 Adapter 决定。 / Shared metadata supplies capabilities; Adapter rules own native names and defaults.
        let reasoning = &definition["capabilityOptions"]["reasoning"];
        if let Some(field) = rules.capability_fields.get("reasoningLevels") {
            if let Some(levels) = reasoning["effortLevels"].as_array() {
                entry[field] = json!(levels.iter().map(|level| json!({"effort": level, "description": level})).collect::<Vec<_>>());
            }
        }
        if let Some(field) = rules.capability_fields.get("defaultReasoning") {
            if let Some(default) = reasoning["defaultEffort"].as_str() { entry[field] = json!(default); }
            // 模板默认值必须属于该模型的已知档位，不推断厂商默认值。 / Keep template defaults within known levels without claiming vendor defaults.
            if let Some(levels) = reasoning["effortLevels"].as_array() {
                if !levels.contains(&entry[field]) {
                    if let Some(first) = levels.first() { entry[field] = first.clone(); }
                }
            }
        }
        if let Some(field) = rules.capability_fields.get("inputModalities") {
            if let Some(modalities) = definition["inputModalities"].as_array() {
                entry[field] = json!(modalities.iter().filter(|value| value.as_str().is_some_and(|id| rules.supported_input_modalities.iter().any(|allowed| allowed == id))).collect::<Vec<_>>());
            }
        }
        if let Some(overrides) = rules.model_overrides.get(id).and_then(Value::as_object) {
            for (field, value) in overrides { entry[field] = value.clone(); }
        }
        Ok(entry)
    }).collect::<Result<Vec<_>, AppError>>()?;
    encode(&json!({"models": entries}))
}

// 仅转换原生配置值，保留请求及绑定中的原始型号。 / Transform native values only; retain raw IDs in requests and bindings.
fn native_model_id(model: &str, provider: &str, catalog: &Value, rule: Option<&ModelContextSuffix>) -> String {
    let Some(rule) = rule else { return model.into() };
    if !model.ends_with(&rule.suffix)
        && catalog["providers"][provider]["models"][model]["parameters"]["contextWindow"]
            .as_u64().is_some_and(|tokens| tokens >= rule.min_tokens)
    {
        format!("{}{}", model, rule.suffix)
    } else {
        model.into()
    }
}

#[derive(Clone, Deserialize)]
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
    let mut rules: Rules = serde_json::from_value(
        all.get(&target.agent_id)
            .and_then(|v| v.get("apiConfiguration"))
            .cloned()
            .ok_or_else(AppError::unsupported)?,
    )
    .map_err(|_| fail())?;
    // 路径模板来自 Adapter，替换值仅来自内置 Service 映射。 / Resolve Adapter paths only from bundled service mappings.
    let templates = rules.protocols.clone();
    for (service_id, service) in integration(&target.agent_id)?.services {
        for (mode, field) in [("official", "nativeProviderId"), ("custom", "customProviderId")] {
            if let Some(provider) = service[field].as_str() {
                for (protocol, template) in &templates {
                    let mut resolved = template.clone();
                    for path in resolved.fields.values_mut().chain(resolved.remove_paths.iter_mut()) {
                        for part in path { if part == "{provider}" { *part = provider.into(); } }
                    }
                    resolved.constants = resolved.constants.into_iter().map(|(key, value)| (key.replace("{provider}", provider), value)).collect();
                    rules.protocols.insert(format!("{protocol}:{service_id}:{mode}"), resolved);
                }
            }
        }
    }
    let (root, path, lock_path) = match target.scope.as_str() {
        "user" if target.project_path.is_none() && api_scope_supported(&target.agent_id, "user") => (
            fs::canonicalize(home).map_err(|_| fail())?,
            rules.user_path.clone(),
            format!(".ageneat/agents/{}/agent-lock.json", target.agent_id),
        ),
        "project" if api_scope_supported(&target.agent_id, "project") => (
            project_root(home, target.project_path.as_deref().ok_or_else(fail)?)?,
            rules
                .project_path
                .clone()
                .ok_or_else(AppError::unsupported)?,
            format!(".ageneat/{}/project-lock.json", target.agent_id),
        ),
        _ => return Err(AppError::invalid_request()),
    };
    // 复用安装扫描结果；原生字段由 Adapter 声明。 / Reuse discovery; Adapter owns native fields.
    if target.scope == "user" && !rules.desktop_constants.is_empty()
        && super::agent_discovery::read_installations(home)?.get(&target.agent_id)
            .and_then(|agent| agent.editions.get("desktop")).is_some_and(|edition| edition.installed)
    {
        for protocol in rules.protocols.values_mut() {
            protocol.constants.extend(rules.desktop_constants.clone());
        }
    }
    let id = super::filesystem::sha256_path_component(format!("{}:{}:{}", root.display(), target.agent_id, target.scope).as_bytes());
    let journal = guard(
        home,
        &format!(".ageneat/tmp/api-config-operations/{id}/pending.json"),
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
                Value::Array(values) => {
                    let mut array = toml_edit::Array::new();
                    for value in values { array.push(value.as_str().ok_or_else(fail)?); }
                    toml_edit::value(array)
                },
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
        let value = values.get(key).ok_or_else(fail)?;
        patches.push((path.clone(), (!value.is_null()).then(|| value.clone())));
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
    supported_auth_modes: Vec<String>,
    services: BTreeMap<String, Value>,
}
// 与前端共享作用域声明，后端仍独立校验原生路径与协议。 / Share scope declarations; independently validate native paths and protocols.
fn api_scope_supported(agent: &str, scope: &str) -> bool {
    static CONFIG: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    CONFIG.get_or_init(|| serde_json::from_str(include_str!("../../../src/app/agent-config.json")).expect("Invalid bundled agent config"))
        .get("agents").and_then(|v| v.get(agent)).and_then(|v| v.get("apiConfiguration")).and_then(|v| v.get(scope)).is_some_and(Value::is_object)
}

fn integration(agent: &str) -> Result<Integration, AppError> {
    for source in [
        include_str!("../../../src/domain/providers/integrations/claude.json"),
        include_str!("../../../src/domain/providers/integrations/codex.json"),
        include_str!("../../../src/domain/providers/integrations/pi.json"),
    ] {
        let value: Integration = serde_json::from_str(source).map_err(|_| fail())?;
        if value.agent_id == agent {
            return Ok(value);
        }
    }
    Err(AppError::unsupported())
}

pub(crate) fn native_service_rule(agent: &str, service: &str) -> Result<Value, AppError> {
    integration(agent)?.services.get(service).cloned().ok_or_else(AppError::unsupported)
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
    let model_catalog = super::model_catalog::for_service(service).map_err(|_| fail())?;
    let models: Vec<&str> = std::iter::once(request.model.as_str()).chain(request.roles.values().map(String::as_str)).chain(request.catalog_models.iter().flatten().map(String::as_str)).collect();
    if !integration.services.contains_key(&request.service_id)
        || integration.services[&request.service_id]["protocol"].as_str().map(Ok).unwrap_or_else(|| select_model_protocol(&integration, service, &model_catalog, &models))? != request.protocol
    {
        return Err(AppError::unsupported());
    }
    // 只有有效官方快照使用原生标识；降级资料与自定义配置均隔离。 / Only official snapshots use native IDs; fallback and custom definitions stay isolated.
    let provider_mode = if request.native_catalog_hash.is_some() { "official" } else { "custom" };
    let mut resolved_rules = ctx.rules.protocols.get(&format!("{}:{}:{}", request.protocol, request.service_id, provider_mode)).or_else(|| ctx.rules.protocols.get(&request.protocol)).ok_or_else(AppError::unsupported)?.clone();
    let rules = &resolved_rules;
    let service_rule = &integration.services[&request.service_id];
    if request.adaptation_mode.as_deref().is_some_and(|mode| !["official", "custom"].contains(&mode))
        || (request.adaptation_mode.is_some() && !service_rule["nativeProviderId"].is_string())
        || (request.adaptation_mode.as_deref() == Some("official") && !service_rule["officialCatalog"].is_object())
        || (request.native_catalog_hash.is_some() && request.adaptation_mode.as_deref() != Some("official"))
    { return Err(AppError::invalid_request()); }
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
    // 无静态能力资料的服务使用原生默认目录，不伪造模型参数。 / Use native defaults when verified catalog metadata is unavailable.
    let supports_model_list = ctx.rules.model_catalog.is_some() || rules.fields.contains_key("inlineModels");
    let catalog_models = if supports_model_list {
        let presets: Value = serde_json::from_str(include_str!("../../../src/domain/providers/integrations/generic.json")).map_err(|_| fail())?;
        let selected = request.catalog_models.clone().unwrap_or_else(|| vec![request.model.clone()]);
        if request.scope != "user" || selected.is_empty() || selected.len() > presets["maxModelSlots"].as_u64().ok_or_else(fail)? as usize
            || !selected.contains(&request.model)
            || selected.iter().any(|id| id.trim().is_empty() || id.len() > 256 || id.chars().any(char::is_control) || !model_allows_protocol(&model_catalog, service, id, &request.protocol))
            || selected.iter().collect::<std::collections::BTreeSet<_>>().len() != selected.len()
        { return Err(AppError::invalid_request()); }
        selected
    } else {
        if request.catalog_models.as_ref().is_some_and(|models| !models.is_empty()) { return Err(AppError::invalid_request()); }
        vec![]
    };
    let use_catalog = ctx.rules.model_catalog.as_ref().is_some_and(|catalog_rules| catalog_models.iter().all(|id| {
        let definition = &model_catalog["providers"][&entry.provider_id]["models"][id];
        definition.is_object() && catalog_rules.fields.values().chain(catalog_rules.required_metadata.iter()).all(|pointer| definition.pointer(pointer).is_some())
    }));
    // 多型号不能静默退化为单型号。 / Never silently reduce a multi-model selection to one model.
    if ctx.rules.model_catalog.is_some() && !use_catalog && catalog_models.len() > 1 { return Err(AppError::unsupported()); }
    let role_keys: Vec<_> = rules
        .fields
        .keys()
        .filter(|k| !["secret", "baseUrl", "model", "default", "catalogPath", "inlineModels"].contains(&k.as_str()))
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
    let native_model = |model: &str| native_model_id(model, &entry.provider_id, &model_catalog, ctx.rules.model_context_suffix.as_ref());
    let mut values: BTreeMap<String, Value> = request
        .roles
        .iter()
        .map(|(k, v)| (k.clone(), json!(native_model(v))))
        .collect();
    values.insert("model".into(), json!(native_model(&request.model)));
    values.insert("default".into(), json!(native_model(&request.model)));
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
    // 内联目录只写实际选择的型号；不推测能力，也不接触认证文件。 / Inline catalogs contain selected IDs only and never touch authentication files.
    let mut native_cache_change = None;
    let native_models = if let Some(hash) = &request.native_catalog_hash {
        let models = super::native_model_catalog::snapshot(home, &request.agent_id, &request.service_id, hash)?;
        if !models.iter().any(|model| model["id"] == request.model) { return Err(AppError::invalid_request()); }
        let cache_path = ctx.rules.native_catalog_cache_path.as_ref().ok_or_else(AppError::unsupported)?;
        let before = read(&guard(&ctx.root, cache_path)?)?;
        let mut cache: Value = serde_json::from_str(before.as_deref().unwrap_or("{}")).map_err(|_| fail())?;
        let provider = service_rule["nativeProviderId"].as_str().ok_or_else(fail)?;
        if !cache.is_object() { return Err(fail()); }
        // 保留官方版本时间，让 Pi 正确比较内置目录并继续刷新。 / Preserve upstream timestamps for Pi freshness checks and future refreshes.
        let downloaded = super::native_model_catalog::native_entry(home, &request.agent_id, &request.service_id, hash)?;
        if cache[provider]["lastModified"].as_i64().unwrap_or(0) <= downloaded["lastModified"].as_i64().unwrap_or(0) {
            cache[provider] = downloaded;
        }
        native_cache_change = Some(Change { path: cache_path.clone(), before, after: encode(&cache)? });
        Value::Null
    } else { inline_models(request, &catalog_models, rules.fields.contains_key("inlineModels"))? };
    values.insert("inlineModels".into(), native_models);
    let secret = if ctx.rules.secret_encoding.as_deref() == Some("dollarExpression") {
        let escaped = entry.value.replace('$', "$$");
        if escaped.starts_with('!') { format!("${escaped}") } else { escaped }
    } else { entry.value.clone() };
    values.insert("secret".into(), json!(secret));
    let catalog_change = if let Some(catalog_rules) = ctx.rules.model_catalog.as_ref().filter(|_| use_catalog) {
        if rules.fields.get("catalogPath") != Some(&catalog_rules.config_field) { return Err(fail()); }
        let path = catalog_path(&request.agent_id, key_id, catalog_rules)?;
        let absolute = guard(&ctx.root, &path)?;
        let after = catalog_contents(catalog_rules, &model_catalog, &entry.provider_id, &catalog_models)?;
        values.insert("catalogPath".into(), json!(absolute.to_string_lossy()));
        Some(Change { path, before: read(&absolute)?, after })
    } else {
        // 切换到动态型号时移除旧目录引用。 / Remove stale catalog references when switching to dynamic models.
        if rules.fields.contains_key("catalogPath") { values.insert("catalogPath".into(), Value::Null); }
        None
    };
    let catalog_change = native_cache_change.or(catalog_change);
    let before = read(&guard(&ctx.root, &ctx.path)?)?;
    if request.native_catalog_hash.is_some() {
        // 官方模式仅保留认证；Provider 根节点替换由 Adapter 声明。 / Official mode writes credentials only; Adapter declares provider-root replacement.
        resolved_rules.fields.retain(|key, _| key == "secret");
        resolved_rules.constants.clear();
    }
    let rules = &resolved_rules;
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
        catalog_models: catalog_models.clone(),
        target_path: ctx.path.clone(),
        managed_fields: fields.clone(),
    };
    let changed = before.as_deref() != Some(&after) || previous.as_ref() != Some(&binding)
        || catalog_change.as_ref().is_some_and(|c| c.before.as_deref() != Some(&c.after));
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
            &catalog_change,
            &after,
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
        ].into_iter().chain(catalog_change).collect(),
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
        for change in journal.changes.iter().skip(2).chain(journal.changes.iter().take(2)) {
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
    let slot_path = if target.scope == "project" { format!(".ageneat/{}/api-configurations.json", target.agent_id) } else { format!(".ageneat/agents/{}/api-configurations.json", target.agent_id) };
    let paths: Vec<&str> = journal.changes.iter().map(|c| c.path.as_str()).collect();
    let catalog_index = ctx.rules.model_catalog.as_ref().and_then(|rules| {
        let path = paths.get(2)?;
        let prefix = format!(".ageneat/agents/{}/{}", target.agent_id, rules.file_prefix);
        let key = path.strip_prefix(&prefix)?.strip_suffix("-models.json")?;
        (catalog_path(&target.agent_id, key, rules).ok().as_deref() == Some(*path)).then_some(2)
    });
    if let Some(index) = catalog_index {
        if target.scope != "user" { return Err(fail()); }
        let lock: Value = serde_json::from_str(&journal.changes.get(1).ok_or_else(fail)?.after).map_err(|_| fail())?;
        let key = lock["apiConfiguration"]["resourceId"].as_str().and_then(|id| id.strip_prefix("apiKey/")).ok_or_else(fail)?;
        if catalog_path(&target.agent_id, key, ctx.rules.model_catalog.as_ref().ok_or_else(fail)?)? != paths[index] { return Err(fail()); }
    }
    let native_cache_index = ctx.rules.native_catalog_cache_path.as_ref().and_then(|path| (target.scope == "user" && paths.get(2) == Some(&path.as_str())).then_some(2));
    let plain_paths: Vec<&str> = paths.iter().enumerate().filter(|(i, _)| Some(*i) != catalog_index && Some(*i) != native_cache_index).map(|(_, p)| *p).collect();
    let config_write = plain_paths == vec![ctx.path.as_str(), ctx.lock_path.as_str()]
        || plain_paths == vec![ctx.path.as_str(), ctx.lock_path.as_str(), slot_path.as_str()];
    let management_only = catalog_index.is_none() && native_cache_index.is_none() && (paths == vec![slot_path.as_str()]
        || paths == vec![ctx.lock_path.as_str(), slot_path.as_str()]);
    if encode(&journal.target)? != encode(target)? || !(config_write || management_only) {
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

#[path = "agent_api_settings.rs"]
pub(crate) mod agent_settings;
