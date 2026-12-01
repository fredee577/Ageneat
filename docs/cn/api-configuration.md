# API Key 写入基础

文件职责与关系速查：[Provider、模型与 Agent 规则](provider-model-rules.md)。

本轮提供独立的配置预览、写入与中断恢复服务，暂不接入 Edit 或资源选择器。以最新稳定版 CLI 的默认配置目录为准，不检测或切换官方订阅登录，不修改登录凭据、系统环境变量和 Shell 配置。

## 支持范围

### 2026-11-16 官方规则核对

- Claude 的 DeepSeek 预设：默认、Sonnet、Haiku、Subagent 使用 `deepseek-flash`；Opus、Fable 使用 `deepseek-v4-pro`。Opus／Sonnet／Haiku 对应关系来自 [DeepSeek 官方说明](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/)，Fable 和 Subagent 的归档是 Ageneat 的预设策略，不是官方等价能力承诺。
- Claude 的 Kimi Coding 预设：日常角色与默认入口保留 `kimi-for-coding`，Opus／Fable 使用 `k3.1-pro`。这是 Ageneat 按任务档位制定的策略；官方说明前者当前对应 K2.8 Preview，后者是 K3.1 Pro。高阶模型有套餐要求，旧 Andante 用户可能无权使用，需按账户调整角色；不自动探测或承诺模型权限。[模型与套餐说明](https://www.kimi.com/code/docs/en/kimi-code/models.html)
- Kimi 按量付费仍使用 `kimi-k3.1-pro`：K2.6／K2.7 已限制新注册用户，Highspeed 是同等能力的加速版本，不能用来代表廉价低档。未找到适合所有新用户的低档替代，不人为按版本号分级。[官方模型清单](https://platform.kimi.ai/docs/models)
- Codex 的 Kimi Coding 默认使用官方示例的 `k3.1-pro`，不能混用按量付费 ID `kimi-k3.1-pro`；DeepSeek 默认采用官方推荐的 `deepseek-flash`。其他型号仍可在请求中明确选择。
- Codex 原有 TOML 形态有效：顶层 `model`／`model_provider`，供应商表中 `base_url`／`wire_api = "responses"`／`experimental_bearer_token`；`requires_openai_auth = false`，不读写官方登录凭据。Kimi 官方明确提供直接 Bearer Key 作为 GUI 环境的替代方案，不应只改成 `env_key` 而没有提供环境注入。[Kimi Codex 配置](https://www.kimi.com/code/docs/en/third-party-tools/codex.html)、[OpenAI 配置参考](https://learn.chatgpt.com/docs/config-file/config-reference)
- 切换时清除 Ageneat 供应商表中残留的 `query_params` 和 `model_catalog_url`，避免将上一家参数或模型目录带入下一家。
- Codex 已生成原生模型目录。预设的 `catalogModels` 提供候选；未 Fetch 或 Fetch 失败时可直接 Apply 当前预设或已保存配置；Fetch 成功后允许修改模型选择，默认模型必须入选。Highspeed 不进入预设。
- 目录位置：`~/.ageneat/agents/codex/forcodex-<apiKeyId>-models.json`。配置引用绝对路径，目录不含密钥。目录、原生配置、Lock 和槽位同一恢复事务；写入目录后再写原生配置。
- Adapter 的 `modelCatalog` 声明原生模板和字段映射；上下文来自 `model-catalog.json`。Codex 思考选择使用 `low / high / max`，默认 `high`。Kimi Coding `k3.1-pro` 按基础套餐保守记录 262144，不从 Fetch 模型列表推断 1M 权限。
- 桌面版检测复用 `~/.ageneat/setting.json` 的 `agentInstallations.<agentId>.editions.desktop.installed`。仅检测到桌面版时，按 Adapter 的 `desktopConstants` 写入 `[desktop].enabled-reasoning-efforts = ["low", "high", "max"]`；CLI 单独安装不新增。变更包含在预览、Lock 和恢复事务中；切回官方时恢复首次接管前的值，原本不存在则移除该字段，保留其他桌面设置。
- 切换官方模式保留目录文件、移除配置引用；删除槽位也保留目录，避免影响仍引用它的原生配置。目录被外部更改或删除时取消 In use。

| Agent | 用户级 | 项目级 |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | `<project>/.claude/settings.local.json` |
| Codex CLI | `~/.codex/config.toml` | 不支持；返回 `unsupported`，不回退为用户级写入 |

Provider 现包括 DeepSeek、Kimi，以及按量付费的 OpenAI、Anthropic、Google、xAI、智谱 / Z.ai、MiniMax、Qwen；各 Agent 的协议支持与模型获取范围见 [Provider 规则](provider-model-rules.md)。Kimi 按量付费与 Coding Plan、国内与海外的 endpoint 分开维护；不混用凭据。配置成功只代表文件写入成功，不代表模型权限、余额或网络调用已经验证。外部环境变量、命令行覆盖和非默认配置目录不在本轮处理范围。

Codex 的项目配置不支持覆盖 `model_provider`、`model_providers`，因此不能通过项目配置实现每个项目使用不同 Provider。Claude 项目使用本地设置文件，避免将密钥写入团队共享的 `settings.json`。

## 维护位置

| 文件 | 管理内容 |
| --- | --- |
| `src/domain/providers/provider-catalog.json` | Provider、服务身份与平级协议 endpoints |
| `src/domain/providers/integrations/claude.json` | 有序 supportedProtocols、每个服务的默认模型及 Opus、Sonnet、Haiku、Fable、Subagent 映射 |
| `src/domain/providers/integrations/codex.json` | 有序 supportedProtocols、每个服务的默认模型及 catalogModels 候选 |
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


## 用户级 Overview 快捷配置

- Claude、Codex 的 MODEL 区域支持官方模式和最多三个 API 配置槽位。官方入口由 Integration 的 `supportedAuthModes` 声明，不检查订阅或登录状态。
- 新增或编辑槽位点击 Apply 后，统一写入原生配置、API 绑定和槽位记录；设置入口可以替换当前槽位的 Provider／Key，不增加槽位数量。
- 槽位存放于 `~/.ageneat/agents/<agent>/api-configurations.json`，仅保存资源引用、模型映射、显示名及受管字段摘要，不保存明文密钥。当前第三方绑定仍保存于 agent-lock 的 `apiConfiguration`。
- 每次进入 Overview 读取一次实际配置，仅比较受管字段的语义摘要；不扫描其他资源、不请求模型接口。外部修改导致不匹配时取消 In use，保留槽位。首次读取不自动推断生效项。
- In use 只表示用户级配置与最后一次成功应用的配置一致，不代表登录成功、余额有效或已有会话已切换。进程环境变量、命令行覆盖和已运行 Agent 的内存状态不在本次文件校验范围内。
- 切回官方模式按 Adapter 的 `official` 字段清单清除第三方路由和模型覆盖，不操作认证文件、Keychain 或其他无关字段。切换不会自动重启 Agent。
- 移除槽位前确认删除范围。仅删除槽位及对应 Lock 绑定，保留原生配置和 Library API 资源；活动槽位也可移除，并清除使用中标记。管理记录清理共用事务恢复。
- Fetch models 复用现有服务，仅在用户点击时获取；结果只用于当前 Key 的下拉选项。获取失败或已配置型号未返回时保留当前选择。
- `displayNameFields` 在 Adapter 声明允许写入的角色显示名路径；Rust 独立校验，不为其他 Agent 推断字段。
- 三个原生命令 `read_agent_api_settings`、`prepare_agent_api_settings`、`change_agent_api_settings` 通过 application 端口调用。页面不直接写入配置；变更使用现有 API journal 扩展的三文件事务，可恢复中断。

### 写入前变更确认

- 官方切换、槽位启用和 Apply 共用只读预览；移除槽位不修改原生配置，不进入此流程。
- 所有 API 配置 Apply、槽位启用和官方订阅切换均先显示删除与写入对比，确认后执行，无受管基线例外。
- 左栏展示将删除或替换的旧字段；右栏展示将写入的新字段。只显示实际变化，使用 JSON 结构保留字段层级；Codex 原文件仍按 TOML 写入。
- 文本框只读、可选中复制。预览可能包含明文密钥，仅用于当前弹窗，不写入槽位记录或日志；关闭弹窗后清除。
- Cancel 不写入配置、lock 或槽位。Confirm 后 Rust 重新构建计划，核对文件修订和预览凭证；文件、动作或待写凭据变化时拒绝旧确认，需重新操作。
- 预览凭证覆盖原生变更和 lock 原值；实际写入沿用三文件事务及恢复机制。

### Claude 上下文标记

- `agent-boundaries.json` 的 `modelContextSuffix` 声明原生写入后缀规则。
- Claude 不写入顶层 `model`，Apply 时清理该旧字段并在预览列出。仅写入角色映射。写入各角色模型时，读取 `model-catalog.json` 中对应 Provider／模型的 `parameters.contextWindow`。达到 1,000,000 tokens 时追加 `[1m]`，已有后缀不重复追加。
- Library、槽位请求及 Lock 绑定保留原始模型 ID。预览与执行使用同一转换逻辑。
- 未收录或小于 1M 的模型保持原样。Codex 不追加后缀。
- 非 1M 窗口可通过 Claude 的 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 声明；这是进程级设置，不能分别描述多个角色模型，本轮不自动写入。

## 项目 Overview API 配置

- 是否展示由 Integration 的 `project.supportsAuthOverride` 决定；目前只有 Claude 支持。
- 项目与用户共用配置弹窗、模型预设、变更预览和写入事务。项目只有一个槽位，不提供官方订阅切换。
- 项目槽位保存在 `<project>/.ageneat/<agent>/api-configurations.json`；绑定写入同目录的 `project-lock.json`。管理记录不保存密钥。
- 原生目标由 Adapter 声明。Claude 写入项目 `.claude/settings.local.json`，不修改用户配置。
- 每次 Apply 确认后写入。删除槽位仅清理管理记录，保留原生配置和 Library Key。
- 同项目、同 Agent 仅允许一个槽位；替换保持槽位 ID。不同项目和用户级相互隔离。
- 进入 Overview 时校验受管字段；外部变化取消 In use。它表示文件匹配，不代表已验证运行时配置优先级。
- 项目写入与删除管理记录沿用同一事务恢复流程，外部改动不会被盲目回滚。

### In use 校验例外

Codex Adapter 的 `inUseIgnoredPaths` 排除顶层 `model` 和 `model_reasoning_effort`。用户在原生客户端切换模型或思考强度不会取消 In use。Provider、地址、密钥及模型目录仍校验；写入、变更预览与执行前校验不受此例外影响。
