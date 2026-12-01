# Provider、模型与 Agent 规则

**服务提供地址，模型提供资料，Integration 选择协议，Adapter 决定怎么写。**

## 文件分工

| 文件 | 回答什么问题 | 保存什么 |
| --- | --- | --- |
| `src/domain/providers/provider-catalog.json` | 哪家服务？请求发到哪里？ | Provider 品牌；Service 的套餐、地区、平台网址、各协议地址、模型列表地址 |
| `src/domain/providers/model-category-rules.json` | 这类模型可以描述哪些能力？ | 分类允许的输入、输出、能力和参数名称 |
| `src/domain/providers/model-catalog.json` | 这个具体型号确认支持什么？ | 按 Provider 和模型 ID 保存能力、参数、资料来源及协议例外 |
| `src/domain/providers/integrations/<agent>.json` | 这个 Agent 支持哪些认证方式、协议与模型？ | 认证模式、项目认证覆盖能力；协议优先顺序；各 Service 的默认模型和角色映射 |
| `src/adapters/agent-boundaries.json` → `apiConfiguration` | 写到哪个文件、哪些字段？ | 用户级／项目级路径；文件格式；各协议的字段、固定值和待清理字段 |

**Provider 是品牌。Service 是该品牌下具体的套餐与地区入口。** 一个 Provider 可以有多个 Service。模型资料按 Provider 保存，避免在每个 Service 重复维护。

## 关系图

```text
provider-catalog.json
  Provider ──→ 多个 Service ──→ 各协议的请求地址
      │                │
      │                └── serviceId ←── integrations/<agent>.json
      │                                   协议优先级、默认模型、角色映射
      ↓
model-catalog.json ←── model-category-rules.json
具体型号资料     允许使用的能力与参数名称
      │
      └── 可选：按 serviceId 声明协议例外

Service 协议 ∩ Agent 协议 ∩ 模型例外
      ↓ 按 Agent 优先顺序选择
agent-boundaries.json → 决定配置路径与字段 → Rust 校验并写入
```

## 三个容易混淆的点

**Integration 的认证字段是能力声明，不是登录状态。** `supportedAuthModes` 使用 `officialLogin`（原生官方登录）和 `apiKey`（官方平台或第三方 API Key）。声明 `officialLogin` 不代表用户已经登录、订阅有效，也不代表已实现官方登录切换。

`project.supportsAuthOverride` 只记录一个布尔值：`false` 表示项目只能继承用户认证；`true` 表示项目可配置独立 API Key，未配置时仍继承用户设置，不包含项目独立官方登录。Claude 为 `true`，Codex 为 `false`。本轮仅补充声明与现有 Adapter 写入范围的一致性检查，不改变写入流程或原生登录凭据。

**分类定义允许填写的范围；模型只填写范围内已确认支持的项。新增范围外的值，先更新分类规则。**

例如分类允许 `text`、`image` 输入，模型只确认支持文字，就只填写 `text`。目前只启用 Language，其他分类留空。

**能力只记录确认支持的项。**

未填写就不展示，不标为“不支持”，也不据此阻止写入。参数只用于资料展示，不自动写入 Agent 配置。

**能力展示与协议选择分开维护。现阶段不维护 `jsonOutput`、`jsonSchemaOutput` 信息，也不记录 `protocolCapabilities`。**

思考信息放在 `capabilityOptions.reasoning`，与 `capabilities` 中的 `reasoning` 配合使用：

| 字段 | 含义 |
| --- | --- |
| `effortLevels` | 已确认支持的可调强度：`low`、`high`、`max` |
| `defaultEffort` | 未指定强度时的服务默认值，必须属于该模型的 `effortLevels` |
| `canDisable` | 能否关闭该模型自身的思考 |
| `defaultEnabled` | 未指定开关时是否开启思考 |

分类文件中的数组是允许值；模型文件中填写具体值。缺省不表示不支持。始终思考的模型填写 `canDisable: false`，不重复填写 `defaultEnabled`。思考开关不算强度等级，输出 token 上限也不算思考预算。

本次思考资料核查日期为 2026-11-16，来源见各模型的 `sources`。Kimi 的 `kimi-*` 型号按 PAYG Chat Completions 文档记录，K3 系列默认 `max`；不将其套用于 Coding 的 `k3` 等不同模型 ID。Coding 默认 `high`，后续收录时独立记录；若同一 ID 在不同 Service 中有差异，再按 Service 增加例外。当前这些资料不参与请求参数或 Agent 配置写入。

| 模型字段 | 用途 | 是否影响协议选择 |
| --- | --- | --- |
| `capabilities` | 通用能力，如对话、推理 | 否 |
| `protocolOverrides[serviceId].supportedProtocols` | 该型号在指定 Service 下的协议限制 | 是 |

没有协议例外时，继承 Service。填写例外后，只能缩小 Service 的协议范围。主模型和所有角色模型都必须满足要求。无共同协议就拒绝写入，不进行协议转换。

## 修改时找哪里

| 要改什么 | 修改位置 |
| --- | --- |
| 品牌、套餐、地区、Base URL、Fetch models 地址 | `provider-catalog.json` |
| 某型号的上下文、输入输出、能力或协议例外 | `model-catalog.json` |
| 新增一种能力名称或模型分类 | `model-category-rules.json`，同步类型与展示文案 |
| 某 Agent 的协议优先级、默认模型、角色模型 | `integrations/<agent>.json` |
| Agent 原生配置路径或字段 | `agent-boundaries.json` 的 `apiConfiguration` |

## 代码如何使用这些文件

- `catalog.ts`、`models.ts`：提供类型和查询方法，不重复保存规则。
- `src/adapters/api-configuration.ts`：解析模型与协议，生成写入请求。
- `src-tauri/src/runtime/api_configuration.rs`：独立复核规则，执行文件写入与恢复。
- `src/ui/features/api-key/model-list.tsx`：导入页和 Library 共用的模型详情。

**Fetch models 决定列表有哪些型号，优先展示接口实际返回的资料。** 未返回的上下文、模态、推理档位不推断；既有 Kimi、DeepSeek 本地资料仍作为补充。列表获取成功不代表模型权限、余额或推理调用已验证。

### 动态模型发现

- `modelsUrl`：完整模型列表地址；缺省时不提供 Fetch，Agent 配置手填 Model ID。
- `modelListFormat`：默认 OpenAI `data[]`；`anthropic` 使用游标，`google` 使用页令牌，`dashscope` 使用 `output.models` 与页码。
- `modelListAuth`：默认 Bearer；`apiKey` 对应 `x-api-key`，`googleKey` 对应 `x-goog-api-key`。
- `modelListHeaders`：编译期固定协议头；不接受用户提供的 URL 或请求头。
- `modelDetailsUrl`：可选补充资料地址，目前用于 xAI；补充失败不丢弃主列表。
- `ApiModel.metadata`：归一化的直接返回资料；输入上限与总上下文分开保存。
- Integration Service 的 `supportsModelCatalog: false`：不生成依赖静态能力资料的 Codex 目录；切换时移除旧目录引用。型号由 Fetch 后选择或手填，不维护历史型号全集。

本次新增仅支持按量付费，国内／国际凭据分开选择：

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

资料来源（2026-11-29 核对）：[OpenAI](https://developers.openai.com/api/reference/resources/models/methods/list)、[Anthropic](https://platform.claude.com/docs/en/api/models/list)、[Google](https://aistudio.google.com/api-reference/models/list-models)、[xAI](https://docs.x.ai/developers/rest-api-reference/inference/models)、[智谱](https://docs.bigmodel.cn/cn/coding-plan/notice/api-key-management)、[Z.ai](https://docs.z.ai/devpack/notice/api-key-management)、[MiniMax](https://platform.minimax.cn/docs/api-reference/models/openai/list-models)、[Qwen](https://help.aliyun.com/zh/model-studio/list-models)。

这些规则文件不保存用户密钥。写入流程与 Lock 记录见 [API Key 写入基础](api-configuration.md)。
