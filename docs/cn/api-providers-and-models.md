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
| `src-tauri/resources/models-dev/catalog.json.br` | 这个具体型号确认支持什么？ | 完整 Models.dev Brotli 快照，由脚本生成，不手工编辑模型参数 |
| `src/domain/providers/integrations/generic.json` | 通用预设选什么？ | 各 Service 的有序推荐型号与槽位数量 |
| `src/domain/providers/integrations/<agent>.json` | 这个 Agent 支持哪些认证方式、协议与模型？ | 认证模式、项目认证覆盖能力；协议优先顺序；各 Service 的默认模型和角色映射 |
| `src/adapters/agent-boundaries.json` → `apiConfiguration` | 写到哪个文件、哪些字段？ | 用户级／项目级路径；文件格式；各协议的字段、固定值和待清理字段 |

**Provider 是品牌。Service 是该品牌下具体的套餐与地区入口。** 一个 Provider 可以有多个 Service。Service 的 `modelsDevProvider` 映射到 Models.dev 的地区和套餐入口，同名模型不跨服务借用资料。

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

- 按 Service 的 `modelsDevProvider` 与模型 ID 精确查找，地区和套餐相互隔离。
- 分类定义允许值，型号只填写已确认的能力与参数。
- 缺省表示未知，不显示为“不支持”，也不据此阻断写入。
- 输入 token 上限与总上下文分开记录。不要按名字、版本或发布时间猜测能力。
- 参数用于展示，不自动写入 Agent 配置；明确声明的 Adapter 转换除外。
- 内置完整原始目录；运行时只转换当前支持服务的语言模型字段，不解释外部可执行配置。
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
具体资料与官方来源以 Models.dev 缓存目录 为准。

## 默认模型与协议选择

`integrations/generic.json` 按 Service 声明 1～3 个推荐型号，首项为默认候选，界面提供 5 个槽位。
Agent 声明 `modelSelection: generic` 接入共享预设；`roleMapping` 则自行声明角色映射。
Fetch 前使用无箭头输入框；成功后使用下拉框。Fetch 不覆盖已选值，右侧按 API 优先、内置补全显示思考档位；未知档位留空。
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
- 原生模型目录能力由 Adapter 声明，不再在 Integration 按服务维护目录开关。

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
- Claude 不写入顶层 `model`，Apply 时清理该旧字段并在预览列出。仅写入角色映射。写入各角色模型时，读取 Models.dev 缓存目录 中对应 Provider／模型的 `parameters.contextWindow`。达到 1,000,000 tokens 时追加 `[1m]`，已有后缀不重复追加。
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

Adapter 声明目录模板、必需资料与能力字段映射。所选模型资料齐全时生成目录。
未知单型号沿用原生目录并移除旧目录引用；多型号缺少必要资料时拒绝写入，不能静默只保存第一项。

- 路径为 `~/.ageneat/agents/codex/forcodex-<apiKeyId>-models.json`，不包含密钥。
- 模板和字段映射由 Adapter 声明，候选来自 Integration，能力来自模型资料。
- 目录、原生配置、Lock 和槽位参与同一事务；先写目录，再写配置。
- 未 Fetch 或 Fetch 失败时保留预设及用户选择；默认型号始终包含在保存的列表中。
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

## Models.dev 数据与缓存（2026-12-07）

完整资料来自 `https://models.dev/api.json?type=all`，通过 `npm run update:models` 下载、校验并生成 `src-tauri/resources/models-dev/catalog.json.br` 和 `manifest.json`，同时保留 MIT 许可证。构建和启动均无需联网；当前未实现自动在线更新。

Rust 将压缩快照内置到二进制，首次启动解压到系统应用数据目录的 `model-catalog/models-dev-<sha256>.json`。后续启动校验长度与 SHA-256 后复用；损坏则原子重建，新版本快照使用新的哈希文件名。缓存路径由后端决定，拒绝符号链接；缓存不可写时使用内存中的内置资料，不阻塞应用。

React 渲染前，app 层通过 Native 命令加载目录，application 注入 domain 查询层。浏览器开发与 preview 由 Vite 从同一 Brotli 文件提供解压资料；完整 JSON 不进入前端构建产物。Rust 执行端从同一受校验快照独立读取相关服务能力，保留配置写入前的安全校验。

外部资料的 `reasoning_options` 映射思考档位与已声明的开关；未声明的默认档位、默认开启状态与关闭能力保持未知。`verifiedAt` 在内部查询结构中承载上游 `last_updated`，不是 Ageneat 人工核验时间。推荐模型、角色映射和 Agent 写入规则仍由 Integration / Adapter 维护，不由数据源自动改变。Codex 模板的默认思考值不在支持档位中时使用首个支持档位；这是配置默认值，不声明为厂商默认值。

### Pi 模型能力写入

- Fetch 结果随本次应用传入；按模型 ID 匹配，不把未选型号写入。
- API 字段优先；缺失字段由 Models.dev 缓存目录 补全。明确的 `false`、空数组不回退。
- Pi Adapter 转换 `contextWindow`、`maxTokens`、`input`、`reasoning` 和 `thinkingLevelMap`。名称来自 API，未知参数不猜测。
- Pi 输入只写 `text` / `image`；不直接写入视频、音频声明。
- 未支持的思考档位置为 `null`；`none` 映射为 Pi 的 `off`。只声明能力，不设置启动默认强度。
- 未重新 Fetch 的已保存配置保留此前模型资料；重新 Fetch 后重新合并。
- Rust 仅接受受限模型字段，独立验证型号对应关系、数值范围、模态和思考映射；不接受模型内的地址、密钥或命令字段。
- `models.json` 的 `providers` 每次只保留当前 Provider，自定义 ID 统一加 `-custom` 后缀；保留其他顶层字段，不修改 `auth.json` 或 `settings.json`。未核验的费用及 `compat` 参数不自动生成。

### Pi 官方目录与自定义配置（2026-12-07）

- `integrations/pi.json` 按 Service 固定声明 `nativeProviderId`、协议和 `officialCatalog` 地址，选择 API Key 时直接决定官方单选是否可用，不联网猜测套餐支持情况。
- 官方映射：Kimi 按量中国/国际 → `moonshotai-cn` / `moonshotai`，Kimi Coding 中国 → `kimi-coding`，DeepSeek → `deepseek`，OpenAI → `openai`，Anthropic → `anthropic`，Google → `google`，xAI → `xai`，MiniMax 中国/国际 → `minimax-cn` / `minimax`。
- Kimi Coding 国际区暂无独立原生映射；Qwen、智谱按量服务不套用 Coding/Token Plan 目录。这些服务使用 `ageneat-<serviceId>-custom` 自定义 Provider。
- 支持时默认官方单选，显示说明；切换自定义只替换下方区域为原通用预设，保留当前表单。Apply 才获取资料和写入。现有变更预览确认保留。
- 目录请求不携带 API Key，固定 HTTPS 地址、禁用重定向、限制超时和响应大小，校验 Provider、协议、地址及模型基本字段。仅导入允许的模型参数，保留 Pi 的 `compat`、`thinkingLevelMap`、费用与输入限制，不导入凭据和请求头。
- 官方获取失败时先读取 `~/.ageneat/cache/model-catalog/` 的同 Service 最近有效快照；仍不可用则使用通用预设与 Models.dev 资料，经 Pi Adapter 转换。资料不足时不写入。提示区分网络、超时、HTTP、资料校验与缓存保存失败。
- Ageneat 缓存包含下载时间、官方修改时间及 ETag；内容摘要快照将应用操作绑定到同一份资料，执行端再次校验摘要与数据。路径拒绝符号链接，文件名不使用冒号。
- 官方模式将通过校验的定义合并到 Pi 实际读取的 `~/.pi/agent/models-store.json`，保留其他 Provider、官方版本时间及更新标记；不以旧快照覆盖更新的官方缓存。`models.json` 写入对应 Provider 的 API Key，不把官方定义长期固定为用户覆盖项。
- 每次应用整体替换 `models.json.providers`，仅保留当前选择的一项；文件其他顶层字段保留。官方模式使用原生 ID，自定义和 Models.dev 降级使用 Integration 中明确登记的 `customProviderId`（原生/服务标识加 `-custom`），避免与官方目录合并。模式切换移除前一个 Provider 及其模型定义；不清空 `models-store.json` 历史缓存。
- 原生缓存与 `models.json`、管理记录纳入同一预览校验和恢复事务；并发改动拒绝覆盖。成功提示表示写入成功，不表示已验证 API 余额或聊天调用。
- 不读写 `auth.json`，不修改 `settings.json` 的默认模型与思考强度。Pi API Key 仍是用户级配置，Project 继承，不新增项目级认证文件。
- 手动刷新官方目录：`pi update --models`。重新 Apply 后旧 Provider 条目将按单 Provider 规则替换。

- Apply 的进度和结果显示在变更弹窗左下角：Pi 官方适配仅显示下载中、下载成功或下载失败；无下载流程不显示预览就绪文案，写入失败单独提示。下载与写入期间禁用确认；写入前保留一次预览确认，写入成功后立即关闭并更新页面，不再等待第二次确认；失败保留错误结果供用户关闭。下载失败显示原因、回退状态及 `pi update --models` 手动更新指令；请求总超时 90 秒，连接超时 20 秒。

- 官方下载前通过只读 `catalogPreview` 显示凭据变更，预览不含可执行令牌；下载后重新生成最终预览及确认令牌，失败回退造成的内容变化必须在确认前展示。成功为绿色、失败为红色，处理中显示 loading 图标。
