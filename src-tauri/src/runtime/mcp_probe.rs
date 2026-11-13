use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue},
    Client, Response, Url,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    process::Stdio,
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
// 握手包含初始化及通知，独立预算避免慢响应误判。 / Handshake includes initialization and notification; give it a separate budget.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(30);
const LIST_REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const SESSION_LIFETIME: Duration = Duration::from_secs(180);
const MAX_BYTES: usize = 4 * 1024 * 1024;
const PROTOCOL: &str = "2025-03-26";

pub use super::mcp_transport::ProbeConfig;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeError {
    pub code: String,
    pub http_status: Option<u16>,
}
fn error(code: &str) -> ProbeError {
    ProbeError {
        code: code.into(),
        http_status: None,
    }
}
fn network(reason: reqwest::Error) -> ProbeError {
    error(if reason.is_timeout() { "timeout" } else { "connectionFailed" })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Handshake {
    pub session_id: String,
    pub transport: String,
    pub server_info: Value,
    pub protocol_version: String,
    pub capabilities: Value,
    pub elapsed_ms: u128,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub status: String,
    pub items: Vec<Value>,
    pub elapsed_ms: u128,
    pub error: Option<ProbeError>,
}

struct EventStream {
    response: Response,
    pending: Vec<u8>,
    event: String,
    data: Vec<String>,
    bytes: usize,
}
impl EventStream {
    fn new(response: Response) -> Self {
        Self {
            response,
            pending: vec![],
            event: String::new(),
            data: vec![],
            bytes: 0,
        }
    }
    async fn next(&mut self) -> Result<(String, String), ProbeError> {
        loop {
            if let Some(end) = self.pending.iter().position(|b| *b == b'\n') {
                let raw: Vec<_> = self.pending.drain(..=end).collect();
                let line = std::str::from_utf8(&raw)
                    .map_err(|_| error("invalidResponse"))?
                    .trim_end_matches(['\r', '\n']);
                if line.is_empty() {
                    if !self.data.is_empty() {
                        self.bytes = 0;
                        return Ok((
                            std::mem::take(&mut self.event),
                            std::mem::take(&mut self.data).join("\n"),
                        ));
                    }
                    self.event.clear();
                } else if let Some(data) = line.strip_prefix("data:") {
                    self.data
                        .push(data.strip_prefix(' ').unwrap_or(data).to_owned());
                } else if let Some(event) = line.strip_prefix("event:") {
                    self.event = event.trim_start().into();
                }
            } else {
                let chunk = self
                    .response
                    .chunk()
                    .await
                    .map_err(network)?
                    .ok_or_else(|| error("connectionClosed"))?;
                self.bytes += chunk.len();
                if self.bytes > MAX_BYTES {
                    return Err(error("responseTooLarge"));
                }
                self.pending.extend_from_slice(&chunk);
            }
        }
    }
}

enum Transport {
    Stdio {
        child: Child,
        input: ChildStdin,
        output: BufReader<ChildStdout>,
    },
    Http {
        client: Client,
        url: Url,
        session: Option<String>,
        version: Option<String>,
    },
    Sse {
        client: Client,
        endpoint: Url,
        stream: EventStream,
    },
}
impl Transport {
    async fn close(&mut self) {
        match self {
            Self::Stdio { child, .. } => {
                if let Some(pid) = child.id() {
                    let _ = tokio::task::spawn_blocking(move || crate::platform::terminate_process_tree(pid)).await;
                }
                let _ = child.kill().await;
                let _ = child.wait().await;
            }
            Self::Http {
                client,
                url,
                session: Some(session),
                version,
            } => {
                let mut request = client
                    .delete(url.clone())
                    .header("Mcp-Session-Id", session.as_str());
                if let Some(version) = version {
                    request = request.header("MCP-Protocol-Version", version.as_str());
                }
                let _ = tokio::time::timeout(Duration::from_secs(2), request.send()).await;
            }
            _ => {}
        }
    }
    async fn exchange(&mut self, message: Value) -> Result<Value, ProbeError> {
        let id = message.get("id").cloned();
        match self {
            Self::Stdio { input, output, .. } => {
                let mut bytes =
                    serde_json::to_vec(&message).map_err(|_| error("invalidRequest"))?;
                bytes.push(b'\n');
                input
                    .write_all(&bytes)
                    .await
                    .map_err(|_| error("connectionClosed"))?;
                input.flush().await.map_err(|_| error("connectionClosed"))?;
                if id.is_none() {
                    return Ok(Value::Null);
                }
                loop {
                    let mut line = Vec::new();
                    // 限制单条消息，避免子进程输出耗尽内存。 / Bound each message from the child process.
                    loop {
                        let available = output
                            .fill_buf()
                            .await
                            .map_err(|_| error("connectionClosed"))?;
                        if available.is_empty() {
                            return Err(error("connectionClosed"));
                        }
                        let length = available
                            .iter()
                            .position(|b| *b == b'\n')
                            .map(|n| n + 1)
                            .unwrap_or(available.len());
                        if line.len() + length > MAX_BYTES {
                            return Err(error("responseTooLarge"));
                        }
                        line.extend_from_slice(&available[..length]);
                        output.consume(length);
                        if line.last() == Some(&b'\n') {
                            break;
                        }
                    }
                    let value: Value =
                        serde_json::from_slice(&line).map_err(|_| error("invalidResponse"))?;
                    if value.get("method").is_some() {
                        if let Some(reply) = server_request_reply(&value) {
                            let mut bytes = serde_json::to_vec(&reply).unwrap();
                            bytes.push(b'\n');
                            input
                                .write_all(&bytes)
                                .await
                                .map_err(|_| error("connectionClosed"))?;
                            input.flush().await.map_err(|_| error("connectionClosed"))?;
                        }
                        continue;
                    }
                    if value.get("id") == id.as_ref() {
                        return rpc_result(value);
                    }
                }
            }
            Self::Http {
                client,
                url,
                session,
                version,
            } => {
                let mut request = client
                    .post(url.clone())
                    .header("Accept", "application/json, text/event-stream")
                    .json(&message);
                if let Some(session) = session.as_ref() {
                    request = request.header("Mcp-Session-Id", session);
                }
                if let Some(version) = version {
                    request = request.header("MCP-Protocol-Version", version.as_str());
                }
                let response = request.send().await.map_err(network)?;
                check_status(&response)?;
                if let Some(value) = response.headers().get("Mcp-Session-Id") {
                    *session = Some(
                        value
                            .to_str()
                            .map_err(|_| error("invalidResponse"))?
                            .to_string(),
                    );
                }
                if id.is_none() {
                    return Ok(Value::Null);
                }
                let content_type = response
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                if content_type.starts_with("text/event-stream") {
                    let mut stream = EventStream::new(response);
                    read_event_result(
                        &mut stream,
                        id.as_ref().unwrap(),
                        client,
                        url,
                        session.as_deref(),
                        version.as_deref(),
                    )
                    .await
                } else if content_type.starts_with("application/json") {
                    let mut response = response;
                    let mut bytes = vec![];
                    while let Some(chunk) = response.chunk().await.map_err(network)? {
                        if bytes.len() + chunk.len() > MAX_BYTES {
                            return Err(error("responseTooLarge"));
                        }
                        bytes.extend_from_slice(&chunk);
                    }
                    let value: Value =
                        serde_json::from_slice(&bytes).map_err(|_| error("invalidResponse"))?;
                    if value.get("id") != id.as_ref() {
                        return Err(error("invalidResponse"));
                    }
                    rpc_result(value)
                } else {
                    Err(error("protocolMismatch"))
                }
            }
            Self::Sse {
                client,
                endpoint,
                stream,
            } => {
                let response = client
                    .post(endpoint.clone())
                    .json(&message)
                    .send()
                    .await
                    .map_err(network)?;
                check_status(&response)?;
                if let Some(id) = id {
                    read_event_result(stream, &id, client, endpoint, None, None).await
                } else {
                    Ok(Value::Null)
                }
            }
        }
    }
}
fn check_status(response: &Response) -> Result<(), ProbeError> {
    let status = response.status().as_u16();
    if response.status().is_success() {
        Ok(())
    } else {
        Err(ProbeError {
            code: match status {
                401 | 403 => "authenticationFailed",
                404 | 405 | 415 => "protocolMismatch",
                _ => "httpError",
            }
            .into(),
            http_status: Some(status),
        })
    }
}
fn rpc_result(value: Value) -> Result<Value, ProbeError> {
    if value.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Err(error("invalidResponse"));
    }
    // 不透传服务端错误正文，避免回显认证信息。 / Never echo server errors containing credentials.
    if let Some(failure) = value.get("error") {
        return Err(error(
            if failure.get("code").and_then(Value::as_i64) == Some(-32601) {
                "methodNotFound"
            } else {
                "rpcError"
            },
        ));
    }
    value
        .get("result")
        .cloned()
        .ok_or_else(|| error("invalidResponse"))
}
fn server_request_reply(value: &Value) -> Option<Value> {
    let id = value.get("id")?;
    Some(
        if value.get("method").and_then(Value::as_str) == Some("ping") {
            json!({"jsonrpc":"2.0","id":id,"result":{}})
        } else {
            json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unsupported client method"}})
        },
    )
}
async fn read_event_result(
    stream: &mut EventStream,
    id: &Value,
    client: &Client,
    url: &Url,
    session: Option<&str>,
    version: Option<&str>,
) -> Result<Value, ProbeError> {
    loop {
        let (_, data) = stream.next().await?;
        let value: Value = serde_json::from_str(&data).map_err(|_| error("invalidResponse"))?;
        if value.get("method").is_some() {
            if let Some(reply) = server_request_reply(&value) {
                let mut request = client
                    .post(url.clone())
                    .header("Accept", "application/json, text/event-stream")
                    .json(&reply);
                if let Some(session) = session {
                    request = request.header("Mcp-Session-Id", session);
                }
                if let Some(version) = version {
                    request = request.header("MCP-Protocol-Version", version);
                }
                check_status(&request.send().await.map_err(network)?)?;
            }
        } else if value.get("id") == Some(id) {
            return rpc_result(value);
        }
    }
}

struct Session {
    transport: Transport,
    capabilities: Value,
    sequence: u64,
}
type Sessions = Mutex<HashMap<String, Arc<Mutex<Option<Session>>>>>;
static SESSIONS: OnceLock<Sessions> = OnceLock::new();
fn sessions() -> &'static Sessions {
    SESSIONS.get_or_init(Default::default)
}

async fn connect(config: &ProbeConfig, kind: &str) -> Result<Transport, ProbeError> {
    if kind == "stdio" {
        if config
            .env
            .iter()
            .any(|(k, v)| k.is_empty() || k.contains(['=', '\0']) || v.contains('\0'))
            || config.args.iter().any(|s| s.contains('\0'))
        {
            return Err(error("invalidConfig"));
        }
        let executable = crate::platform::resolve_process_command(config.command.as_ref().unwrap(), &config.env)
            .map_err(|_| error("processStartFailed"))?;
        let mut command = Command::new(executable);
        command
            .args(&config.args)
            .envs(&config.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        crate::platform::configure_background_process(command.as_std_mut());
        let mut child = command.spawn().map_err(|_| error("processStartFailed"))?;
        return Ok(Transport::Stdio {
            input: child.stdin.take().unwrap(),
            output: BufReader::new(child.stdout.take().unwrap()),
            child,
        });
    }
    let url = Url::parse(config.url.as_ref().unwrap()).map_err(|_| error("invalidConfig"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(error("invalidConfig"));
    }
    let mut headers = HeaderMap::new();
    for (name, value) in &config.headers {
        let name = HeaderName::from_bytes(name.as_bytes()).map_err(|_| error("invalidConfig"))?;
        if [
            "host",
            "content-length",
            "connection",
            "mcp-session-id",
            "mcp-protocol-version",
        ]
        .contains(&name.as_str())
        {
            return Err(error("invalidConfig"));
        }
        headers.insert(
            name,
            HeaderValue::from_str(value).map_err(|_| error("invalidConfig"))?,
        );
    }
    let client = Client::builder()
        .default_headers(headers)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(network)?;
    if kind != "sse" {
        return Ok(Transport::Http {
            client,
            url,
            session: None,
            version: None,
        });
    }
    let response = client
        .get(url.clone())
        .header("Accept", "text/event-stream")
        .send()
        .await
        .map_err(network)?;
    check_status(&response)?;
    if !response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .starts_with("text/event-stream")
    {
        return Err(error("protocolMismatch"));
    }
    let mut stream = EventStream::new(response);
    loop {
        let (event, data) = stream.next().await?;
        if event == "endpoint" {
            let endpoint = url.join(&data).map_err(|_| error("invalidResponse"))?;
            // 旧 SSE 提供的地址不得将认证头转发到其他来源。 / Keep legacy endpoints on the authenticated origin.
            if endpoint.origin() != url.origin()
                || !endpoint.username().is_empty()
                || endpoint.password().is_some()
                || endpoint.fragment().is_some()
            {
                return Err(error("invalidEndpoint"));
            }
            return Ok(Transport::Sse {
                client,
                endpoint,
                stream,
            });
        }
    }
}
async fn handshake(transport: &mut Transport) -> Result<Value, ProbeError> {
    let result = transport.exchange(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":PROTOCOL,"capabilities":{},"clientInfo":{"name":"ageneat-connectivity-test","version":"0.1.0"}}})).await?;
    let version = result
        .get("protocolVersion")
        .and_then(Value::as_str)
        .ok_or_else(|| error("invalidResponse"))?;
    if !["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].contains(&version) {
        return Err(error("unsupportedProtocol"));
    }
    if !result.get("capabilities").is_some_and(Value::is_object)
        || !result
            .get("serverInfo")
            .and_then(|v| v.get("name"))
            .is_some_and(Value::is_string)
        || !result
            .get("serverInfo")
            .and_then(|v| v.get("version"))
            .is_some_and(Value::is_string)
    {
        return Err(error("invalidResponse"));
    }
    if let Transport::Http {
        version: negotiated,
        ..
    } = transport
    {
        *negotiated = Some(version.into());
    }
    transport
        .exchange(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
        .await?;
    Ok(result)
}

// 工具目录允许缺少认证头时匿名读取，不改变原配置或认证失败结果。 / Allow anonymous tool discovery only for missing auth variables, preserving config and auth errors.
pub async fn open_mcp_tools_probe(config: ProbeConfig) -> Result<Handshake, ProbeError> {
    let config = prepare_tools_config(config, |name| std::env::var(name).ok())?;
    open_mcp_probe(config).await
}

fn prepare_tools_config(mut config: ProbeConfig, lookup: impl Fn(&str) -> Option<String>) -> Result<ProbeConfig, ProbeError> {
    let kind = super::mcp_transport::transport_kind(&config).map_err(|_| error("invalidConfig"))?;
    if kind == "stdio" { return Ok(config); }
    let mut omitted = Vec::new();
    for (name, value) in &config.headers {
        if !["authorization", "x-api-key", "api-key"].iter().any(|header| name.eq_ignore_ascii_case(header)) { continue; }
        match expand_environment(value, &lookup) {
            Err(e) if e.code == "missingEnvironmentVariable" => omitted.push(name.clone()),
            Err(e) => return Err(e),
            Ok(_) => {},
        }
    }
    for name in omitted { config.headers.remove(&name); }
    Ok(config)
}

pub async fn open_mcp_probe(config: ProbeConfig) -> Result<Handshake, ProbeError> {
    let started = Instant::now();
    let config = resolve_environment(config)?;
    let kind = super::mcp_transport::transport_kind(&config).map_err(|_| error("invalidConfig"))?;
    let mut used = if kind == "http" {
        "streamableHttp"
    } else {
        kind
    };
    let mut transport = tokio::time::timeout(CONNECT_TIMEOUT, connect(&config, used))
        .await
        .map_err(|_| error("timeout"))??;
    let mut result = tokio::time::timeout(HANDSHAKE_TIMEOUT, handshake(&mut transport))
        .await
        .unwrap_or_else(|_| Err(error("timeout")));
    if kind == "http" && result.as_ref().is_err_and(|e| e.code == "protocolMismatch") {
        transport.close().await;
        used = "sse";
        transport = tokio::time::timeout(CONNECT_TIMEOUT, connect(&config, used))
            .await
            .map_err(|_| error("timeout"))??;
        result = tokio::time::timeout(HANDSHAKE_TIMEOUT, handshake(&mut transport))
            .await
            .unwrap_or_else(|_| Err(error("timeout")));
    }
    let result = match result {
        Ok(result) => result,
        Err(error) => {
            transport.close().await;
            return Err(error);
        }
    };
    let id = uuid::Uuid::new_v4().to_string();
    let capabilities = result["capabilities"].clone();
    let entry = Arc::new(Mutex::new(Some(Session {
        transport,
        capabilities: capabilities.clone(),
        sequence: 1,
    })));
    sessions().lock().await.insert(id.clone(), entry);
    let expiring_id = id.clone();
    // 遗漏关闭的会话自动回收；调用方仍应主动关闭。 / Expire abandoned sessions; callers should still close them.
    tokio::spawn(async move {
        tokio::time::sleep(SESSION_LIFETIME).await;
        close_mcp_probe(expiring_id).await;
    });
    Ok(Handshake {
        session_id: id,
        transport: used.into(),
        server_info: result["serverInfo"].clone(),
        protocol_version: result["protocolVersion"].as_str().unwrap().into(),
        capabilities,
        elapsed_ms: started.elapsed().as_millis(),
    })
}

pub async fn list_mcp_probe(session_id: String, kind: String) -> Result<Listing, ProbeError> {
    let (capability, method, key) = match kind.as_str() {
        "tools" => ("tools", "tools/list", "tools"),
        "prompts" => ("prompts", "prompts/list", "prompts"),
        "resources" => ("resources", "resources/list", "resources"),
        "resourceTemplates" => ("resources", "resources/templates/list", "resourceTemplates"),
        _ => return Err(error("invalidRequest")),
    };
    let entry = sessions()
        .lock()
        .await
        .get(&session_id)
        .cloned()
        .ok_or_else(|| error("sessionExpired"))?;
    let mut guard = entry.lock().await;
    let session = guard.as_mut().ok_or_else(|| error("sessionExpired"))?;
    if !session
        .capabilities
        .get(capability)
        .is_some_and(Value::is_object)
    {
        return Ok(Listing {
            status: "unsupported".into(),
            items: vec![],
            elapsed_ms: 0,
            error: None,
        });
    }
    let start = Instant::now();
    let mut items = vec![];
    let fetching = async {
        let mut cursor: Option<String> = None;
        let mut seen = std::collections::HashSet::new();
        let mut total_bytes = 0;
        for _ in 0..20 {
            session.sequence += 1;
            let result = tokio::time::timeout(LIST_REQUEST_TIMEOUT,session.transport.exchange(json!({"jsonrpc":"2.0","id":session.sequence,"method":method,"params":cursor.as_ref().map(|c|json!({"cursor":c})).unwrap_or(json!({}))}))).await.map_err(|_|error("timeout"))??;
            let page = result
                .get(key)
                .and_then(Value::as_array)
                .ok_or_else(|| error("invalidResponse"))?;
            if items.len() + page.len() > 10000 {
                return Err(error("itemLimit"));
            }
            total_bytes += serde_json::to_vec(page)
                .map_err(|_| error("invalidResponse"))?
                .len();
            if total_bytes > MAX_BYTES * 2 {
                return Err(error("responseTooLarge"));
            }
            if page.iter().any(|item| !item.is_object()) {
                return Err(error("invalidResponse"));
            }
            items.extend(page.iter().cloned());
            match result.get("nextCursor") {
                None | Some(Value::Null) => return Ok(()),
                Some(Value::String(next)) if seen.insert(next.clone()) => {
                    cursor = Some(next.clone())
                }
                _ => return Err(error("invalidCursor")),
            }
        }
        Err(error("pageLimit"))
    };
    let result = tokio::time::timeout(Duration::from_secs(30), fetching)
        .await
        .unwrap_or_else(|_| Err(error("timeout")));
    let status = match &result {
        Ok(_) => "success",
        Err(e) if e.code == "methodNotFound" && items.is_empty() => "unsupported",
        Err(_) if !items.is_empty() => "incomplete",
        Err(_) => "failed",
    };
    Ok(Listing {
        status: status.into(),
        items,
        elapsed_ms: start.elapsed().as_millis(),
        error: result.err(),
    })
}

pub async fn close_mcp_probe(session_id: String) {
    let entry = sessions().lock().await.remove(&session_id);
    if let Some(entry) = entry {
        if let Some(mut session) = entry.lock().await.take() {
            session.transport.close().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::runtime::mcp_transport::transport_kind;
    use super::*;
    fn config(value: Value) -> ProbeConfig {
        serde_json::from_value(value).unwrap()
    }
    fn fixture() -> String {
        format!(
            "{}/src/runtime/fixtures/mcp_probe_server.py",
            env!("CARGO_MANIFEST_DIR")
        )
    }
    fn stdio(scenario: &str) -> ProbeConfig {
        config(json!({"command":"python3","args":["-u",fixture(),"stdio",scenario]}))
    }
    async fn server(mode: &str, scenario: &str) -> (Child, String) {
        let mut child = Command::new("python3")
            .args(["-u", &fixture(), mode, scenario])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut port = String::new();
        tokio::time::timeout(
            Duration::from_secs(5),
            BufReader::new(child.stdout.take().unwrap()).read_line(&mut port),
        )
        .await
        .unwrap()
        .unwrap();
        (child, format!("http://127.0.0.1:{}/mcp", port.trim()))
    }
    async fn lists_and_close(config: ProbeConfig, expected_transport: &str) {
        let opened = open_mcp_probe(config).await.unwrap();
        assert_eq!(opened.transport, expected_transport);
        let list = list_mcp_probe(opened.session_id.clone(), "tools".into())
            .await
            .unwrap();
        assert_eq!(list.status, "success");
        assert_eq!(list.items.len(), 2);
        assert_eq!(list.items[0]["handshakes"], 1);
        let prompts = list_mcp_probe(opened.session_id.clone(), "prompts".into())
            .await
            .unwrap();
        assert_eq!(prompts.status, "unsupported");
        let resources = list_mcp_probe(opened.session_id.clone(), "resources".into())
            .await
            .unwrap();
        assert_eq!(resources.status, "success");
        assert!(resources.items.is_empty());
        let templates = list_mcp_probe(opened.session_id.clone(), "resourceTemplates".into())
            .await
            .unwrap();
        assert_eq!(templates.status, "unsupported");
        close_mcp_probe(opened.session_id.clone()).await;
        assert!(sessions().lock().await.get(&opened.session_id).is_none());
    }
    #[test]
    fn detects_transport_and_rejects_conflicts() {
        assert_eq!(
            transport_kind(&config(json!({"command":"test"}))).unwrap(),
            "stdio"
        );
        assert_eq!(
            transport_kind(&config(json!({"url":"http://localhost"}))).unwrap(),
            "http"
        );
        for value in [
            json!({}),
            json!({"command":"test","url":"http://localhost"}),
            json!({"type":"sse","command":"test"}),
            json!({"url":"http://localhost","env":{"KEY":"secret"}}),
        ] {
            assert!(transport_kind(&config(value)).is_err());
        }
    }
    #[tokio::test]
    async fn stdio_lists_pages_on_one_session() {
        lists_and_close(stdio("pages"), "stdio").await;
    }
    #[tokio::test]
    async fn streamable_http_json() {
        let (mut child, url) = server("http", "pages").await;
        lists_and_close(config(json!({"url":url})), "streamableHttp").await;
        let stats: Value = Client::new()
            .get(url.replace("/mcp", "/stats"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(stats.as_array().unwrap().contains(&json!("DELETE")));
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn streamable_http_events() {
        let (mut child, url) = server("stream", "pages").await;
        lists_and_close(config(json!({"url":url})), "streamableHttp").await;
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn legacy_fallback() {
        let (mut child, url) = server("legacy", "pages").await;
        lists_and_close(config(json!({"url":url})), "sse").await;
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn explicit_legacy() {
        let (mut child, url) = server("legacy", "pages").await;
        lists_and_close(config(json!({"type":"sse","url":url})), "sse").await;
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn auth_does_not_fall_back() {
        let (mut child, url) = server("http", "auth").await;
        let result = open_mcp_probe(config(
            json!({"url":url,"headers":{"Authorization":"Bearer secret"}}),
        ))
        .await;
        assert_eq!(result.err().unwrap().code, "authenticationFailed");
        let stats: Value = Client::new()
            .get(url.replace("/mcp", "/stats"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(stats, json!(["GET"]));
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn rejects_cross_origin_sse_endpoint() {
        let (mut child, url) = server("legacy", "crossOrigin").await;
        let result = open_mcp_probe(config(json!({"type":"sse","url":url}))).await;
        assert_eq!(result.err().unwrap().code, "invalidEndpoint");
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn partial_failure_does_not_break_other_lists() {
        let opened = open_mcp_probe(stdio("partial")).await.unwrap();
        let failed = list_mcp_probe(opened.session_id.clone(), "prompts".into())
            .await
            .unwrap();
        assert_eq!(failed.status, "failed");
        assert_eq!(failed.error.unwrap().code, "rpcError");
        let tools = list_mcp_probe(opened.session_id.clone(), "tools".into())
            .await
            .unwrap();
        assert_eq!(tools.status, "success");
        close_mcp_probe(opened.session_id).await;
    }
    #[tokio::test]
    async fn repeated_cursor_keeps_partial_results() {
        let opened = open_mcp_probe(stdio("repeat")).await.unwrap();
        let result = list_mcp_probe(opened.session_id.clone(), "tools".into())
            .await
            .unwrap();
        assert_eq!(result.status, "incomplete");
        assert_eq!(result.items.len(), 2);
        assert_eq!(result.error.unwrap().code, "invalidCursor");
        close_mcp_probe(opened.session_id).await;
    }
    #[tokio::test]
    async fn page_limit_preserves_results() {
        let opened = open_mcp_probe(stdio("limit")).await.unwrap();
        let result = list_mcp_probe(opened.session_id.clone(), "tools".into())
            .await
            .unwrap();
        assert_eq!(result.status, "incomplete");
        assert_eq!(result.items.len(), 20);
        assert_eq!(result.error.unwrap().code, "pageLimit");
        close_mcp_probe(opened.session_id).await;
    }
    #[tokio::test]
    async fn explicit_http_does_not_fall_back() {
        let (mut child, url) = server("legacy", "pages").await;
        let result = open_mcp_probe(config(json!({"type":"streamableHttp","url":url}))).await;
        assert_eq!(result.err().unwrap().code, "protocolMismatch");
        let stats: Value = Client::new()
            .get(url.replace("/mcp", "/stats"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(stats, json!(["GET"]));
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn forbidden_does_not_fall_back() {
        let (mut child, url) = server("http", "forbidden").await;
        let result = open_mcp_probe(config(json!({"url":url}))).await;
        assert_eq!(result.err().unwrap().http_status, Some(403));
        let stats: Value = Client::new()
            .get(url.replace("/mcp", "/stats"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(stats, json!(["GET"]));
        child.kill().await.unwrap();
    }
    #[tokio::test]
    async fn timeout_closes_process() {
        let mut transport = connect(&stdio("timeout"), "stdio").await.unwrap();
        let result =
            tokio::time::timeout(Duration::from_millis(100), handshake(&mut transport)).await;
        assert!(result.is_err());
        transport.close().await;
        if let Transport::Stdio { child, .. } = &mut transport {
            assert!(child.try_wait().unwrap().is_some());
        }
    }
    #[tokio::test]
    async fn close_is_idempotent_and_unknown_session_fails() {
        close_mcp_probe("missing".into()).await;
        assert_eq!(
            list_mcp_probe("missing".into(), "tools".into())
                .await
                .err()
                .unwrap()
                .code,
            "sessionExpired"
        );
    }
    #[tokio::test]
    #[ignore = "手动验证本机 Pencil；不会调用工具 / Manual local Pencil probe without tool calls"]
    async fn pencil_smoke() {
        let opened = open_mcp_probe(config(json!({"type":"stdio","command":"/Applications/Pencil.app/Contents/Resources/app.asar.unpacked/out/mcp-server-darwin-arm64","args":["--app","desktop"]}))).await.unwrap();
        let tools = list_mcp_probe(opened.session_id.clone(), "tools".into())
            .await
            .unwrap();
        println!(
            "server={} handshake_ms={} tools={}",
            opened.server_info,
            opened.elapsed_ms,
            tools.items.len()
        );
        assert_eq!(tools.status, "success");
        assert!(!tools.items.is_empty());
        close_mcp_probe(opened.session_id).await;
    }
}

// 只展开当前进程环境，不运行 shell，也不回传凭证。 / Expand process variables without a shell or credential exposure.
fn expand_environment(value: &str, lookup: impl Fn(&str) -> Option<String>) -> Result<String, ProbeError> {
    let mut remaining = value;
    let mut result = String::new();
    while let Some(start) = remaining.find("${") {
        result.push_str(&remaining[..start]);
        let tail = &remaining[start + 2..];
        let end = tail.find('}').ok_or_else(|| error("invalidConfig"))?;
        let name = &tail[..end];
        if name.is_empty() || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_') { return Err(error("invalidConfig")); }
        result.push_str(&lookup(name).ok_or_else(|| error("missingEnvironmentVariable"))?);
        remaining = &tail[end + 1..];
    }
    result.push_str(remaining);
    Ok(result)
}
fn resolve_environment(mut config: ProbeConfig) -> Result<ProbeConfig, ProbeError> {
    let expand = |s: &str| expand_environment(s, |name| std::env::var(name).ok());
    config.command = config.command.as_deref().map(expand).transpose()?;
    config.url = config.url.as_deref().map(expand).transpose()?;
    for value in config.args.iter_mut().chain(config.env.values_mut()).chain(config.headers.values_mut()) { *value = expand(value)?; }
    Ok(config)
}
#[cfg(test)]
mod environment_tests {
    use super::*;
    #[test]
    fn anonymous_tools_only_omits_missing_http_auth_headers() {
        for kind in ["http", "streamableHttp", "sse"] {
            let config: ProbeConfig = serde_json::from_value(json!({"type":kind,"url":"https://example.test/mcp","headers":{"Authorization":"Bearer ${TOKEN}","X-Tenant":"${TENANT}","Accept":"application/json"}})).unwrap();
            let original = config.clone();
            let prepared = prepare_tools_config(config, |_| None).unwrap();
            assert!(!prepared.headers.contains_key("Authorization"));
            assert_eq!(prepared.headers["X-Tenant"], "${TENANT}");
            assert_eq!(prepared.headers["Accept"], "application/json");
            assert!(original.headers.contains_key("Authorization"));
            let supplied = prepare_tools_config(original, |_| Some("secret".into())).unwrap();
            assert_eq!(supplied.headers["Authorization"], "Bearer ${TOKEN}");
        }
    }
    #[test]
    fn anonymous_tools_preserves_stdio_and_required_fields() {
        let config: ProbeConfig = serde_json::from_value(json!({"command":"${COMMAND}","env":{"TOKEN":"${TOKEN}"}})).unwrap();
        let prepared = prepare_tools_config(config, |_| None).unwrap();
        assert_eq!(prepared.env["TOKEN"], "${TOKEN}");
        assert_eq!(prepared.command.as_deref(), Some("${COMMAND}"));
        let config: ProbeConfig = serde_json::from_value(json!({"url":"${URL}","headers":{"Authorization":"${TOKEN}"}})).unwrap();
        let prepared = prepare_tools_config(config, |_| None).unwrap();
        assert_eq!(prepared.url.as_deref(), Some("${URL}"));
        let config: ProbeConfig = serde_json::from_value(json!({"url":"https://example.test","headers":{"Authorization":"${BROKEN"}})).unwrap();
        assert!(prepare_tools_config(config, |_| None).is_err());
    }
    #[test]
    fn expands_variables_without_leaking_or_recursing() {
        assert_eq!(expand_environment("Bearer ${TOKEN}", |_| Some("secret".into())).unwrap(), "Bearer secret");
        assert_eq!(expand_environment("${TOKEN}", |_| Some("${OTHER}".into())).unwrap(), "${OTHER}");
        assert_eq!(expand_environment("${MISSING}", |_| None).unwrap_err().code, "missingEnvironmentVariable");
        assert!(expand_environment("${BROKEN", |_| None).is_err());
    }
}
