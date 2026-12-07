use crate::errors::AppError;
use super::path_guard::AgentBoundary;
use serde_json::{json, Value};

fn canonical(source: &str, rules: &AgentBoundary, user: bool) -> String {
    if !user || source.contains(':') || source.starts_with(['~', '/']) { source.into() } else { format!("~/{}/{}", rules.scan_root, source.strip_prefix("./").unwrap_or(source)) }
}
// 同一路径的不同拼写共享开关；执行端独立解析。 / Resolve aliases independently before updating all references.
fn extension_identity(source: &str, rules: &AgentBoundary, user: bool, home: Option<&std::path::Path>, root: Option<&std::path::Path>) -> String {
    let mut path = source.replace('\\', "/");
    if let Some(rest) = path.strip_prefix("//?/") { path = rest.to_owned(); }
    let home = home.map(|p| p.to_string_lossy().replace('\\', "/"));
    if path.starts_with("~/") && home.is_some() {
        path = format!("{}/{}", home.as_ref().unwrap(), &path[2..]);
    } else if !path.starts_with('/') && !path.starts_with("~/") && !path.as_bytes().get(1).is_some_and(|b| *b == b':') {
        let base = if user {
            format!("{}/{}", home.as_deref().unwrap_or("~"), rules.scan_root)
        } else if let Some(root) = root {
            let parent = std::path::Path::new(rules.project_plugin_config_path.as_deref().unwrap_or("")).parent().unwrap_or(std::path::Path::new(""));
            root.join(parent).to_string_lossy().replace('\\', "/")
        } else { ".".into() };
        path = format!("{base}/{path}");
    }
    let prefix = if path.starts_with('/') { "/" } else { "" };
    let mut parts = Vec::new();
    for part in path.split('/') {
        if part.is_empty() || part == "." { continue; }
        if part == ".." && !parts.is_empty() && parts.last() != Some(&"..") { parts.pop(); }
        else { parts.push(part); }
    }
    format!("{prefix}{}", parts.join("/"))
}
pub(crate) fn source(value: &Value) -> Option<&str> { value.as_str().or_else(|| value.get("source")?.as_str()) }

// 过滤式插件的停用保存原值；执行端独立重建期望值，拒绝夹带其他配置修改。 / Save native filters and independently reconstruct the only allowed state change.
pub(crate) fn toggle(document: &mut Value, rules: &AgentBoundary, identifier: &str, enabled: bool, user: bool) -> Result<(), AppError> {
    toggle_at(document, rules, identifier, enabled, user, None, None)
}
pub(crate) fn toggle_at(document: &mut Value, rules: &AgentBoundary, identifier: &str, enabled: bool, user: bool, home: Option<&std::path::Path>, root: Option<&std::path::Path>) -> Result<(), AppError> {
    let fail = AppError::precondition_failed;
    if rules.plugin_state_strategy.as_deref() == Some("resourceFilters") && identifier.starts_with("extension:") {
        let path = identifier.strip_prefix("extension:").unwrap();
        if path.is_empty() || path.starts_with("builtin:") || path.contains(['*', '?', '[', ']', '{', '}']) { return Err(AppError::unsupported()); }
        let entries = document.get_mut("extensions").and_then(Value::as_array_mut).ok_or_else(fail)?;
        let identity = extension_identity(path, rules, user, home, root);
        let matches = |value: &Value| value.as_str().is_some_and(|value| extension_identity(value.trim_start_matches(['+', '-']), rules, user, home, root) == identity);
        if !entries.iter().any(matches) { return Err(fail()); }
        for entry in entries.iter_mut().filter(|value| matches(value)) {
            *entry = json!(format!("{}{}", if enabled { "+" } else { "-" }, entry.as_str().unwrap().trim_start_matches(['+', '-'])));
        }
        return Ok(());
    }
    let key = rules.plugin_config_key.as_deref().ok_or_else(fail)?;
    if rules.plugin_state_strategy.as_deref() != Some("resourceFilters") {
        let mut target = document.get_mut(key).and_then(|group| group.get_mut(identifier)).ok_or_else(fail)?;
        for field in &rules.plugin_enabled_path { target = target.get_mut(field).ok_or_else(fail)?; }
        if !target.is_boolean() { return Err(fail()); }
        *target = json!(enabled);
        return Ok(());
    }
    let entries = document.get_mut(key).and_then(Value::as_array_mut).ok_or_else(fail)?;
    if entries.iter().filter(|entry| source(entry).is_some_and(|value| canonical(value, rules, user) == identifier)).count() != 1 { return Err(fail()); }
    let entry = entries.iter_mut().find(|entry| source(entry).is_some_and(|value| canonical(value, rules, user) == identifier)).ok_or_else(fail)?;
    if [".ts", ".js", ".mts", ".mjs", ".cts", ".cjs"].iter().any(|suffix| identifier.ends_with(suffix)) || entry.get("autoload") == Some(&json!(false)) { return Err(AppError::unsupported()); }
    if entry.is_string() { *entry = json!({"source": source(entry).unwrap()}); }
    let object = entry.as_object_mut().ok_or_else(fail)?;
    let restore_key = rules.plugin_restore_key.as_deref().ok_or_else(fail)?;
    if rules.plugin_filter_fields.iter().filter_map(|field| object.get(field)).any(|value| !value.as_array().is_some_and(|items| items.iter().all(Value::is_string))) { return Err(fail()); }
    let disabled = rules.plugin_filter_fields.iter().all(|field| object.get(field).and_then(Value::as_array).is_some_and(Vec::is_empty));
    if enabled {
        if let Some(saved) = object.get(restore_key).cloned() {
            if !disabled { return Err(fail()); }
            let saved = saved.as_object().ok_or_else(fail)?;
            if saved.iter().any(|(key, value)| !rules.plugin_filter_fields.contains(key) || !value.as_array().is_some_and(|items| items.iter().all(Value::is_string))) { return Err(fail()); }
            for field in &rules.plugin_filter_fields { if let Some(value) = saved.get(field) { object.insert(field.clone(), value.clone()); } else { object.remove(field); } }
            object.remove(restore_key);
        } else if disabled { for field in &rules.plugin_filter_fields { object.remove(field); } }
    } else if !disabled {
        if object.contains_key(restore_key) { return Err(fail()); }
        let saved: serde_json::Map<String, Value> = rules.plugin_filter_fields.iter().filter_map(|field| object.get(field).map(|value| (field.clone(), value.clone()))).collect();
        // 默认加载不生成空恢复记录。 / Default loading needs no empty restore record.
        if !saved.is_empty() { object.insert(restore_key.into(), Value::Object(saved)); }
        for field in &rules.plugin_filter_fields { object.insert(field.clone(), json!([])); }
    }
    if object.len() == 1 && object.contains_key("source") { *entry = object["source"].clone(); }
    Ok(())
}

pub(crate) fn keyed(mut document: Value, rules: &AgentBoundary) -> Result<Value, AppError> {
    if rules.plugin_state_strategy.as_deref() != Some("resourceFilters") { return Ok(document); }
    let key = rules.plugin_config_key.as_deref().ok_or_else(AppError::invalid_request)?;
    let mut map = serde_json::Map::new();
    if let Some(entries) = document.get(key) {
        for entry in entries.as_array().ok_or_else(AppError::invalid_request)? {
            let id = source(entry).filter(|id| !id.is_empty()).ok_or_else(AppError::invalid_request)?;
            if map.insert(id.into(), entry.clone()).is_some() { return Err(AppError::invalid_request()); }
        }
    }
    if let Some(entries) = document.get("extensions") {
        for entry in entries.as_array().ok_or_else(AppError::invalid_request)? {
            let value = entry.as_str().ok_or_else(AppError::invalid_request)?;
            let id = format!("extension:{}", value.trim_start_matches(['+', '-']));
            if map.insert(id, entry.clone()).is_some() { return Err(AppError::invalid_request()); }
        }
        document.as_object_mut().ok_or_else(AppError::invalid_request)?.remove("extensions");
    }
    document[key] = Value::Object(map);
    Ok(document)
}

pub(crate) fn remove(document: &mut Value, rules: &AgentBoundary, id: &str) -> Result<(), AppError> {
    if rules.plugin_state_strategy.as_deref() == Some("resourceFilters") && id.starts_with("extension:") {
        if let Some(entries) = document.get_mut("extensions") { entries.as_array_mut().ok_or_else(AppError::invalid_request)?.retain(|entry| entry.as_str().map(|value| format!("extension:{}", value.trim_start_matches(['+', '-']))) != Some(id.into())); }
        return Ok(());
    }
    let key = rules.plugin_config_key.as_deref().ok_or_else(AppError::invalid_request)?;
    if let Some(group) = document.get_mut(key) {
        if rules.plugin_state_strategy.as_deref() == Some("resourceFilters") {
            group.as_array_mut().ok_or_else(AppError::invalid_request)?.retain(|entry| source(entry) != Some(id));
        } else { group.as_object_mut().ok_or_else(AppError::invalid_request)?.remove(id); }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extension_aliases_toggle_together_in_both_scopes() {
        let rules = super::super::path_guard::boundary("piAgent").unwrap();
        let home = std::path::Path::new("/Users/test");
        let root = std::path::Path::new("/work/demo");
        for user in [true, false] {
            let base = if user { "/Users/test/.pi/agent" } else { "/work/demo/.pi" };
            let absolute = format!("{base}/learning/hello.ts");
            let mut value = json!({"extensions":[absolute, "-learning/./hello.ts", "+learning/sub/../hello.ts", "package/hello.ts"], "other":true});
            for enabled in [false, true] {
                toggle_at(&mut value, rules, &format!("extension:{absolute}"), enabled, user, Some(home), Some(root)).unwrap();
                let sign = if enabled { "+" } else { "-" };
                assert_eq!(value["extensions"], json!([format!("{sign}{absolute}"), format!("{sign}learning/./hello.ts"), format!("{sign}learning/sub/../hello.ts"), "package/hello.ts"]));
                assert_eq!(value["other"], true);
            }
        }
    }
    #[test]
    fn default_packages_do_not_generate_restore_records() {
        let rules = super::super::path_guard::boundary("piAgent").unwrap();
        for entry in [json!("npm:demo"), json!({"source":"npm:demo","custom":"keep"})] {
            let mut value = json!({"packages":[entry]});
            toggle(&mut value, rules, "npm:demo", false, true).unwrap();
            assert!(value["packages"][0].get("usercustomsrestore").is_none());
            toggle(&mut value, rules, "npm:demo", true, true).unwrap();
            assert!(rules.plugin_filter_fields.iter().all(|field| value["packages"][0].get(field).is_none()));
            assert!(value["packages"][0].get("usercustomsrestore").is_none());
        }
    }
    #[test]
    fn filters_round_trip_preserves_omissions_and_external_fields() {
        let rules = super::super::path_guard::boundary("piAgent").unwrap();
        let original = json!({"theme":"keep","packages":[{"source":"npm:demo","skills":[],"extensions":["+one.ts"],"custom":42},"npm:keep"]});
        let mut value = original.clone();
        toggle(&mut value, rules, "npm:demo", false, true).unwrap();
        assert_eq!(value["packages"][0]["usercustomsrestore"], json!({"skills":[],"extensions":["+one.ts"]}));
        let disabled = value.clone();
        toggle(&mut value, rules, "npm:demo", false, true).unwrap();
        assert_eq!(value, disabled);
        toggle(&mut value, rules, "npm:demo", true, true).unwrap();
        assert_eq!(value, original);
        value = disabled;
        value["packages"][0]["skills"] = json!(["external"]);
        assert!(toggle(&mut value, rules, "npm:demo", true, true).is_err());
    }
    #[test]
    fn explicit_extensions_switch_without_relocating_relative_paths() {
        let rules = super::super::path_guard::boundary("piAgent").unwrap();
        let mut value = json!({"extensions":["learning/hello.ts","builtin:mcp"],"theme":"keep"});
        toggle(&mut value, rules, "extension:~/.pi/agent/learning/hello.ts", false, true).unwrap();
        assert_eq!(value["extensions"], json!(["-learning/hello.ts","builtin:mcp"]));
        assert!(toggle(&mut value, rules, "extension:builtin:mcp", false, true).is_err());
        toggle(&mut value, rules, "extension:~/.pi/agent/learning/hello.ts", true, true).unwrap();
        assert_eq!(value["extensions"][0], "+learning/hello.ts");
        let mut invalid = json!({"packages":[{"source":"npm:demo","extensions":[],"skills":[],"prompts":[],"themes":[],"usercustomsrestore":{"skills":"invalid"}}]});
        assert!(toggle(&mut invalid, rules, "npm:demo", true, true).is_err());
    }
    #[test]
    fn duplicate_sources_and_nonfilterable_entries_are_rejected() {
        let rules = super::super::path_guard::boundary("piAgent").unwrap();
        for entry in [json!({"source":"npm:demo","autoload":false}),json!("./demo.ts")] {
            let id = source(&entry).unwrap().to_owned();
            assert!(toggle(&mut json!({"packages":[entry]}), rules, &id, false, true).is_err());
        }
        assert!(keyed(json!({"packages":["npm:demo",{"source":"npm:demo"}]}), rules).is_err());
    }
}

// 子项只允许修改声明的过滤字段，来源、其他包和无关设置必须保持不变。 / Child switches may change only declared filters, never sources or unrelated settings.
pub(crate) fn set_filters(document: &mut Value, rules: &AgentBoundary, identifier: &str, filters: &std::collections::BTreeMap<String, Vec<String>>, user: bool) -> Result<(), AppError> {
    if rules.plugin_state_strategy.as_deref() != Some("resourceFilters") || identifier.starts_with("extension:") || filters.len() != rules.plugin_filter_fields.len() { return Err(AppError::invalid_request()); }
    for (field, paths) in filters {
        if !rules.plugin_filter_fields.contains(field) || paths.len() > 4096 { return Err(AppError::invalid_request()); }
        let mut unique = std::collections::HashSet::new();
        for path in paths {
            let path = path.strip_prefix('-').ok_or_else(AppError::invalid_request)?;
            if path.is_empty() || path.len() > 2048 || path.starts_with(['/', '+', '-', '~']) || path.contains(['\\', ':', '*', '?', '[', ']', '{', '}', '!']) || path.chars().any(char::is_control) || path.split('/').any(|p| p.is_empty() || p == "." || p == "..") || !unique.insert(path) { return Err(AppError::invalid_request()); }
        }
    }
    let mut validated = document.clone();
    toggle(&mut validated, rules, identifier, false, user)?;
    let key = rules.plugin_config_key.as_deref().ok_or_else(AppError::invalid_request)?;
    let entry = document.get_mut(key).and_then(Value::as_array_mut).and_then(|entries| entries.iter_mut().find(|entry| source(entry).is_some_and(|source| canonical(source, rules, user) == identifier))).ok_or_else(AppError::invalid_request)?;
    if entry.is_string() { *entry = json!({"source": source(entry).unwrap()}); }
    let object = entry.as_object_mut().ok_or_else(AppError::invalid_request)?;
    for (field, paths) in filters {
        if paths.is_empty() { object.remove(field); }
        else { object.insert(field.clone(), json!(paths)); }
    }
    object.remove(rules.plugin_restore_key.as_deref().ok_or_else(AppError::invalid_request)?);
    if object.len() == 1 && object.contains_key("source") { *entry = object["source"].clone(); }
    Ok(())
}
