# MCP 连通性测试

Probe 独立测试 MCP 连接，本身不修改文件。Library MCP 详情页复用 Probe 获取工具清单，由独立保存命令写入该资源的 `catalog.json`，不修改 lock 或 Agent 配置。

## 分层与入口

- `src/application/mcp-probe.ts`：握手、按需读取清单、整轮结束清理；依赖 `McpProbeGateway` 接口，可以脱离 React 测试。
- `src/app/mcp-probe.ts`：组装 Tauri 接口，导出 `mcpProbe`。
- `src-tauri/src/commands/mcp_probe.rs`：三个有限命令入口。
- `src-tauri/src/runtime/mcp_probe.rs`：独立校验配置，执行进程、HTTP、MCP 消息和分页读取，管理临时会话。

本次沿用已有 Tokio、reqwest、serde_json，实现仅限测试所需的 MCP 协议子集；不引入完整通用 MCP 客户端。尝试查询 Rust SDK 时依赖仓库 TLS 连接失败，未添加无法验证的 SDK 版本。后续可在同一接口内替换协议实现。

## 调用方式

```ts
import { mcpProbe } from './app/mcp-probe'

// 一次性：握手、四种清单、关闭会话。
const result = await mcpProbe.run({
  type: 'stdio',
  command: '/absolute/path/to/mcp-server',
  args: ['--app', 'desktop'],
  env: {},
})

// 只测试握手，完成后自动关闭。
const handshakeOnly = await mcpProbe.run({ url: 'https://example.com/mcp' }, [])

// 分步：在同一会话中继续读取，不重新握手。
const connected = await mcpProbe.connect({ url: 'https://example.com/mcp' })
if (connected.status === 'success') {
  try {
    const lists = await mcpProbe.list(connected.value.sessionId, ['tools', 'prompts'])
  } finally {
    await mcpProbe.close(connected.value.sessionId)
  }
}
```

入口支持单个服务对象，或只含一个服务的 `mcpServers`／`servers` 包装。Rust 通用解析统一提取连接对象，导入、编辑保存与 Probe 共用；空列表、多服务及包装与其他字段混用均拒绝。编辑保存只记录提取后的连接参数，Probe 不改写原配置；格式错误返回 `invalidConfig`，不误报连接失败。

## 连接规则

- `type: stdio`：使用 `command`、`args`、`env`；继承应用进程环境，覆盖传入环境变量，不使用 shell 拼接命令。
- `type: http` 或省略类型并提供 `url`：优先 Streamable HTTP；只有 HTTP 404/405/415 或不支持的响应媒体类型，才尝试同一地址的旧 HTTP/SSE。
- `type: streamableHttp`：仅新版 HTTP，不回退。
- `type: sse`：直接连接旧 HTTP/SSE。
- 未声明类型且只有 `command` 时使用 stdio；命令、URL 同时存在或类型与字段冲突，返回 `invalidConfig`。
- HTTP 仅支持 http/https，认证通过 `headers` 提供；不启动 OAuth 登录流程。不跟随重定向，不将认证头转发到其他来源。旧 SSE 的消息地址必须与连接地址同源。
- HTTP 401/403 直接返回认证失败，不回退、不自动重试。
- Library 的 Get tools 使用 `run(config, ['tools'], true)` 开启匿名目录读取：仅 HTTP／SSE 中 `Authorization`、`X-API-Key`、`API-Key`（忽略大小写）引用缺失环境变量时，临时省略对应请求头。原配置不变，凭证完整时不增加请求；URL、其他请求头及 stdio 参数仍严格校验。默认 Probe 不开启此策略。
- 匿名读取成功仅代表目录可获取，不代表认证通过或工具可执行；成功清单仍由现有保存流程写入 `catalog.json`。
- 握手请求使用协议 `2025-03-26`；接受 `2024-11-05`、`2025-03-26`、`2025-06-18`、`2025-11-25` 的服务端协商结果，其他版本返回 `unsupportedProtocol`。
- Streamable HTTP 支持 JSON 和 SSE 响应，保留会话标识，并发送协商后的协议版本。关闭时尝试 DELETE 会话；服务端不支持 DELETE 不影响检查结果。

## 清单与结果

| 类型 | MCP 方法 | 支持判断 |
| --- | --- | --- |
| tools | tools/list | capabilities.tools |
| prompts | prompts/list | capabilities.prompts |
| resources | resources/list | capabilities.resources |
| resourceTemplates | resources/templates/list | capabilities.resources |

结果保留服务端原始条目字段，包括说明、输入结构、URI 等，不压缩为仅名称。每类清单分别记录状态、条目、耗时和安全错误码。

- `success`：成功，包括空列表。
- `unsupported`：未声明能力，或服务端返回方法不存在。
- `failed`：读取失败，尚未获得条目。
- `incomplete`：已获得部分条目，但后续页失败、重复 cursor 或达到限制。

整轮只握手一次，同类清单去重后请求；每类失败不影响继续检查其他类型。关闭入口通信失败时保留原结果，并附加 `cleanupError`。

## 边界与清理

- 建立连接超时 10 秒；握手（初始化及通知）总计 30 秒；单页清单请求 20 秒，单类清单总计 30 秒，最多 20 页、10,000 条、8 MiB JSON 条目。
- 单条 stdio/HTTP JSON 消息或 SSE 数据缓冲最多 4 MiB。
- 未关闭会话在建立 180 秒后开始自动回收；若正在读取，等待该次有界读取结束。正常调用应使用 `finally` 主动关闭。
- stdio 在 Unix 上创建独立进程组，关闭时结束该组并回收子进程；Windows 当前关闭直接启动的子进程。
- 不调用 Tools、不获取 Prompt 内容、不读取 Resource 正文。仅响应服务端 ping，其他服务端请求返回不支持。
- 不记录命令、密钥、环境变量、认证头、stderr 或原始错误正文。错误只返回已知代码和可选 HTTP 状态。
- 启动 stdio 会实际执行配置中的程序；程序自身可能下载依赖或产生其他行为。本模块不会因此声称测试完全无副作用。
- 不执行自动重连、后台能力订阅、采样、OAuth 或 Agent 实际使用验证。

## 验证

```sh
npx vitest run src/application/mcp-probe.test.ts
cargo test --manifest-path src-tauri/Cargo.toml --offline mcp_probe
cargo test --manifest-path src-tauri/Cargo.toml --offline pencil_smoke -- --ignored --nocapture
```

协议测试使用本地 Python 3 测试服务，覆盖 stdio、HTTP JSON、HTTP SSE、旧 SSE 回退、认证失败、跨源拒绝、分页、空列表、不支持、部分失败及进程回收。Pencil 实测需要本机对应程序，只获取清单，不调用工具。

## Library 工具清单

- Configuration 上方显示 Components；未获取时提供 Get tools，成功后显示 `tools × N`，成功的空清单显示 `tools × 0`。
- `createMcpLibraryServices.fetchTools` 调用 `probe.run(config, ['tools'])`；只列出工具，不调用工具，不读取其他清单。分页未完成或失败不保存部分结果。
- `save_library_mcp_tools` 独立校验资源路径和元数据校验值，原子写入资源目录下的 `catalog.json`。沿用顶层 `tools` 数组，仅保存名称、说明，新增 `fetchedAt`、`connectionChecksum`，保留其他清单字段。
- 尚未获取的旧空数组没有 `fetchedAt`，不视为成功结果。连接配置指纹不匹配时不展示旧数量；修改备注和标签不会让清单失效。
- Readonly MCP 也允许维护这份 Library 探测记录，不修改原生配置。
- 401 提示检查认证凭证，403 提示检查权限；超时单独提示请求超时，连接失败及进程启动失败提示连接问题；其他错误和保存失败分别提示，不回传服务端原始敏感错误。

## 环境变量

Probe 在 Rust 内将 command、args、env 值、url、headers 值中的 `${NAME}` 展开为当前 Ageneat 进程的环境变量。缺失变量返回 `missingEnvironmentVariable`，不发送字面占位符、不启动连接。解析不递归、不运行 shell，不自动读取 `.env` 或 shell 配置；桌面启动的进程不保证继承终端中临时设置的变量。展开后的凭证不会写入 catalog 或替换资源原配置。

## 工具目录 Token 显示

Get tools 按每个完整工具对象（包含 inputSchema 等字段）紧凑 JSON 的 UTF-8 字节数计算 `sizeBytes`，与名称、描述一起写入 `catalog.json`。工具弹窗复用 `estimateTokensFromBytes`，按完整定义字节数除以 4 向上取整，显示 `≈ N tokens`；这是通用估算，不是特定模型 tokenizer 的精确计数，也不只计算描述。旧清单缺少该字段时重新获取，不估算旧数据大小。
