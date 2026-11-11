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
