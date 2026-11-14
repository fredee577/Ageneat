# API Key 写入基础

文件职责与关系速查：[Provider、模型与 Agent 规则](provider-model-rules.md)。

本轮提供独立的配置预览、写入与中断恢复服务，暂不接入 Edit 或资源选择器。以最新稳定版 CLI 的默认配置目录为准，不检测或切换官方订阅登录，不修改登录凭据、系统环境变量和 Shell 配置。

## 支持范围

| Agent | 用户级 | 项目级 |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | `<project>/.claude/settings.local.json` |
| Codex CLI | `~/.codex/config.toml` | 不支持；返回 `unsupported`，不回退为用户级写入 |

Provider 为 DeepSeek、Kimi。Kimi 按量付费与 Coding Plan、国内与海外的 endpoint 分开维护；不混用凭据。配置成功只代表文件写入成功，不代表模型权限、余额或网络调用已经验证。外部环境变量、命令行覆盖和非默认配置目录不在本轮处理范围。

Codex 的项目配置不支持覆盖 `model_provider`、`model_providers`，因此不能通过项目配置实现每个项目使用不同 Provider。Claude 项目使用本地设置文件，避免将密钥写入团队共享的 `settings.json`。

## 维护位置

| 文件 | 管理内容 |
| --- | --- |
| `src/domain/providers/provider-catalog.json` | Provider、服务身份与平级协议 endpoints |
| `src/domain/providers/integrations/claude.json` | 有序 supportedProtocols、每个服务的默认模型及 Opus、Sonnet、Haiku、Fable、Subagent 映射 |
| `src/domain/providers/integrations/codex.json` | 有序 supportedProtocols、每个服务的默认模型 |
| `src/adapters/agent-boundaries.json` 的 `apiConfiguration` | Agent 的范围、文件格式及 protocols 下各协议的字段路径、固定值和冲突字段 |
| `src/adapters/{claude,codex}/api-config.ts` | Adapter 解析入口与支持范围 |
| `src/application/api-configuration.ts` | 编排服务，依赖 AdapterRegistry 与 NativeGateway 接口 |
| `src/app/api-configuration.ts` | 组装 Adapter 与 Tauri 实现，不依赖 React |
| `src-tauri/src/runtime/api_configuration.rs` | 根据随程序打包的声明独立校验，读取密钥、合并配置、执行写入与恢复 |

Provider 不负责 Agent 文件字段；Adapter 不包含密钥；Rust 不根据 Agent 名称增加业务分支。新增组合先补服务与映射声明，再补一致性和文件写入测试，不预建通用插件引擎。

## 调用顺序

```ts
const service = createApiConfiguration()
const prepared = await service.prepare({
  agentId: 'claude',
  scope: 'project',
  projectPath: '/absolute/project',
  resourceId: 'apiKey/<registry-record-id>',
  serviceId: 'deepseek-payg',
  // 可选：model 与 roles；省略时使用服务预设。
})
if (prepared.ok) {
  const result = await service.apply(prepared.value)
}
```

1. `prepare` 只读：解析模型映射、验证密钥所属服务、检查原生文件和 lock，返回是否变化、受管字段、之前的绑定及校验值。不会返回密钥或原生配置正文。
2. `apply` 再次读取并计算；原生配置、lock、项目身份或密钥变化时拒绝过期预览。无变化时不写文件。
3. JSON 按字段合并；TOML 保留无关配置与注释，支持普通表和行内表。声明的冲突认证、模型字段会被清理，预览中的 `managedFields` 包括这些字段。
4. 密钥仅由 Rust 从已有 Registry 读取。配置文件与恢复日志使用 `0600`；路径限制与符号链接校验不会因前端校验而省略。
5. 写入前保存临时事务日志，依次更新原生文件和 lock。失败时尝试回滚；进程中断后可调用 `recover(target)`。如果发现额外外部改动，保留日志并拒绝覆盖。成功后删除日志，当前没有“撤销上次成功配置”的入口。

恢复日志位于 `~/.ageneat/api-config-operations/<target-hash>/pending.json`，含恢复需要的旧配置和新配置，属于私密数据，不应上传或展示。未完成事务会阻止该目标再次执行 API 配置。已有资源写入事务未完成时，也不执行 API 写入。

## Lock 记录

用户写入记录到 `agent-lock.json`，项目写入记录到 `project-lock.json` 的独立 `apiConfiguration` 字段：

- `resourceId`：API Key Registry 记录引用。
- `serviceId`：Provider 服务身份，可从 catalog 推导 Provider。
- `protocol`：实际选中的原生接口协议。
- `model`、`roles`：本次写入的模型和角色映射。
- `targetPath`、`managedFields`：写入文件及受管字段范围。

每个 Agent、每个范围只保留一个当前绑定；再次配置替换绑定。Lock 不保存密钥、配置正文或订阅登录信息，API 不进入 Skill/MCP 的资源状态及 Modified 流程。普通资源 Apply 和 lock 序列化保留此字段。显式清理全部管理记录仍沿用原有语义。

新 API Key 记录使用 UUID，删除后不复用 ID。删除 Library API Key 仍不删除已配置的原生密钥；原有绑定可能引用已不存在的记录，再次写入必须选择有效的 Library 记录。本轮不增加旧数据迁移。

## 文档依据

- [Claude Code 设置范围](https://code.claude.com/docs/en/settings)
- [Claude Code 模型配置](https://code.claude.com/docs/en/model-config)
- [Codex 配置参考](https://developers.openai.com/codex/config-reference)
- [DeepSeek 的 Codex 配置](https://api-docs.deepseek.com/quick_start/agent_integrations/codex/)
- [Kimi 按量付费的 Codex 配置](https://platform.kimi.com/docs/guide/codex-kimi)
- [Kimi 的 Claude Code 配置](https://platform.kimi.com/docs/guide/claude-code-kimi)
- [Kimi Coding 的 Codex 配置](https://www.kimi.com/code/docs/third-party-tools/codex.html)

## 协议规则与本轮边界

Service 的接口统一放在平级 `endpoints.openaiChat/openaiResponses/anthropicMessages.baseUrl`，不再保留顶层 `baseUrl`、`protocol`。模型列表仍使用独立的完整 `modelsUrl`。

Integrations 的 `supportedProtocols` 按优先级排序，首项为首选。准备阶段选择 Agent 列表中第一个在 Service 存在的协议入口；无交集返回 `unsupported`，不进行协议转换、不跨范围降级。Adapter 的 `protocols` 只声明每个协议如何写入，不重复保存优先级。缺少对应写入规则时拒绝执行；一致性测试覆盖每个声明协议及服务映射。

Rust 从随程序打包的 Integrations 和 Service 独立重新选择并核对请求中的协议，预览校验值包含协议，lock 绑定保存相同协议。现有 Agent 各只有一种已实现的原生协议，不为演示回退而虚构支持。

移除 Service 的 `capabilities` 及服务级能力展示。模型资料改为独立维护，不增加网络探测或自动维护。

旧 API 配置绑定缺少新增的 `protocol` 字段，不做兼容迁移。若测试环境已有此类绑定，应清除旧 API 绑定后重新配置；不要因此删除原生配置中的其他内容。

## 模型资料与分类

- `src/domain/providers/model-category-rules.json`：分类允许的输入、输出、能力和参数名称。目前仅实现 Language；Image、Video、TTS、STT、Audio、Embedding 为空对象预留，不参与界面功能。
- `src/domain/providers/model-catalog.json`：按 Provider、模型 ID 维护已确认的资料、来源和核实日期。分类定义允许填写的范围；模型只填写范围内已确认支持的项。新增范围外的值，先更新分类规则。
- 能力、输入输出数组仅记录确认支持的值；省略值不显示，不解释为“不支持”，也不作为阻止写入的依据。参数未填写同样不展示。
- 现阶段不记录 `protocolCapabilities`，不维护 `jsonOutput`、`jsonSchemaOutput`。Capabilities 只展示模型能力，不混入接口协议。
- `protocolOverrides[serviceId].supportedProtocols` 为可选的服务级例外名单；省略继承 Service，填写则限定可用协议，不能新增 Service 未提供的入口。目前没有未经证实的模型例外。
- 实际协议按 Integration 优先级，取 Service、主模型和所有角色模型例外的交集。TS 与 Rust 独立执行相同判断，无交集拒绝写入；不进行格式转换。
- API 导入与 Library 共用模型详情。只增强 Fetch models 返回的模型，已知型号可展开，未收录型号仍展示原始 ID；本地清单不会冒充账号可用模型列表。
- 本地参数仅用于资料展示，不自动写入 Agent 上下文配置。模型清单不保存 API Key，不影响已有 Registry 格式。

新增已确认能力时补充模型记录及来源即可；新增能力字段或正式启用其他分类时，同步类型、展示文案和一致性测试。实测可用但官方文档未列出的协议，不因文档遗漏而禁止。
