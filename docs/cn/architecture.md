# 架构与配置入口

[English](../en/architecture.md) | 简体中文

Ageneat 将资源保存在 Library，再按需应用到 Agent 或项目。Library、原生配置和管理记录分别维护。

## 核心概念

| 概念 | 含义 |
| --- | --- |
| Library | 可复用资源。入库不等于已应用 |
| 原生配置 | Agent 实际读取的文件与条目 |
| Lock | Ageneat 管理的引用、输出归属及比较基线 |
| Preset | 可再次应用的资源组合，不是文件备份 |
| Adapter | 解释 Agent 原生格式，声明能力并生成变更计划 |

## 分层职责

| 层 | 职责 | 边界 |
| --- | --- | --- |
| React / UI | 展示、交互、草稿与界面状态 | 不编排扫描、整理或恢复 |
| application | 预检、计划、冲突与流程编排 | 依赖接口，可脱离 React 测试 |
| Adapter | 原生路径、格式、字段、启停语义 | 不依赖 UI，不保存用户密钥 |
| app | 组装 Adapter、服务与 Tauri 接口 | 不复制业务规则 |
| Rust | 受限读取、存储、执行与恢复 | 独立校验路径、链接、哈希及权限 |
| platform | 系统路径、进程、权限与链接操作 | 不增加 Agent 业务分支 |

新增功能优先复用有限执行请求。不要提前引入通用引擎。
命名与代码规范见 [AGENTS.md](../../AGENTS.md)。

## 配置文件

| 入口 | 用途与使用方法 |
| --- | --- |
| [src/app/resource-policy.json](../../src/app/resource-policy.json) | 扫描、入库与管理权限。`globalRules` 按资源类型设置；`agentRules` 增加 `agentId`；`topRules` 指定 `agentId + kind + resourceId`。通过 `scan` 控制扫描，`import` 控制入库，`access` 控制是否允许管理（`managed` / `readOnly`）。 |
| [src/app/agent-config.json](../../src/app/agent-config.json) | Agent 信息、用户级／项目级资源范围、插件子资源能力、API 配置作用域及界面例外。统一声明是范围的唯一来源，原生规则仍由 Adapter 实现。 |
| [src/adapters/agent-discovery.json](../../src/adapters/agent-discovery.json) | Finding 检测规则。调整默认目录、CLI 候选、Desktop 名称/Bundle ID、包内 CLI 路径和默认启动命令。`cliPaths` 支持单层 `*`；`launch.versionPattern` 用命名捕获组 `version` 提取语义版本。 |
| [src/adapters/agent-boundaries.json](../../src/adapters/agent-boundaries.json) | 原生操作边界与路径声明，包括扫描根目录、指令/Skill 位置、项目会话位置及启动参数。修改时必须核对 Adapter 与 Rust 校验，不是任意目录的放行配置。 |
| `~/.ageneat/setting.json` | 本机设置和运行状态。`resourcePolicy.rules` 可覆盖扫描/入库策略；`agentInstallations` 保存 Finding 结果。其他字段由窗口、项目筛选、初始化等功能维护，不应把检测结果当系统策略修改。 |
| `~/.ageneat/library/presets/*.json` | 项目资源组合预设。优先通过应用创建、编辑；手动维护须遵守 [Preset 契约](../../src/contracts/preset.ts)。按目录读取。 |

资源类型包括 `instruction`、`skill`、`plugin`、`mcp`。系统规则修改后随应用构建发布；涉及 Rust 内嵌 JSON 时，需要重新编译原生应用。磁盘设置和 Preset 在相应功能重新读取时生效，不保证实时刷新。

## 扫描策略示例

在 `resource-policy.json` 的 `agentRules` 中加入：

```json
{ "agentId": "codex", "kind": "plugin", "scan": true, "import": false }
```

表示允许扫描 Codex Plugin，但不整理、不入库，也不加入初始化 agent-lock。若作为本机覆盖规则，放入 `setting.json` 的 `resourcePolicy.rules`。

- `scan`、`import` 按字段取值的优先级：**用户规则 → topRules → agentRules → globalRules → 默认允许**。
- 用户规则按 `agentId + kind` 配置。
- 同层优先匹配更具体的规则。
- `topRules` 只在内置规则中优先，用户规则仍可覆盖扫描与入库开关。
- 任一匹配规则声明 `readOnly` 时均保持只读，用户不能解除内置只读限制。

## 仍由代码维护的预设

| 入口 | 调整内容 |
| --- | --- |
| [src/application/neat-mode-selection.ts](../../src/application/neat-mode-selection.ts) | Neat Mode 默认选项、资源选择及 Instruction 小于 1500 tokens 的排除规则。 |
| [src/domain/new-instruction-preset.ts](../../src/domain/new-instruction-preset.ts) | 新指令预设的文案、分组与语言。 |
| [src/contracts/preferences.ts](../../src/contracts/preferences.ts) | 应用偏好字段与默认值；实际页面由 Settings 维护。 |
| [src/adapters/claude](../../src/adapters/claude) / [src/adapters/codex](../../src/adapters/codex) | Agent 原生配置解析、资源识别、会话读取及写入规则；JSON 未覆盖的业务行为在 Adapter 中维护。 |

- 当前没有独立的 `config-policy.json`、`scan-organize-policy.json` 或 Mode JSON。
- `secrets/api-registry.json` 保存 API Key。
- `project-lock.json`、`agent-lock.json` 记录已应用配置，均不是全局策略入口。
- Library 不再使用 `registry.json`。

## Agent 身份

`claude`、`codex` 是稳定身份，CLI / Desktop 只是运行形态。
原生目录、文件和第三方标识保持原名。具体接入见 [Agent Adapter 开发指南](agent-adapters.md)。

## 规则维护

- 原生行为放在 Adapter，跨作用域流程放在 application。
- 权限、路径及写入范围同时接受 Rust 校验。
- 每条规则只维护一个正文位置。其他主题通过链接引用。
- 文档描述当前行为。发布历史保留在 `../releases/`，不追加开发流水。

## Agent 能力声明

`agent-config.json` 的 `resources.user/project` 控制 Overview、候选选择与自动发现范围，未声明的资源不管理。`apiConfiguration` 单独控制 API 配置作用域；integrations 只维护协议和服务映射，不重复声明作用域。

注册表检查已声明资源的必要实现，并为 API Adapter 绑定支持范围。应用层在配置预检、执行和插件操作入口复核资源范围；能力声明不替代 Rust 的独立安全检查。Rust API 写入也读取同一份内置作用域声明。

插件 `children` 存在即支持展开；`toggle: false` 仅查看。实际整包状态、保存的选择和是否允许修改由 Adapter 返回，通用组件不根据子项自行推导原生语义。发现请求的空 `skillRoot` 仅表示跳过技能扫描，非空路径仍受原生边界校验。

现有三个 Adapter 已接入；Hermes 只在 `src/app/agent-config.draft.jsonc` 中保留讨论稿，未注册或启用。

### 原生 MCP 单项编辑

Overview 的 MCP 编辑复用 Instruction 弹窗与未保存确认交互，以 JSON 展示单个连接配置。`application/native-mcp` 负责读取和保存流程，Adapter 的 `previewMcp`、`editMcp` 解释及转换原生 JSON/TOML。Rust 的有限读写请求独立验证作用域、配置路径、资源保护、文件哈希和单项修改范围，并复用备份与原子写入；不执行连接配置中的认证辅助脚本。保存不会更新 Library 副本或 Lock 基准。
