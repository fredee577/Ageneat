use serde::Deserialize;
use std::collections::HashMap;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProbeConfig {
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub url: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
}

// 导入与探测共用静态分类，不建立连接。 / Import and probe share classification without connecting.
pub(crate) fn transport_kind(config: &ProbeConfig) -> Result<&str, ()> {
    let has_command = config
        .command
        .as_ref()
        .is_some_and(|s| !s.trim().is_empty());
    let has_url = config.url.as_ref().is_some_and(|s| !s.trim().is_empty());
    match (config.kind.as_deref(), has_command, has_url) {
        (None | Some("stdio"), true, false) if config.headers.is_empty() => Ok("stdio"),
        (None | Some("http") | Some("streamableHttp") | Some("sse"), false, true)
            if config.args.is_empty() && config.env.is_empty() =>
        {
            Ok(config.kind.as_deref().unwrap_or("http"))
        }
        _ => Err(()),
    }
}

// 单服务输入统一解包；多服务不能猜测选择，交由调用方报告配置错误。 / Unwrap one server consistently; never guess among multiple entries.
pub(crate) fn parse_connection(mut value: serde_json::Value) -> Result<(Option<String>, serde_json::Value, ProbeConfig), &'static str> {
    let mut name = None;
    let object = value.as_object().ok_or("invalidConfig")?;
    if object.contains_key("mcpServers") || object.contains_key("servers") {
        if object.len() != 1 { return Err("invalidConfig"); }
        let entries = object.get("mcpServers").or_else(|| object.get("servers")).unwrap().as_object().ok_or("invalidConfig")?;
        if entries.len() != 1 { return Err("multipleMcpEntries"); }
        let (key, connection) = entries.iter().next().unwrap();
        name = Some(key.clone());
        value = connection.clone();
    }
    let config: ProbeConfig = serde_json::from_value(value.clone()).map_err(|_| "invalidConfig")?;
    transport_kind(&config).map_err(|_| "invalidConfig")?;
    Ok((name, value, config))
}

#[cfg(test)]
mod connection_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn accepts_single_service_and_both_wrappers() {
        let entry = json!({"type":"http","url":"https://example.test/mcp","headers":{"Authorization":"Bearer ${TOKEN}"}});
        for value in [entry.clone(), json!({"mcpServers":{"demo":entry}}), json!({"servers":{"demo":entry}})] {
            let (_, normalized, config) = parse_connection(value).unwrap();
            assert_eq!(normalized, entry);
            assert_eq!(transport_kind(&config), Ok("http"));
        }
    }
    #[test]
    fn rejects_ambiguous_or_invalid_configs() {
        for value in [json!({}), json!([]), json!({"servers":{}}), json!({"servers":{"a":{"command":"node"},"b":{"command":"node"}}}), json!({"servers":{"a":{"command":"node"}},"command":"other"}), json!({"url":"https://example.test","unknown":true})] {
            assert!(parse_connection(value).is_err());
        }
    }
}
