# 配置与策略入口

本文按当前实现整理。中文文档放在 `docs/cn`，后续英文版使用 `docs/en` 下的同名文件；本轮仅维护中文版，不迁移其他已有文档。

## 配置文件

| 入口 | 用途与使用方法 |
| --- | --- |
| [src/app/resource-policy.json](../../src/app/resource-policy.json) | 扫描、整理开关。`globalRules` 按资源类型设置；`agentRules` 增加 `agentId`；`topRules` 指定 `agentId + kind + resourceId`。通过 `scan`、`organize` 控制是否扫描、是否整理。 |
| [src/app/agent-config.json](../../src/app/agent-config.json) | Agent 名称、Logo、支持的 `editions`，以及资源访问和页面控件例外规则。UI 规则只写 `disabled` 或 `hidden`；默认可用时省略规则。 |
| [src/adapters/agent-discovery.json](../../src/adapters/agent-discovery.json) | Finding 检测规则。调整默认目录、CLI 候选、Desktop 名称/Bundle ID、包内 CLI 路径和默认启动命令。`cliPaths` 支持单层 `*`；`launch.versionPattern` 用命名捕获组 `version` 提取语义版本。 |
| [src/adapters/agent-boundaries.json](../../src/adapters/agent-boundaries.json) | 原生操作边界与路径声明，包括扫描根目录、指令/Skill 位置、项目会话位置及启动参数。修改时必须核对 Adapter 与 Rust 校验，不是任意目录的放行配置。 |
| `~/.ageneat/setting.json` | 本机设置和运行状态。`resourcePolicy.rules` 可覆盖扫描/整理策略；`agentInstallations` 保存 Finding 结果。其他字段由窗口、项目筛选、初始化等功能维护，不应把检测结果当系统策略修改。 |
| `~/.ageneat/library/presets/*.json` | 项目资源组合预设。优先通过应用创建、编辑；手动维护须遵守 [Preset 契约](../../src/contracts/preset.ts)。按目录读取，无需在 registry 中注册。 |

资源类型包括 `instruction`、`skill`、`plugin`、`mcp`。系统规则修改后随应用构建发布；涉及 Rust 内嵌 JSON 时，需要重新编译原生应用。磁盘设置和 Preset 在相应功能重新读取时生效，不保证实时刷新。

## 扫描策略示例

在 `resource-policy.json` 的 `agentRules` 中加入：

```json
{ "agentId": "codex", "kind": "plugin", "scan": true, "organize": false }
```

表示允许扫描 Codex Plugin，但不整理它。若作为本机覆盖规则，放入 `setting.json` 的 `resourcePolicy.rules`。

当前按字段取值的优先级：**用户规则 → topRules → agentRules → globalRules → 默认允许**。用户规则按 `agentId + kind` 配置；不要仅根据 `topRules` 的名字理解为不可覆盖。

## UI 规则接入

1. 在 [agentUiControls](../../src/contracts/agent-config.ts) 登记页面和稳定业务控件 ID。
2. 在 `agent-config.json` 的 `agents.<agentId>.ui.<page>.<controlId>` 中配置规则。
3. 页面调用 `useAgentUI(agentId, page, installation).get(controlId)`，用 `visible` 决定渲染、`disabled` 决定禁用、`reason` 展示原因。

`when: "desktopInstalled"` 依据调用方传入的当前 Agent `installation.desktop === true` 判断，不依据产品支持哪些 editions。Hook 不通过 DOM ID 或 CSS class 自动定位控件。

**只写 JSON 不会自动控制页面。** 控件需要显式接入；`resourcePicker.<类别>.load` 已接入用户级和项目级资源选择器，默认 `true`；`false` 只过滤候选，不影响概览、Lock、Preset 套用或写入权限。UI 状态也不能替代业务权限和原生安全校验。

详细字段参见 [agent-config.jsonc](../agent-config.jsonc)，发现规则参见 [agent-discovery.md](../agent-discovery.md)。

## 仍由代码维护的预设

| 入口 | 调整内容 |
| --- | --- |
| [src/application/neat-mode-selection.ts](../../src/application/neat-mode-selection.ts) | Neat Mode 默认选项、资源选择及 Instruction 小于 1500 tokens 的排除规则。 |
| [src/domain/new-instruction-preset.ts](../../src/domain/new-instruction-preset.ts) | 新指令预设的文案、分组与语言。 |
| [src/domain/settings.ts](../../src/domain/settings.ts) | 应用支持的语言、主题类型及默认值；声明不代表已实现对应 UI。 |
| [src/adapters/claude](../../src/adapters/claude) / [src/adapters/codex](../../src/adapters/codex) | Agent 原生配置解析、资源识别、会话读取及写入规则；JSON 未覆盖的业务行为在 Adapter 中维护。 |

当前没有独立的 `config-policy.json`、`scan-organize-policy.json` 或 Mode JSON。`library/registry.json`、`secrets/api-registry.json` 属于资源索引，项目 `project-lock.json` 属于已应用配置记录，均不是全局策略入口。

## 未选资源的静默入库（libraryOnly）

扫描保持只读。点击 `Start Organize` 后，先执行选中的整理，再收录未选中的 Skill、Plugin、MCP；Instruction 不参与。`organize: false` 同时禁止静默入库。

- Skill 仅复制；其他类型仅新增登记。
- 按整理后的 Library 状态判重；已有资源（包括不同版本）不覆盖、不提示。
- 仅有静默入库项时不创建备份，仍等待用户点击启动。单项失败静默继续，不进入整理错误汇总。
- application 入口为 `src/application/library-only.ts`；Native 契约为 `src/contracts/library-only.ts`，Rust 执行为 `src-tauri/src/runtime/library_only.rs`。契约不携带 `backupId` 或来源写入指令；新资源暂存完成后才提交登记。

## Agent 用户级配置

### 初始化完成页统计

Instruction 显示 `EST. TOKENS`：以初始化扫描为基线，在整理完成及 New Instruction 成功写入后，通过同一 Adapter 只读复查最终文件，计算“最终估算 − 初始估算”。每个 Agent 按去重后的 Instruction 总 UTF-8 字节数除以 4 向上取整。未整理、仅复制、受保护或跳过的文件只要仍在扫描范围内，就继续计入最终估算；New Instruction 只刷新原生层确认写入的 Agent。跳过新指令会复查最终状态，保留整理产生的变化。

整体跳过整理仍保留 Agent 行；已知无变化显示 `0`，扫描被策略隐藏、读取失败或存在漏读时显示 `—`。这是 Adapter 可识别的静态 Instruction 估算，不代表模型真实分词或条件规则在某个会话中的实际加载量。

默认标题为 `Initialization complete`；仅全部统计行的 Instruction 变化已知且不增加，并至少存在一项 Instruction、Skill、Plugin 或 MCP 减少时显示 `Now, every new session will start lighter!`。标题沿用原有样式；其他资源的移除/禁用计数口径不变。

用户级写入路径、独立 Lock、共享执行流程及策略边界见 [Agent 用户级配置](agent-configuration.md)。

## API Key 边界

API Key 不参与初始化扫描、整理、入库状态比对或未选中资源的静默入库。唯一录入入口为 Library 手工添加；应用到 Agent 用户级或项目级配置尚未实现。

Adapter 仍可为 MCP、Plugin 读取共享配置，备份与恢复仍覆盖这些文件，但不会提取或单独收集其中的 API Key。改写其他资源时保留既有凭据字段，不清理 Agent 原生凭据、历史备份或已有 Registry 数据；初始化中断重置也保留手工凭据库。
