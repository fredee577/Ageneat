use super::*;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Slot {
    id: String,
    request: Request,
    #[serde(default)]
    display_names: BTreeMap<String, String>,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Stored {
    slots: Vec<Slot>,
    active_id: Option<String>,
    // 仅保存受管字段摘要，不保存凭据副本。 / Persist a managed-field digest, never credential copies.
    fingerprint: Option<String>,
    #[serde(default)]
    credential_fingerprint: Option<String>,
    #[serde(default)]
    catalog_fingerprint: Option<String>,
    // 保存首次接管前的桌面选项，切回官方时恢复。 / Restore original desktop options on official switch.
    #[serde(default)]
    desktop_before: Option<BTreeMap<String, Option<Value>>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    archived_ids: Vec<String>,
    slots: Vec<Slot>,
    active_id: Option<String>,
    revision: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Apply {
        #[serde(rename = "slotId")]
        slot_id: Option<String>,
        request: Request,
        #[serde(rename = "displayNames", default)]
        display_names: BTreeMap<String, String>,
    },
    CatalogPreview {
        #[serde(rename = "resourceId")]
        resource_id: String,
        #[serde(rename = "serviceId")]
        service_id: String,
    },
    Official,
    Remove {
        #[serde(rename = "slotId")]
        slot_id: String,
    },
}
#[cfg(test)]
fn target(agent: &str) -> Target {
    Target {
        agent_id: agent.into(),
        scope: "user".into(),
        project_path: None,
    }
}
// 槽位跟随目标根目录隔离，不把项目设置写入用户目录。 / Isolate slots under the target root, never the user root for projects.
fn scoped_state_path(t: &Target) -> String {
    if t.scope == "project" { format!(".ageneat/{}/api-configurations.json", t.agent_id) }
    else { format!(".ageneat/agents/{}/api-configurations.json", t.agent_id) }
}
fn slot_limit(t: &Target) -> usize { if t.scope == "project" { 1 } else { 3 } }
fn pending(home: &Path, t: &Target, ctx: &Context) -> Result<bool, AppError> {
    Ok(if t.scope == "project" { super::super::project::pending(home, &ctx.root.to_string_lossy())? }
    else { super::super::project::pending_agent(home, &t.agent_id)? }.is_some())
}
#[cfg(test)]
fn state_path(agent: &str) -> String { scoped_state_path(&target(agent)) }

fn fingerprint(ctx: &Context, text: Option<&str>) -> Result<String, AppError> {
    let value: Value = match ctx.rules.format.as_str() {
        "json" => serde_json::from_str(text.unwrap_or("{}")).map_err(|_| fail())?,
        "toml" => {
            let v: toml::Value = toml::from_str(text.unwrap_or("")).map_err(|_| fail())?;
            serde_json::to_value(v).map_err(|_| fail())?
        }
        _ => return Err(fail()),
    };
    let mut paths = ctx.rules.official.remove_paths.clone();
    for rules in ctx.rules.protocols.values() {
        paths.extend(rules.fields.values().cloned());
        paths.extend(
            rules
                .constants
                .keys()
                .map(|k| k.split('.').map(String::from).collect()),
        );
        paths.extend(rules.remove_paths.clone());
    }
    paths.extend(ctx.rules.desktop_constants.keys().map(|key| key.split('.').map(String::from).collect()));
    paths.sort();
    paths.dedup();
    // 原生客户端可调整模型与强度；仅从 In use 校验排除，不改变写入和预览。 / Ignore runtime choices only for In use, not writes or previews.
    paths.retain(|path| !ctx.rules.in_use_ignored_paths.contains(path));
    let selected: Vec<_> = paths
        .iter()
        .map(|path| {
            let v = path.iter().try_fold(&value, |v, k| v.get(k));
            (path, v)
        })
        .collect();
    Ok(sha256(encode(&selected)?.as_bytes()))
}
fn read_state(root: &Path, t: &Target) -> Result<(Stored, Option<String>), AppError> {
    let text = read(&guard(root, &scoped_state_path(t))?)?;
    let state: Stored = text
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| fail())?
        .unwrap_or_default();
    if state.slots.len() > slot_limit(t)
        || state.slots.iter().any(|s| {
            s.request.agent_id != t.agent_id
                || s.request.scope != t.scope
                || s.request.project_path != t.project_path
        })
    {
        return Err(fail());
    }
    Ok((state, text))
}
fn revision(state: &Option<String>, native: &Option<String>) -> Result<String, AppError> {
    Ok(sha256(encode(&(state, native))?.as_bytes()))
}
pub(crate) fn load_scoped(home: &Path, t: &Target) -> Result<Settings, AppError> {
    let agent = t.agent_id.as_str();
    let ctx = context(home, t)?;
    if ctx.journal.exists() {
        recover(home, t)?;
    }
    let (mut state, mut before) = read_state(&ctx.root, t)?;
    let native = read(&guard(&ctx.root, &ctx.path)?)?;
    let key_matches = match state.active_id.as_deref() {
        Some("official") | None => true,
        Some(id) => state
            .slots
            .iter()
            .find(|s| s.id == id)
            .and_then(|s| s.request.resource_id.strip_prefix("apiKey/"))
            .and_then(|id| super::super::api_key_registry::read_entry_at_home(home, id).ok())
            .is_some_and(|entry| {
                state.credential_fingerprint.as_ref() == Some(&sha256(entry.value.as_bytes()))
            }),
    };
    let catalog_matches = match (ctx.rules.model_catalog.as_ref(), state.active_id.as_deref()) {
        (Some(rules), Some(id)) if id != "official" => state.slots.iter().find(|s| s.id == id)
            .and_then(|slot| slot.request.resource_id.strip_prefix("apiKey/"))
            .and_then(|key| catalog_path(agent, key, rules).ok())
            .and_then(|path| guard(home, &path).ok())
            .and_then(|path| read(&path).ok().flatten())
            .is_some_and(|text| state.catalog_fingerprint.as_ref() == Some(&sha256(text.as_bytes()))),
        _ => true,
    };
    if state.active_id.is_some()
        && (!catalog_matches || !key_matches
            || state.fingerprint.as_ref() != Some(&fingerprint(&ctx, native.as_deref())?))
    {
        state.active_id = None;
        state.fingerprint = None;
        state.credential_fingerprint = None;
        state.catalog_fingerprint = None;
        let text = encode(&state)?;
        private_write(&guard(&ctx.root, &scoped_state_path(t))?, &text)?;
        before = Some(text);
    }
    Ok(Settings {
        archived_ids: super::super::library_archive::read(home)?
            .entries
            .into_keys()
            .collect(),
        slots: state.slots,
        active_id: state.active_id,
        revision: revision(&before, &native)?,
    })
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    token: String,
    needs_confirmation: bool,
    path: String,
    removed: String,
    written: String,
}
fn parse_config(text: Option<&str>, format: &str) -> Result<Value, AppError> {
    match format {
        "json" => serde_json::from_str(text.unwrap_or("{}")).map_err(|_| fail()),
        "toml" => serde_json::to_value(toml::from_str::<toml::Value>(text.unwrap_or("")).map_err(|_| fail())?).map_err(|_| fail()),
        _ => Err(fail()),
    }
}
fn changed_fields(before: &Value, after: &Value) -> (Value, Value) {
    let mut removed = serde_json::Map::new();
    let mut written = serde_json::Map::new();
    if let (Some(a), Some(b)) = (before.as_object(), after.as_object()) {
        for (key, value) in a {
            match b.get(key) {
                Some(next) if value == next => {},
                Some(next) if value.is_object() && next.is_object() => {
                    let (old, new) = changed_fields(value, next);
                    if old.as_object().is_some_and(|m| !m.is_empty()) { removed.insert(key.clone(), old); }
                    if new.as_object().is_some_and(|m| !m.is_empty()) { written.insert(key.clone(), new); }
                },
                Some(next) => { removed.insert(key.clone(), value.clone()); written.insert(key.clone(), next.clone()); },
                None => { removed.insert(key.clone(), value.clone()); },
            }
        }
        for (key, value) in b { if !a.contains_key(key) { written.insert(key.clone(), value.clone()); } }
    }
    (Value::Object(removed), Value::Object(written))
}
pub(crate) fn prepare_scoped(home: &Path, t: &Target, revision: &str, action: Action) -> Result<Preview, AppError> {
    // 下载前仅展示凭据变更，不生成可执行令牌。 / Pre-download preview is read-only and has no execution token.
    if let Action::CatalogPreview { resource_id, service_id } = &action {
        let ctx = context(home, t)?;
        let service = native_service_rule(&t.agent_id, service_id)?;
        let key = super::super::api_key_registry::read_entry_at_home(home, resource_id.strip_prefix("apiKey/").ok_or_else(fail)?)?;
        if key.service_id != *service_id || !service["officialCatalog"].is_object() || t.scope != "user" { return Err(AppError::invalid_request()); }
        let protocol = service["protocol"].as_str().ok_or_else(fail)?;
        let mut rules = ctx.rules.protocols.get(&format!("{protocol}:{service_id}:official")).ok_or_else(fail)?.clone();
        rules.fields.retain(|name, _| name == "secret");
        rules.constants.clear();
        let before = read(&guard(&ctx.root, &ctx.path)?)?;
        let secret = if ctx.rules.secret_encoding.as_deref() == Some("dollarExpression") {
            let escaped = key.value.replace('$', "$$");
            if escaped.starts_with('!') { format!("${escaped}") } else { escaped }
        } else { key.value };
        let after = patch(before.as_deref(), &ctx.rules.format, &rules, &BTreeMap::from([("secret".into(), json!(secret))]))?;
        let (removed, written) = changed_fields(&parse_config(before.as_deref(), &ctx.rules.format)?, &parse_config(Some(&after), &ctx.rules.format)?);
        return Ok(Preview { token: String::new(), needs_confirmation: false, path: ctx.path, removed: encode(&removed)?, written: encode(&written)? });
    }
    Ok(plan(home, t, revision, action)?.2)
}
fn plan(
    home: &Path,
    t: &Target,
    expected_revision: &str,
    action: Action,
) -> Result<(Context, Journal, Preview), AppError> {
    let agent = t.agent_id.as_str();
    let ctx = context(home, t)?;
    if ctx.journal.exists() || pending(home, t, &ctx)? {
        return Err(fail());
    }
    let (mut state, before_state) = read_state(&ctx.root, t)?;
    let before_native = read(&guard(&ctx.root, &ctx.path)?)?;
    if revision(&before_state, &before_native)? != expected_revision {
        return Err(fail());
    }
    let action_json = encode(&action)?;
    let needs_confirmation = true;
    let changes = match action {
        Action::Apply {
            slot_id,
            request,
            display_names,
        } => {
            if request.agent_id != t.agent_id
                || request.scope != t.scope
                || request.project_path != t.project_path
            {
                return Err(AppError::invalid_request());
            }
            if display_names.iter().any(|(k, v)| {
                !request.roles.contains_key(k) || v.len() > 256 || v.chars().any(char::is_control)
            }) {
                return Err(AppError::invalid_request());
            }
            let index = match &slot_id {
                Some(id) => Some(
                    state
                        .slots
                        .iter()
                        .position(|s| &s.id == id)
                        .ok_or_else(fail)?,
                ),
                None => {
                    if state.slots.len() >= slot_limit(t) {
                        return Err(fail());
                    }
                    None
                }
            };
            if state.slots.iter().any(|s| {
                Some(&s.id) != slot_id.as_ref() && s.request.resource_id == request.resource_id
            }) {
                return Err(fail());
            }
            let mut built = build(home, &request)?;
            if state.desktop_before.is_none() {
                let protocol = &ctx.rules.protocols[&request.protocol];
                let native = parse_config(before_native.as_deref(), &ctx.rules.format)?;
                let originals: BTreeMap<_, _> = ctx.rules.desktop_constants.keys()
                    .filter(|key| protocol.constants.contains_key(*key))
                    .map(|key| (key.clone(), key.split('.').try_fold(&native, |value, part| value.get(part)).cloned()))
                    .collect();
                if !originals.is_empty() { state.desktop_before = Some(originals); }
            }

            // 显示名只写入规则声明的原生字段。 / Display names use only adapter-declared native fields.
            if !display_names.is_empty() {
                let names: BTreeMap<_, _> = display_names
                    .iter()
                    .filter(|(_, v)| !v.trim().is_empty())
                    .map(|(k, v)| (k.clone(), json!(v.trim())))
                    .collect();
                let paths: BTreeMap<_, _> = names
                    .keys()
                    .map(|k| {
                        Ok((
                            k.clone(),
                            ctx.rules
                                .display_name_fields
                                .get(k)
                                .cloned()
                                .ok_or_else(fail)?,
                        ))
                    })
                    .collect::<Result<_, AppError>>()?;
                // 路径须在 Adapter 可管理字段清单中，Rust 不扩大写入范围。 / Keep writes inside the adapter allowlist.
                if paths
                    .values()
                    .any(|p| !ctx.rules.official.remove_paths.contains(p))
                {
                    return Err(AppError::unsupported());
                }
                built.changes[0].after = patch(
                    Some(&built.changes[0].after),
                    &ctx.rules.format,
                    &ProtocolRules {
                        fields: paths,
                        constants: BTreeMap::new(),
                        remove_paths: vec![],
                    },
                    &names,
                )?;
            }
            let id = slot_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            let entry = super::super::api_key_registry::read_entry_at_home(
                home,
                request
                    .resource_id
                    .strip_prefix("apiKey/")
                    .ok_or_else(fail)?,
            )?;
            state.credential_fingerprint = Some(sha256(entry.value.as_bytes()));
            state.catalog_fingerprint = built.changes.get(2).map(|change| sha256(change.after.as_bytes()));
            let slot = Slot {
                id: id.clone(),
                request,
                display_names,
            };
            if let Some(index) = index {
                state.slots[index] = slot;
            } else {
                state.slots.push(slot);
            }
            state.active_id = Some(id);
            built.changes
        }
        Action::Official => {
            if t.scope != "user" { return Err(AppError::unsupported()); }
            if !integration(agent)?
                .supported_auth_modes
                .iter()
                .any(|mode| mode == "officialLogin")
            {
                return Err(AppError::unsupported());
            }
            state.credential_fingerprint = None;
        state.catalog_fingerprint = None;
            let mut after = patch(
                before_native.as_deref(),
                &ctx.rules.format,
                &ctx.rules.official,
                &BTreeMap::new(),
            )?;
            if let Some(originals) = state.desktop_before.take() {
                if originals.keys().any(|key| !ctx.rules.desktop_constants.contains_key(key)) { return Err(fail()); }
                let restore = ProtocolRules {
                    fields: BTreeMap::new(),
                    constants: originals.iter().filter_map(|(key, value)| value.clone().map(|v| (key.clone(), v))).collect(),
                    remove_paths: originals.iter().filter(|(_, value)| value.is_none())
                        .map(|(key, _)| key.split('.').map(String::from).collect()).collect(),
                };
                after = patch(Some(&after), &ctx.rules.format, &restore, &BTreeMap::new())?;
            }
            let lock_before = read(&guard(&ctx.root, &ctx.lock_path)?)?;
            let mut lock: Value =
                serde_json::from_str(lock_before.as_deref().unwrap_or("{}")).map_err(|_| fail())?;
            if lock_before.is_some() {
                serde_json::from_value::<crate::models::project::AgentLock>(lock.clone())
                    .map_err(|_| fail())?;
            }
            if lock_before.is_none() {
                lock = json!({"schemaVersion":"1.0","agentId":agent,"resources":[],"outputs":[]});
            }
            if lock["agentId"].as_str() != Some(agent) {
                return Err(fail());
            }
            lock.as_object_mut()
                .ok_or_else(fail)?
                .remove("apiConfiguration");
            lock["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
            state.active_id = Some("official".into());
            vec![
                Change {
                    path: ctx.path.clone(),
                    before: before_native.clone(),
                    after,
                },
                Change {
                    path: ctx.lock_path.clone(),
                    before: lock_before,
                    after: encode(&lock)?,
                },
            ]
        }
        Action::Remove { .. } | Action::CatalogPreview { .. } => return Err(AppError::invalid_request()),
    };
    state.fingerprint = Some(fingerprint(&ctx, Some(&changes[0].after))?);
    let mut journal = Journal {
        target: t.clone(),
        changes,
    };
    journal.changes.push(Change {
        path: scoped_state_path(t),
        before: before_state,
        after: encode(&state)?,
    });
    // 原生配置、绑定和槽位同一事务，失败统一回滚。 / Commit native settings, binding and slots in one recoverable transaction.
    let token = sha256(encode(&(expected_revision, action_json, &journal.changes[0].after, &journal.changes[1].before, journal.changes.iter().filter(|c| c.path.ends_with("-models.json")).collect::<Vec<_>>()))?.as_bytes());
    let before = parse_config(before_native.as_deref(), &ctx.rules.format)?;
    let after = parse_config(Some(&journal.changes[0].after), &ctx.rules.format)?;
    let (removed, written) = changed_fields(&before, &after);
    let preview_path = if t.scope == "project" { ctx.root.join(&ctx.path).to_string_lossy().into_owned() } else { ctx.path.clone() };
    let preview = Preview { token, needs_confirmation, path: preview_path, removed: encode(&removed)?, written: encode(&written)? };
    Ok((ctx, journal, preview))
}
pub(crate) fn change_scoped(home: &Path, t: &Target, expected_revision: &str, action: Action, confirmation: Option<&str>) -> Result<Settings, AppError> {
    let agent = t.agent_id.as_str();
    if let Action::Remove { slot_id } = &action {
        let ctx = context(home, t)?;
        if ctx.journal.exists() || pending(home, t, &ctx)? { return Err(fail()); }
        let (mut state, before) = read_state(&ctx.root, t)?;
        let native = read(&guard(&ctx.root, &ctx.path)?)?;
        if revision(&before, &native)? != expected_revision { return Err(fail()); }
        let index = state.slots.iter().position(|s| &s.id == slot_id).ok_or_else(fail)?;
        let removed = state.slots.remove(index);
        let lock_before = read(&guard(&ctx.root, &ctx.lock_path)?)?;
        let mut changes = Vec::new();
        if let Some(text) = &lock_before {
            let mut lock: Value = serde_json::from_str(text).map_err(|_| fail())?;
            if t.scope == "project" { serde_json::from_value::<crate::models::project::ProjectLock>(lock.clone()).map_err(|_| fail())?; }
            else { serde_json::from_value::<crate::models::project::AgentLock>(lock.clone()).map_err(|_| fail())?; }
            if lock["agentId"].as_str() != Some(agent) { return Err(fail()); }
            let binding = &lock["apiConfiguration"];
            if binding["resourceId"] == json!(removed.request.resource_id)
                && binding["model"] == json!(removed.request.model)
                && binding["roles"] == json!(removed.request.roles)
            {
                lock.as_object_mut().ok_or_else(fail)?.remove("apiConfiguration");
                lock["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
                changes.push(Change { path: ctx.lock_path.clone(), before: lock_before, after: encode(&lock)? });
            }
        }
        if state.active_id.as_ref() == Some(slot_id) {
            state.active_id = None;
            state.fingerprint = None;
            state.credential_fingerprint = None;
        state.catalog_fingerprint = None;
        }
        // 仅清理管理记录；原生配置不进入事务。 / Remove management records only; never write native settings.
        changes.push(Change { path: scoped_state_path(t), before, after: encode(&state)? });
        commit_changes(home, &ctx, &Journal { target: t.clone(), changes })?;
        return load_scoped(home, t);
    }
    let (ctx, journal, preview) = plan(home, t, expected_revision, action)?;
    // 确认绑定本次字段及凭据快照；外部变化后必须重新预览。 / Bind confirmation to the exact fields and credentials; changes require a new preview.
    if confirmation.is_some_and(|token| token != preview.token) || (preview.needs_confirmation && confirmation != Some(preview.token.as_str())) { return Err(fail()); }
    commit_changes(home, &ctx, &journal)?;
    load_scoped(home, t)
}

fn commit_changes(home: &Path, ctx: &Context, journal: &Journal) -> Result<(), AppError> {
    private_write(&ctx.journal, &encode(journal)?)?;
    let result = (|| {
        for c in journal.changes.iter().skip(2).chain(journal.changes.iter().take(2)) {
            let path = guard(&ctx.root, &c.path)?;
            if read(&path)? != c.before { return Err(fail()); }
            private_write(&path, &c.after)?;
        }
        fs::remove_file(&ctx.journal).map_err(|_| fail())
    })();
    if result.is_err() { let _ = recover(home, &journal.target); }
    result
}

#[cfg(test)]
fn load(home: &Path, agent: &str) -> Result<Settings, AppError> { load_scoped(home, &target(agent)) }
#[cfg(test)]
fn prepare(home: &Path, agent: &str, revision: &str, action: Action) -> Result<Preview, AppError> { prepare_scoped(home, &target(agent), revision, action) }
#[cfg(test)]
fn change_confirmed(home: &Path, agent: &str, revision: &str, action: Action, confirmation: Option<&str>) -> Result<Settings, AppError> { change_scoped(home, &target(agent), revision, action, confirmation) }

#[cfg(test)]
fn change(home: &Path, agent: &str, revision: &str, action: Action) -> Result<Settings, AppError> {
    let token = if matches!(action, Action::Remove { .. }) { None } else { Some(prepare(home, agent, revision, action.clone())?.token) };
    change_confirmed(home, agent, revision, action, token.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Home(PathBuf);
    impl Home {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("agent-api-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&p).unwrap();
            Self(fs::canonicalize(p).unwrap())
        }
        fn request(&self, agent: &str, n: usize) -> Request {
            let key = super::super::super::api_key_registry::create_manual_api_key_at_home(
                &self.0,
                &crate::models::api_key_registry::CreateManualApiKeyRequest {
                    provider_id: "deepseek".into(),
                    service_id: "deepseek-payg".into(),
                    value: format!("test-only-secret-{n}"),
                    ..Default::default()
                },
            )
            .unwrap();
            Request {
                agent_id: agent.into(),
                scope: "user".into(),
                project_path: None,
                resource_id: format!("apiKey/{}", key.record_id),
                service_id: "deepseek-payg".into(),
                protocol: if agent == "claude" {
                    "anthropicMessages"
                } else {
                    "openaiResponses"
                }
                .into(),
                model: "deepseek-flash".into(),
                catalog_models: None,
                inline_models: None,
                adaptation_mode: None,
                native_catalog_hash: None,
                roles: if agent == "claude" {
                    ["opus", "sonnet", "haiku", "fable", "subagent"]
                        .into_iter()
                        .map(|r| (r.into(), "deepseek-flash".into()))
                        .collect()
                } else {
                    BTreeMap::new()
                },
            }
        }
        fn apply(
            &self,
            agent: &str,
            state: &Settings,
            request: Request,
            slot: Option<String>,
        ) -> Settings {
            change(
                &self.0,
                agent,
                &state.revision,
                Action::Apply {
                    slot_id: slot,
                    request,
                    display_names: BTreeMap::new(),
                },
            )
            .unwrap()
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn desktop_efforts_require_discovery_and_restore_original_options() {
        for installed in [false, true] {
            for original in [None, Some(vec!["medium", "xhigh"])] {
                let h = Home::new();
                let settings_path = h.0.join(".ageneat/setting.json");
                private_write(&settings_path, &json!({"agentInstallations":{"codex":{
                    "configRoot":null,"editions":{"desktop":{"installed":installed,"version":null,"manualAdjust":false}}
                }}}).to_string()).unwrap();
                let path = h.0.join(".codex/config.toml");
                let mut text = "[desktop]\nother_option = true\n".to_string();
                if let Some(values) = &original { text.push_str(&format!("enabled-reasoning-efforts = {}\n", json!(values))); }
                private_write(&path, &text).unwrap();
                let request = h.request("codex", 1);
                let initial = load(&h.0, "codex").unwrap();
                let preview = prepare(&h.0, "codex", &initial.revision, Action::Apply {
                    slot_id:None, request:request.clone(), display_names:BTreeMap::new(),
                }).unwrap();
                assert_eq!(preview.written.contains("enabled-reasoning-efforts"), installed);
                let state = h.apply("codex", &initial, request, None);
                let native = parse_config(Some(&fs::read_to_string(&path).unwrap()), "toml").unwrap();
                let expected = if installed { json!(["low","high","max"]) } else { json!(original) };
                assert_eq!(native["desktop"]["enabled-reasoning-efforts"], expected);
                assert!(load(&h.0, "codex").unwrap().active_id.is_some());
                // 卸载桌面端后仍可恢复接管前的值。 / Restore originals even after desktop removal.
                private_write(&settings_path, "{}").unwrap();
                change(&h.0, "codex", &state.revision, Action::Official).unwrap();
                let restored = parse_config(Some(&fs::read_to_string(&path).unwrap()), "toml").unwrap();
                assert_eq!(restored["desktop"]["enabled-reasoning-efforts"], json!(original));
                assert_eq!(restored["desktop"]["other_option"], true);
            }
        }
    }

    #[test]
    fn official_preview_requires_confirmation_and_preserves_unrelated_fields() {
        for (agent, path, text) in [
            ("claude", ".claude/settings.json", r#"{"model":"manual","env":{"ANTHROPIC_AUTH_TOKEN":"local-secret"},"permissions":{"allow":[]}}"#),
            ("codex", ".codex/config.toml", "model = \"manual\"\nsandbox_mode = \"read-only\"\n"),
        ] {
            let h = Home::new();
            private_write(&h.0.join(path), text).unwrap();
            let state = load(&h.0, agent).unwrap();
            let preview = prepare(&h.0, agent, &state.revision, Action::Official).unwrap();
            assert!(preview.needs_confirmation);
            assert!(preview.removed.contains("manual"));
            assert!(!preview.removed.contains("permissions"));
            assert!(!preview.removed.contains("sandbox_mode"));
            assert_eq!(preview.written, "{}");
            assert_eq!(read(&h.0.join(path)).unwrap().as_deref(), Some(text));
            assert!(!h.0.join(state_path(agent)).exists());
            assert!(change_confirmed(&h.0, agent, &state.revision, Action::Official, None).is_err());
            assert!(change_confirmed(&h.0, agent, &state.revision, Action::Official, Some("wrong")).is_err());
            let next = change_confirmed(&h.0, agent, &state.revision, Action::Official, Some(&preview.token)).unwrap();
            assert_eq!(next.active_id.as_deref(), Some("official"));
            assert!(prepare(&h.0, agent, &next.revision, Action::Official).unwrap().needs_confirmation);
            assert!(change_confirmed(&h.0, agent, &next.revision, Action::Official, None).is_err());
            private_write(&h.0.join(path), text).unwrap();
            assert!(change_confirmed(&h.0, agent, &next.revision, Action::Official, Some(&preview.token)).is_err());
            let changed = load(&h.0, agent).unwrap();
            assert!(prepare(&h.0, agent, &changed.revision, Action::Official).unwrap().needs_confirmation);
        }
    }
    #[test]
    fn preview_tracks_action_and_written_credentials() {
        let h = Home::new();
        let state = load(&h.0, "claude").unwrap();
        let action = Action::Apply { slot_id: None, request: h.request("claude", 1), display_names: BTreeMap::new() };
        let preview = prepare(&h.0, "claude", &state.revision, action.clone()).unwrap();
        assert!(preview.needs_confirmation);
        assert!(preview.written.contains("test-only-secret-1"));
        assert!(!h.0.join(".claude/settings.json").exists());
        let other = Action::Apply { slot_id: None, request: h.request("claude", 2), display_names: BTreeMap::new() };
        assert!(change_confirmed(&h.0, "claude", &state.revision, other, Some(&preview.token)).is_err());
        assert!(change_confirmed(&h.0, "claude", &state.revision, action, Some(&preview.token)).is_ok());
    }
    #[test]
    fn slots_replace_limit_and_switch_preserve_credentials() {
        let h = Home::new();
        private_write(&h.0.join(".codex/auth.json"), "official-login-untouched").unwrap();
        private_write(
            &h.0.join(".codex/config.toml"),
            "forced_login_method = \"api\"\n[mcp_servers.demo]\ncommand = \"keep\"\n",
        )
        .unwrap();
        let mut s = load(&h.0, "codex").unwrap();
        assert!(s.active_id.is_none());
        for n in 0..3 {
            s = h.apply("codex", &s, h.request("codex", n), None);
        }
        let request = h.request("codex", 4);
        assert!(change(
            &h.0,
            "codex",
            &s.revision,
            Action::Apply {
                slot_id: None,
                request: request.clone(),
                display_names: BTreeMap::new()
            }
        )
        .is_err());
        let first = s.slots[0].id.clone();
        s = h.apply("codex", &s, request, Some(first.clone()));
        assert_eq!(s.slots.len(), 3);
        assert_eq!(s.active_id.as_deref(), Some(first.as_str()));
        s = change(&h.0, "codex", &s.revision, Action::Official).unwrap();
        assert_eq!(s.active_id.as_deref(), Some("official"));
        let native = fs::read_to_string(h.0.join(".codex/config.toml")).unwrap();
        assert!(native.contains("mcp_servers.demo"));
        assert!(!native.contains("test-only-secret"));
        assert!(!native.contains("forced_login_method"));
        let parsed: toml::Value = toml::from_str(&native).unwrap();
        assert!(parsed.get("model_providers").and_then(|p| p.get("ageneat")).is_none());
        assert!(parsed.get("model_provider").is_none());
        assert!(parsed.get("model_catalog_json").is_none());
        assert_eq!(
            fs::read_to_string(h.0.join(".codex/auth.json")).unwrap(),
            "official-login-untouched"
        );
        s = change(
            &h.0,
            "codex",
            &s.revision,
            Action::Remove { slot_id: first },
        )
        .unwrap();
        assert_eq!(s.slots.len(), 2);
        let stored = fs::read_to_string(h.0.join(state_path("codex"))).unwrap();
        assert!(!stored.contains("test-only-secret"));
    }
    #[test]
    fn official_removes_owned_provider_table_and_preserves_other_providers() {
        for existing in [
            "[model_providers.ageneat]\n",
            "[model_providers.ageneat]\nname = \"DeepSeek\"\nbase_url = \"https://api.deepseek.com\"\n[model_providers.ageneat.http_headers]\ncustom = \"value\"\n",
        ] {
            let h = Home::new();
            let original = format!("model_provider = \"ageneat\"\nmodel_catalog_json = \"/tmp/models.json\"\nmodel = \"deepseek-flash\"\nsandbox_mode = \"read-only\"\n{existing}[model_providers.other]\nname = \"Other\"\nbase_url = \"https://example.com\"\n");
            let path = h.0.join(".codex/config.toml");
            private_write(&path, &original).unwrap();
            let state = load(&h.0, "codex").unwrap();
            let preview = prepare(&h.0, "codex", &state.revision, Action::Official).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), original);
            change_confirmed(&h.0, "codex", &state.revision, Action::Official, Some(&preview.token)).unwrap();
            let result: toml::Value = toml::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
            assert!(result["model_providers"].get("ageneat").is_none());
            assert_eq!(result["model_providers"]["other"]["name"].as_str(), Some("Other"));
            assert_eq!(result["sandbox_mode"].as_str(), Some("read-only"));
            for field in ["model_provider", "model_catalog_json", "model"] {
                assert!(result.get(field).is_none());
            }
        }
    }
    #[test]
    fn switching_managed_api_to_official_always_requires_preview_confirmation() {
        for agent in ["claude", "codex"] {
            let h = Home::new();
            let initial = load(&h.0, agent).unwrap();
            let state = h.apply(agent, &initial, h.request(agent, 1), None);
            let ctx = context(&h.0, &target(agent)).unwrap();
            let before = read(&h.0.join(&ctx.path)).unwrap();
            let preview = prepare(&h.0, agent, &state.revision, Action::Official).unwrap();
            assert!(preview.needs_confirmation);
            assert_ne!(preview.removed, "{}");
            assert!(change_confirmed(&h.0, agent, &state.revision, Action::Official, None).is_err());
            assert_eq!(read(&h.0.join(&ctx.path)).unwrap(), before);
            let next = change_confirmed(&h.0, agent, &state.revision, Action::Official, Some(&preview.token)).unwrap();
            assert_eq!(next.active_id.as_deref(), Some("official"));
        }
    }
    #[test]
    fn every_apply_requires_confirmation_even_for_unchanged_managed_settings() {
        let h = Home::new();
        let initial = load(&h.0, "claude").unwrap();
        let request = h.request("claude", 1);
        let state = h.apply("claude", &initial, request.clone(), None);
        let action = Action::Apply { slot_id: Some(state.slots[0].id.clone()), request, display_names: BTreeMap::new() };
        assert!(prepare(&h.0, "claude", &state.revision, action.clone()).unwrap().needs_confirmation);
        assert!(change_confirmed(&h.0, "claude", &state.revision, action, None).is_err());
    }
    #[test]
    fn removing_active_slot_keeps_native_configuration_and_library_key() {
        for agent in ["claude", "codex"] {
            let h = Home::new();
            let initial = load(&h.0, agent).unwrap();
            let request = h.request(agent, 1);
            let state = h.apply(agent, &initial, request.clone(), None);
            let ctx = context(&h.0, &target(agent)).unwrap();
            let native_before = fs::read(h.0.join(&ctx.path)).unwrap();
            let next = change(&h.0, agent, &state.revision, Action::Remove { slot_id: state.slots[0].id.clone() }).unwrap();
            assert!(next.slots.is_empty());
            assert!(next.active_id.is_none());
            assert_eq!(fs::read(h.0.join(&ctx.path)).unwrap(), native_before);
            let lock: Value = serde_json::from_str(&fs::read_to_string(h.0.join(&ctx.lock_path)).unwrap()).unwrap();
            assert!(lock.get("apiConfiguration").is_none());
            assert!(super::super::super::api_key_registry::read_entry_at_home(&h.0, request.resource_id.strip_prefix("apiKey/").unwrap()).is_ok());
            assert!(prepare(&h.0, agent, &next.revision, Action::Official).unwrap().needs_confirmation);
        }
    }
    #[test]
    fn codex_runtime_model_choices_preserve_in_use_but_provider_changes_clear_it() {
        for (field, replacement) in [
            (vec!["model_provider"], json!("external")),
            (vec!["model_providers", "ageneat", "base_url"], json!("https://example.com")),
            (vec!["model_providers", "ageneat", "experimental_bearer_token"], json!("changed-test-secret")),
        ] {
            let h = Home::new();
            let initial = load(&h.0, "codex").unwrap();
            let request = h.request("codex", 1);
            let state = h.apply("codex", &initial, request, None);
            let path = h.0.join(".codex/config.toml");
            let mut doc = fs::read_to_string(&path).unwrap().parse::<toml_edit::Document>().unwrap();
            doc["model"] = toml_edit::value("deepseek-v4-pro");
            doc["model_reasoning_effort"] = toml_edit::value("max");
            private_write(&path, &doc.to_string()).unwrap();
            assert_eq!(load(&h.0, "codex").unwrap().active_id, state.active_id);
            doc.as_table_mut().remove("model_reasoning_effort");
            assert_eq!(fingerprint(&context(&h.0, &target("codex")).unwrap(), Some(&doc.to_string())).unwrap(),
                fingerprint(&context(&h.0, &target("codex")).unwrap(), Some(&fs::read_to_string(&path).unwrap())).unwrap());
            toml_set(doc.as_table_mut(), &field.into_iter().map(String::from).collect::<Vec<_>>(), Some(replacement)).unwrap();
            private_write(&path, &doc.to_string()).unwrap();
            assert!(load(&h.0, "codex").unwrap().active_id.is_none());
        }
    }

    #[test]
    fn external_managed_changes_clear_in_use_but_unrelated_changes_do_not() {
        let h = Home::new();
        let initial = load(&h.0, "claude").unwrap();
        let s = h.apply("claude", &initial, h.request("claude", 1), None);
        let path = h.0.join(".claude/settings.json");
        let mut v: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        v["permissions"] = json!({"allow":["Read"]});
        private_write(&path, &encode(&v).unwrap()).unwrap();
        assert_eq!(load(&h.0, "claude").unwrap().active_id, s.active_id);
        assert!(change(&h.0, "claude", &s.revision, Action::Official).is_err());
        v["env"]["ANTHROPIC_AUTH_TOKEN"] = json!("external-key");
        private_write(&path, &encode(&v).unwrap()).unwrap();
        let next = load(&h.0, "claude").unwrap();
        assert!(next.active_id.is_none());
        assert_eq!(next.slots.len(), 1);
        assert!(load(&h.0, "claude").unwrap().active_id.is_none());
    }
    #[test]
    fn rejects_duplicate_slots_project_requests_and_unknown_display_fields() {
        let h = Home::new();
        let initial = load(&h.0, "claude").unwrap();
        let request = h.request("claude", 1);
        let s = h.apply("claude", &initial, request.clone(), None);
        assert!(change(
            &h.0,
            "claude",
            &s.revision,
            Action::Apply {
                slot_id: None,
                request: request.clone(),
                display_names: BTreeMap::new()
            }
        )
        .is_err());
        let mut project = request.clone();
        project.scope = "project".into();
        project.project_path = Some("/tmp".into());
        assert!(change(
            &h.0,
            "claude",
            &s.revision,
            Action::Apply {
                slot_id: Some(s.slots[0].id.clone()),
                request: project,
                display_names: BTreeMap::new()
            }
        )
        .is_err());
        assert!(change(
            &h.0,
            "claude",
            &s.revision,
            Action::Apply {
                slot_id: Some(s.slots[0].id.clone()),
                request,
                display_names: BTreeMap::from([("subagent".into(), "bad".into())])
            }
        )
        .is_err());
    }
    #[test]
    fn display_names_follow_adapter_rules_and_official_clears_them() {
        let h = Home::new();
        let initial = load(&h.0, "claude").unwrap();
        let s = change(
            &h.0,
            "claude",
            &initial.revision,
            Action::Apply {
                slot_id: None,
                request: h.request("claude", 1),
                display_names: BTreeMap::from([("sonnet".into(), "Daily".into())]),
            },
        )
        .unwrap();
        let path = h.0.join(".claude/settings.json");
        assert!(fs::read_to_string(&path).unwrap().contains("Daily"));
        assert!(load(&h.0, "claude").unwrap().active_id.is_some());
        change(&h.0, "claude", &s.revision, Action::Official).unwrap();
        assert!(!fs::read_to_string(&path).unwrap().contains("Daily"));
    }
    #[test]
    fn interrupted_three_file_transaction_recovers_slot_and_native_state() {
        let h = Home::new();
        let request = h.request("codex", 1);
        let ctx = context(&h.0, &target("codex")).unwrap();
        let mut changes = build(&h.0, &request).unwrap().changes;
        changes.push(Change {
            path: state_path("codex"),
            before: None,
            after: "pending-slot".into(),
        });
        let journal = Journal {
            target: target("codex"),
            changes,
        };
        private_write(&ctx.journal, &encode(&journal).unwrap()).unwrap();
        for change in &journal.changes {
            private_write(&guard(&ctx.root, &change.path).unwrap(), &change.after).unwrap();
        }
        let state = load(&h.0, "codex").unwrap();
        assert!(state.slots.is_empty());
        assert!(state.active_id.is_none());
        assert!(!h.0.join(".codex/config.toml").exists());
        assert!(!ctx.journal.exists());
    }
    #[test]
    fn external_changes_during_recovery_are_preserved() {
        let h = Home::new();
        let request = h.request("codex", 1);
        let ctx = context(&h.0, &target("codex")).unwrap();
        let journal = Journal {
            target: target("codex"),
            changes: build(&h.0, &request).unwrap().changes,
        };
        private_write(&ctx.journal, &encode(&journal).unwrap()).unwrap();
        private_write(&h.0.join(".codex/config.toml"), "model = \"external\"\n").unwrap();
        assert!(load(&h.0, "codex").is_err());
        assert_eq!(
            fs::read_to_string(h.0.join(".codex/config.toml")).unwrap(),
            "model = \"external\"\n"
        );
        assert!(ctx.journal.exists());
    }
    fn project_target(h: &Home, name: &str) -> Target {
        let path = h.0.join(name);
        fs::create_dir_all(&path).unwrap();
        Target { agent_id: "claude".into(), scope: "project".into(), project_path: Some(path.to_string_lossy().into()) }
    }
    fn project_action(h: &Home, t: &Target, n: usize, slot_id: Option<String>) -> Action {
        let mut request = h.request("claude", n);
        request.scope = t.scope.clone();
        request.project_path = t.project_path.clone();
        Action::Apply { slot_id, request, display_names: BTreeMap::from([("sonnet".into(), "Project model".into())]) }
    }
    #[test]
    fn project_slot_is_isolated_replaceable_and_removable_without_native_changes() {
        let h = Home::new();
        let t = project_target(&h, "first");
        let other = project_target(&h, "second");
        let ctx = context(&h.0, &t).unwrap();
        let state = load_scoped(&h.0, &t).unwrap();
        let action = project_action(&h, &t, 1, None);
        let preview = prepare_scoped(&h.0, &t, &state.revision, action.clone()).unwrap();
        assert!(change_scoped(&h.0, &t, &state.revision, action.clone(), None).is_err());
        let state = change_scoped(&h.0, &t, &state.revision, action, Some(&preview.token)).unwrap();
        assert_eq!(state.slots.len(), 1);
        assert!(state.active_id.is_some());
        assert!(load_scoped(&h.0, &other).unwrap().slots.is_empty());
        assert!(load(&h.0, "claude").unwrap().slots.is_empty());
        assert!(!h.0.join(".claude/settings.local.json").exists());
        assert!(prepare_scoped(&h.0, &t, &state.revision, Action::Official).is_err());
        let extra = project_action(&h, &t, 2, None);
        assert!(prepare_scoped(&h.0, &t, &state.revision, extra).is_err());
        let replace = project_action(&h, &t, 3, Some(state.slots[0].id.clone()));
        let preview = prepare_scoped(&h.0, &t, &state.revision, replace.clone()).unwrap();
        let state = change_scoped(&h.0, &t, &state.revision, replace, Some(&preview.token)).unwrap();
        assert_eq!(state.slots.len(), 1);
        let path = guard(&ctx.root, &ctx.path).unwrap();
        let native = fs::read_to_string(&path).unwrap();
        assert!(native.contains("Project model"));
        let mut edited: Value = serde_json::from_str(&native).unwrap();
        edited["env"]["ANTHROPIC_DEFAULT_SONNET_MODEL"] = json!("external-model");
        private_write(&path, &encode(&edited).unwrap()).unwrap();
        let state = load_scoped(&h.0, &t).unwrap();
        assert!(state.active_id.is_none());
        assert_eq!(state.slots.len(), 1);
        private_write(&path, &native).unwrap();
        let state = load_scoped(&h.0, &t).unwrap();
        let state = change_scoped(&h.0, &t, &state.revision, Action::Remove {slot_id:state.slots[0].id.clone()}, None).unwrap();
        assert!(state.slots.is_empty());
        assert_eq!(fs::read_to_string(path).unwrap(), native);
        let lock: Value = serde_json::from_str(&fs::read_to_string(ctx.root.join(ctx.lock_path)).unwrap()).unwrap();
        assert!(lock.get("apiConfiguration").is_none());
    }
    #[test]
    fn project_scope_rejects_wrong_target_and_recovers_interrupted_changes() {
        let h = Home::new();
        let t = project_target(&h, "project");
        let other = project_target(&h, "other");
        let state = load_scoped(&h.0, &t).unwrap();
        let wrong = project_action(&h, &other, 1, None);
        assert!(prepare_scoped(&h.0, &t, &state.revision, wrong).is_err());
        let action = project_action(&h, &t, 2, None);
        let (ctx, journal, _) = plan(&h.0, &t, &state.revision, action).unwrap();
        private_write(&ctx.journal, &encode(&journal).unwrap()).unwrap();
        for change in &journal.changes {
            private_write(&guard(&ctx.root, &change.path).unwrap(), &change.after).unwrap();
        }
        assert!(load_scoped(&h.0, &t).unwrap().slots.is_empty());
        assert!(!ctx.root.join(&ctx.path).exists());
        assert!(!ctx.root.join(&ctx.lock_path).exists());
        assert!(!ctx.journal.exists());
        let codex = Target {agent_id:"codex".into(), ..t};
        assert!(load_scoped(&h.0, &codex).is_err());
    }
    #[test]
    fn catalog_selection_roundtrips_and_external_changes_clear_active_slot() {
        let h = Home::new();
        let initial = load(&h.0, "codex").unwrap();
        let mut request = h.request("codex", 1);
        request.catalog_models = Some(vec!["deepseek-flash".into()]);
        let state = h.apply("codex", &initial, request.clone(), None);
        assert_eq!(state.slots[0].request.catalog_models, request.catalog_models);
        let ctx = context(&h.0, &target("codex")).unwrap();
        let path = h.0.join(catalog_path("codex", request.resource_id.strip_prefix("apiKey/").unwrap(), ctx.rules.model_catalog.as_ref().unwrap()).unwrap());
        private_write(&path, "{}").unwrap();
        let state = load(&h.0, "codex").unwrap();
        assert!(state.active_id.is_none());
        let state = h.apply("codex", &state, request, Some(state.slots[0].id.clone()));
        let before = read(&path).unwrap();
        let state = change(&h.0, "codex", &state.revision, Action::Remove { slot_id: state.slots[0].id.clone() }).unwrap();
        assert!(state.slots.is_empty());
        assert_eq!(read(&path).unwrap(), before);
    }

    #[test]
    fn catalog_change_after_confirmation_requires_a_new_preview() {
        let h = Home::new();
        let initial = load(&h.0, "codex").unwrap();
        let request = h.request("codex", 1);
        let state = h.apply("codex", &initial, request.clone(), None);
        let action = Action::Apply { slot_id: Some(state.slots[0].id.clone()), request: request.clone(), display_names: BTreeMap::new() };
        let preview = prepare(&h.0, "codex", &state.revision, action.clone()).unwrap();
        let ctx = context(&h.0, &target("codex")).unwrap();
        let path = h.0.join(catalog_path("codex", request.resource_id.strip_prefix("apiKey/").unwrap(), ctx.rules.model_catalog.as_ref().unwrap()).unwrap());
        private_write(&path, "{}").unwrap();
        assert!(change_confirmed(&h.0, "codex", &state.revision, action, Some(&preview.token)).is_err());
        assert_eq!(read(&path).unwrap().as_deref(), Some("{}"));
    }

}
