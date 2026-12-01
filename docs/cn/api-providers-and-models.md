# API 服务、模型与 Agent 配置规则

[English](../en/api-providers-and-models.md) | 简体中文

服务声明请求地址，模型记录能力资料，Integration 选择协议与默认模型，Adapter 决定原生写法。

快速定位：[层级关系](#层级关系) · [默认规则](#默认模型与协议选择) · [模型获取](#动态模型获取) · [配置应用](#配置应用) · [恢复](#恢复与实现入口)

## 层级关系

```text
Provider 服务商
├── Service 套餐与地区入口
│   ├── 协议、接口地址与模型列表接口
│   └── API Key 用户保存的服务凭据
└── Model 型号、能力、参数与资料来源

Agent Integration
└── 支持的认证方式、协议优先级、默认模型与角色映射
    ↓
Agent Adapter
└── 原生路径、字段、固定值与清理规则
    ↓
配置应用
└── 用户选定的 Key、Service、模型与角色 → 预览 → 校验 → 写入
```

| 层级 | 含义 | 不代表什么 |
| --- | --- | --- |
| Provider | 品牌 | 不等于某个套餐或地区 |
| Service | 同品牌的具体服务入口 | 不保证不同入口凭据通用 |
| Model | 某型号已确认的资料 | 不保证账户有权限 |
| API Key | 关联 Service 的凭据记录 | 保存或 Fetch 成功不代表推理可用 |
| Integration | Agent 的支持能力与默认规则 | 不代表当前登录或实际生效状态 |
| 已保存配置 | 用户选择的模型与凭据引用 | 不保证已运行会话切换 |
| In use | 原生受管字段匹配上次应用结果 | 不验证余额、登录或环境覆盖 |

## 文件分工

| 文件 | 回答什么问题 | 保存什么 |
| --- | --- | --- |
| `src/domain/providers/provider-catalog.json` | 哪家服务？请求发到哪里？ | Provider 品牌；Service 的套餐、地区、平台网址、各协议地址、模型列表地址 |
| `src/domain/providers/model-category-rules.json` | 这类模型可以描述哪些能力？ | 分类允许的输入、输出、能力和参数名称 |
| `src/domain/providers/model-catalog.json` | 这个具体型号确认支持什么？ | 按 Provider 和模型 ID 保存能力、参数、资料来源及协议例外 |
| `src/domain/providers/integrations/<agent>.json` | 这个 Agent 支持哪些认证方式、协议与模型？ | 认证模式、项目认证覆盖能力；协议优先顺序；各 Service 的默认模型和角色映射 |
| `src/adapters/agent-boundaries.json` → `apiConfiguration` | 写到哪个文件、哪些字段？ | 用户级／项目级路径；文件格式；各协议的字段、固定值和待清理字段 |

**Provider 是品牌。Service 是该品牌下具体的套餐与地区入口。** 一个 Provider 可以有多个 Service。模型资料按 Provider 保存，避免在每个 Service 重复维护。

## 认证与作用域

`supportedAuthModes` 声明 `officialLogin` 与 `apiKey`。
官方模式不会代替用户登录，也不检测订阅是否有效。

| Agent | 用户级目标 | 项目级覆盖 |
| --- | --- | --- |
| Claude | `~/.claude/settings.json` | 支持，写 `.claude/settings.local.json` |
| Codex | `~/.codex/config.toml` | 不支持，继承用户设置 |

`project.supportsAuthOverride` 只表达项目独立 API Key 能力，不包含项目独立官方登录。
项目不支持时返回 unsupported，不退回用户级写入。

## 模型资料

- 按 Provider 与模型 ID 保存，避免每个 Service 重复维护。
- 分类定义允许值，型号只填写已确认的能力与参数。
- 缺省表示未知，不显示为“不支持”，也不据此阻断写入。
- 输入 token 上限与总上下文分开记录。不要按名字、版本或发布时间猜测能力。
- 参数用于展示，不自动写入 Agent 配置；明确声明的 Adapter 转换除外。
- 不维护历史型号全集，不维护 `jsonOutput`、`jsonSchemaOutput` 或 `protocolCapabilities`。
- 当前仅启用 Language 分类，其他分类未接入功能。

### 思考信息

`capabilityOptions.reasoning` 配合 `capabilities.reasoning` 使用。

| 字段 | 含义 |
| --- | --- |
| `effortLevels` | 已确认的强度档位 |
| `defaultEffort` | 默认档位，必须在可选值内 |
| `canDisable` | 是否能关闭思考 |
| `defaultEnabled` | 未指定时是否启用 |

始终思考的模型使用 `canDisable: false`，不重复写 `defaultEnabled`。
思考开关不是强度，输出上限不是思考预算。不同 Service 的型号不要混用。
具体资料与官方来源以 `model-catalog.json` 为准。

## 默认模型与协议选择

Integration 按 Service 声明默认模型、角色映射与可选模型目录。
默认值是 Ageneat 的预设，不是模型能力等价或账号权限承诺。
用户可选择 Fetch 返回的型号；无列表接口时手填 Model ID。

协议取 Service、Agent 与主模型／角色模型例外的交集，再按 Agent 优先级选择。
`protocolOverrides[serviceId].supportedProtocols` 只能缩小 Service 范围。
无交集或 Adapter 缺少写入规则时拒绝应用，不进行协议转换。
TS 与 Rust 独立核对相同规则。

## 动态模型获取

只请求编译期声明的地址与请求头。禁止重定向，错误只返回分类。
连接超时 8 秒，单次请求超时 20 秒。
单页响应最多 1 MiB，最多 20 页、2,000 个模型。
接口返回资料优先，Kimi / DeepSeek 本地资料作为补充。

### 接口声明与支持范围

- `modelsUrl`：完整模型列表地址；缺省时不提供 Fetch，Agent 配置手填 Model ID。
- `modelListFormat`：默认 OpenAI `data[]`；`anthropic` 使用游标，`google` 使用页令牌，`dashscope` 使用 `output.models` 与页码。
- `modelListAuth`：默认 Bearer；`apiKey` 对应 `x-api-key`，`googleKey` 对应 `x-goog-api-key`。
- `modelListHeaders`：编译期固定协议头；不接受用户提供的 URL 或请求头。
- `modelDetailsUrl`：可选补充资料地址，目前用于 xAI；补充失败不丢弃主列表。
- `ApiModel.metadata`：归一化的直接返回资料；输入上限与总上下文分开保存。
- Integration Service 的 `supportsModelCatalog: false`：不生成依赖静态能力资料的 Codex 目录；切换时移除旧目录引用。型号由 Fetch 后选择或手填，不维护历史型号全集。

新增服务仅支持按量付费，国内／国际凭据分开选择：

| Provider | 模型获取 | Claude | Codex |
| --- | --- | --- | --- |
| OpenAI | `/v1/models` | — | Responses |
| Anthropic | `/v1/models`，分页及原生能力 | Messages | — |
| Google | Gemini Developer API，分页及原生参数 | — | — |
| xAI | `/v1/models`，补充 `/v1/language-models` | — | Responses |
| 智谱 / Z.ai | 未确认公开列表契约；手填型号 | Messages | Responses |
| MiniMax | `/v1/models` | Messages | Responses |
| Qwen | `/api/v1/models`，仅查询千问文本生成模型 | Messages | Responses |

Google 可保存密钥、获取模型，当前 Agent 协议无交集时不允许 Apply。Qwen 使用官方仍支持的共享域名与原生模型路径组合，不要求工作空间 ID；尚未使用真实密钥验证。既有 Kimi Coding 配置不变。

- 资料来源（2026-11-29 核对）：[OpenAI](https://developers.openai.com/api/reference/resources/models/methods/list)、[Anthropic](https://platform.claude.com/docs/en/api/models/list)、[Google](https://aistudio.google.com/api-reference/models/list-models)、[xAI](https://docs.x.ai/developers/rest-api-reference/inference/models)、[智谱](https://docs.bigmodel.cn/cn/coding-plan/notice/api-key-management)、[Z.ai](https://docs.z.ai/devpack/notice/api-key-management)、[MiniMax](https://platform.minimax.cn/docs/api-reference/models/openai/list-models)、[Qwen](https://help.aliyun.com/zh/model-studio/list-models)。

这些规则文件不保存用户密钥。

## API Key 存储

记录关联 `serviceId`，包含名称、备注与密钥。同服务、同密钥重复添加复用记录。
新记录使用 UUID，删除后不复用。名称和备注长度见 [resource-text.ts](../../src/domain/resource-text.ts)。
密钥在 Registry 中明文保存；掩码仅控制展示，权限与日志边界见 [存储与安全](storage-and-safety.md)。

## 配置应用

1. prepare 只读解析 Service、模型、角色、原生配置与 Lock，生成基准。
2. 展示删除与写入字段。预览可能包含明文密钥，仅用于当前弹窗。
3. Confirm 后重新计算并核对凭据、动作、文件与 Lock 基准。过期预览拒绝执行。
4. JSON 按字段合并，TOML 保留无关字段与注释。只清理声明的冲突字段。
5. Rust 读取密钥并执行事务。成功清理日志，失败按事务规则恢复。

Cancel 不写文件。无变化不写文件。配置成功只代表文件写入成功，不验证推理调用。
不修改系统环境变量、Shell 配置、官方认证文件或 Keychain，不自动重启 Agent。

## Lock 记录

用户写入记录到 `agent-lock.json`，项目写入记录到 `project-lock.json` 的独立 `apiConfiguration` 字段：

- `resourceId`：API Key Registry 记录引用。
- `serviceId`：Provider 服务身份，可从 catalog 推导 Provider。
- `protocol`：实际选中的原生接口协议。
- `model`、`roles`：本次写入的模型和角色映射。
- `targetPath`、`managedFields`：写入文件及受管字段范围。

每个 Agent、每个范围只保留一个当前绑定；再次配置替换绑定。Lock 不保存密钥、配置正文或订阅登录信息，API 不进入 Skill/MCP 的资源状态及 Modified 流程。普通资源 Apply 和 lock 序列化保留此字段。显式清理全部管理记录仍沿用原有语义。

新 API Key 记录使用 UUID，删除后不复用 ID。删除 Library API Key 仍不删除已配置的原生密钥；原有绑定可能引用已不存在的记录，再次写入必须选择有效的 Library 记录。

## 用户级槽位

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

### Claude 上下文标记

- `agent-boundaries.json` 的 `modelContextSuffix` 声明原生写入后缀规则。
- Claude 不写入顶层 `model`，Apply 时清理该旧字段并在预览列出。仅写入角色映射。写入各角色模型时，读取 `model-catalog.json` 中对应 Provider／模型的 `parameters.contextWindow`。达到 1,000,000 tokens 时追加 `[1m]`，已有后缀不重复追加。
- Library、槽位请求及 Lock 绑定保留原始模型 ID。预览与执行使用同一转换逻辑。
- 未收录或小于 1M 的模型保持原样。Codex 不追加后缀。
- 非 1M 窗口可通过 Claude 的 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 声明；这是进程级设置，不能分别描述多个角色模型，不自动写入。

## 项目级槽位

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

## Codex 模型目录

仅声明支持模型目录的 Service 才生成原生目录。
`supportsModelCatalog: false` 时切换配置会移除旧目录引用，不生成缺少可靠资料的目录。

- 路径为 `~/.ageneat/agents/codex/forcodex-<apiKeyId>-models.json`，不包含密钥。
- 模板和字段映射由 Adapter 声明，候选来自 Integration，能力来自模型资料。
- 目录、原生配置、Lock 和槽位参与同一事务；先写目录，再写配置。
- 有静态候选的服务未 Fetch 或 Fetch 失败时可沿用预设；Fetch 成功后默认模型必须在选择中。
- 检测到 Desktop 时才写入声明的 `desktopConstants`；CLI 单独安装不新增。
- 切回官方恢复首次接管前的桌面字段，只移除模型目录引用，保留目录文件。
- 删除槽位也保留目录，避免破坏仍引用它的原生配置。
- 目录被外部修改或删除时取消 In use。

## 恢复与实现入口

日志位于 `~/.ageneat/tmp/api-config-operations/<target-hash>/pending.json`。
日志可能包含旧、新配置，按私密数据保护。未完成事务阻止同目标再次写入。
失败尝试回滚；遇到外部变化停止并保留记录。成功操作不提供“撤销上次配置”。

| 入口 | 职责 |
| --- | --- |
| `application/api-key-import.ts` | 表单与模型获取流程 |
| `application/api-configuration.ts` | 配置准备、应用与恢复 |
| `adapters/api-configuration.ts` | 模型、协议与原生计划 |
| `runtime/api_provider.rs` | 模型请求、认证与响应限制 |
| `runtime/api_configuration.rs` | 原生独立校验、写入与恢复 |

## 原生配置参考

- [Claude Code 设置范围](https://code.claude.com/docs/en/settings)
- [Claude Code 模型配置](https://code.claude.com/docs/en/model-config)
- [Codex 配置参考](https://developers.openai.com/codex/config-reference)
- [DeepSeek 的 Codex 配置](https://api-docs.deepseek.com/quick_start/agent_integrations/codex/)
- [Kimi 按量付费的 Codex 配置](https://platform.kimi.com/docs/guide/codex-kimi)
- [Kimi 的 Claude Code 配置](https://platform.kimi.com/docs/guide/claude-code-kimi)
- [Kimi Coding 的 Codex 配置](https://www.kimi.com/code/docs/third-party-tools/codex.html)
