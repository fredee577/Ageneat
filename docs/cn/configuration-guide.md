# 配置与策略入口

本文按当前实现整理。中文文档放在 `docs/cn`，后续英文版使用 `docs/en` 下的同名文件；本轮仅维护中文版，不迁移其他已有文档。

## 配置文件

| 入口 | 用途与使用方法 |
| --- | --- |
| [src/app/resource-policy.json](../../src/app/resource-policy.json) | 扫描、入库与管理权限。`globalRules` 按资源类型设置；`agentRules` 增加 `agentId`；`topRules` 指定 `agentId + kind + resourceId`。通过 `scan` 控制扫描，`import` 控制入库，`access` 控制是否允许管理（`managed` / `readOnly`）。 |
| [src/app/agent-config.json](../../src/app/agent-config.json) | Agent 名称、Logo、支持的 `editions`，以及资源选择器加载和页面控件例外规则。UI 规则只写 `disabled` 或 `hidden`；默认可用时省略规则。 |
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

`scan`、`import` 按字段取值的优先级：**用户规则 → topRules → agentRules → globalRules → 默认允许**。用户规则按 `agentId + kind` 配置；同层优先匹配更具体的规则；`topRules` 只在内置规则中优先，用户规则仍可覆盖扫描与入库开关。任一匹配规则声明 `readOnly` 时均保持只读，用户不能解除内置只读限制。

## 整理准备与用户选择

入口在 [organize-workflow.ts](../../src/application/organize-workflow.ts)：

- `prepareOrganize()`：候选预检 → 处理冲突 → 等待用户执行。点击前不创建备份；点击 `Start Organize` 后先完成备份，再按已确认计划整理，备份失败不执行整理。仅有 `libraryOnly` 时跳过备份，仍等待点击。
- `startOrganize()`：用户点击后备份 → 备份成功后整理选中资源 → `libraryOnly` 静默入库 → 满足完成条件后进入收尾。初始化收尾登记 agent-lock、创建初始 Preset，再进入后续初始化步骤。

| 术语 | 含义 |
| --- | --- |
| Mode 未选类别 | 不整理来源；符合条件的 Skill、MCP、Plugin 最后走 `libraryOnly`，Instruction 不入库。 |
| `userSkip`：保留来源 | 已选类别中的单项选择：Instruction 跳过整项；Skill 改为复制；MCP、Plugin 保留来源配置后仍可入库。冲突关联项、软链接不提供相应跳过选项。 |
| Protected：策略禁止 | `access:readOnly`，允许扫描与入库时走 `libraryOnly`；不修改原生来源、不进入 Lock。被选中的只读项在计划页展示为 Read only / 只读。 |
| `libraryOnly`：仅入库 | 不修改来源、不创建备份；同名不同内容静默跳过，失败静默且不标记成功。执行时重新检查 Library。 |

备份不因 `userSkip` 缩减或清除。初始化入库冲突的 `replace / new / remove` 与Skill、MCP、Plugin 配置应用的 `Keep existing / Replace` 属于不同流程。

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

当前没有独立的 `config-policy.json`、`scan-organize-policy.json` 或 Mode JSON。`secrets/api-registry.json` 保存 API Key；`project-lock.json`、`agent-lock.json` 记录已应用配置，均不是全局策略入口。Library 不再使用 `registry.json`。

## 未选资源的静默入库（libraryOnly）

扫描保持只读。点击 `Start Organize` 后，先执行选中的整理，再收录未选中的 Skill、Plugin、MCP；Instruction 不参与。`import: false` 禁止入库；可扫描可导入的只读 MCP、Plugin 无论类别是否选中都走仅入库流程。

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


## Library 资源发现

Library 以资源实体为唯一来源，不读写 `library/registry.json`，残留旧文件也不参与判断。

| 类型 | 发现依据 |
| --- | --- |
| Skill | `resource-meta.json` 的 `resourceId` / `type`，以及可读取的 `SKILL.md` |
| MCP、Plugin | `resource-meta.json` 的 `resourceId` / `type` |
| Instruction | Markdown 文件头中的 `resourceId`，沿用类型、路径及读取校验 |
| Preset | `presets/*.json`，沿用预设校验 |

每次加载生成内存资源目录，选择器与预览复用；搜索、筛选和界面重渲染不扫描。写入前独立检查相关资源，批次内复用目录，不引入文件监听或持久化缓存。外部修改在下一次加载时可见。

无效资源沿用不可用资源反馈；重复 ID 全部排除，写入不得将其视为新资源。发现阶段不新增全量哈希、附件或连通性检查。入库沿用暂存发布；MCP / Plugin 最后发布元数据，避免新半成品被发现。

`library/.defaults-installed` 仅标记默认 Instruction 安装完成，删除默认模块后不会自动补装。MVP 不迁移旧 Registry：已有资源须有完整身份元数据；旧的中断执行记录须清理或重新生成，不做旧格式恢复兼容。实体路径保持稳定，分类采用标签，不提供手工移动后的链接修复。

### Skill 标签

在 Library 的 Skill 详情中，点击标签的 `×` 移除，点击 `+` 选择或新增标签，`Apply` 保存。可选标签来自本次加载的 Library 资源。

编辑结果保存在该 Skill 的 `resource-meta.json` 的 `tags` 字段中；显式空数组表示无标签。没有该字段时读取 `SKILL.md` 原始标签。标签修改不改动 Skill 正文及内容哈希；保存失败保留原标签，并使用现有错误弹窗反馈。

### 资源引用查询（Resource Usage）

`application/resource-usage.ts` 的 `loadResourceUsage(gateway, adapters)` 返回按 `resourceId` 汇总的 `byResourceId` 索引。仅 Skill、MCP 统计用户级与项目级 Lock 引用，含义是「已纳管位置数」。Skill 的 Copy／Symlink 方式和链接目标来自 Lock 快照，不核对实体是否存在或内容是否变化。自动入库但尚未 Apply 纳管的资源不计入。

Instruction 在两级 Lock 中都不保存资源引用及输出归属，因此不提供使用数量，不将缺失索引显示为「0」或「未使用」。Preset 等其他类型也不参与该索引。

Plugin 统计含义是「显式配置位置数」，不读取 Lock 引用，读取各 Adapter 的用户级原生配置，以及已登记项目的项目级原生配置。原生配置中存在的 Plugin 条目均计入，不区分启用、禁用或未明确的开关值；文件无法解析仍报告读取不完整。通过 Agent 和完整 Plugin 标识映射 Library，不把用户配置继承关系计作项目显式引用，不代表实际加载或安装验证通过。

项目入口来自 `~/.ageneat/projects/<id>/project.json`，不要求项目 Lock 存在，不搜索未登记项目、不读取 Session、不扫描安装实体、不创建或改写 Lock。Rust 按边界受限读取配置字节，Adapter 解释字段；配置缺失正常为空，读取失败、格式错误和未知状态返回具体 `issues` 并设置 `incomplete`，保留其他可用结果。Skill/MCP 的 Lock 读取异常或 Skill 写入方式无法映射时标记不完整。同一资源按作用域、Agent、根路径去重。

进入 Library 时统一读取一次并保存在页面数据中，切换资源或分类不重复读取；创建 Skill 副本、删除 Instruction 成功后的 Library 重载也重新统计。离开页面释放数据；配置修改位于其他页面，返回 Library 会重新读取，避免跨操作复用过期缓存。不保存磁盘索引；Skill 和 MCP 详情按 Agent 与 Project 展示使用位置，Skill 标注 Symlink 方式。

### Preset 的 Plugin 引用

Preset 仅保存 Plugin 资源 ID，不保存或约束版本；应用、修改判断及保存不比较 Plugin 版本，也不显示版本变化确认。Library 的版本元数据保持原样。资源存在性、Agent 匹配、重复引用与 Instruction 顺序验证、Preset 自身保存哈希校验均保留。共享引用结构中的版本字段仍供项目 Lock 等现有流程使用，本轮不调整项目配置归属规则，不增加旧数据迁移。

### Instruction 详情编辑

Library 的 Instruction 详情显示路径（可定位）、名称、正文预计 Token、标签及 CodeMirror 正文编辑器。编辑器按需加载；Token 沿用 UTF-8 字节数 ÷ 4 向上取整，仅作估算。

正文点击 Save 保存，标签独立保存，互不覆盖草稿。编辑器不暴露管理头部，写入保留资源身份及其他元数据；切换资源或离开 Library 时提示未保存的正文。修改仅更新 Library 文件，不自动重新写入已有 Agent 配置。

Rust 限定 Instruction Library 路径、拒绝符号链接、校验资源身份及文件大小，并比较读取时的完整文件哈希后原子替换。外部修改导致保存失败时保留编辑草稿，不强行覆盖。

### MCP 详情展示

MCP 沿用 Instruction 的路径、名称和标签布局，仅以 JSON 高亮只读展示 `resource-meta.json` 的 `spec.connection`。配置区域随内容自适应高度，不显示 Token 或 Save；可独立编辑标签。Rust 拒绝配置正文写入，仅允许标签更新，保留连接配置及其他元数据，并执行路径、符号链接、大小与完整文件哈希校验。

### Plugin 详情

Plugin 显示实际 Agent 安装路径、名称、描述、标签及文件树，不显示 Skill 指标。打开详情时读取 Library 插件标识，复用对应 Adapter 的插件扫描与解释流程，按标识解析当前安装目录；不采用入库时的旧来源路径。未安装、路径不唯一或目录不可读时显示目录不可用，可重试，不回退到 Library 文件树。

名称、描述和标签来自 Library，标签保存不修改 Agent。Rust 按 Adapter 声明的插件目录边界校验真实路径，并限制遍历深度与数量；树内软链接仅列出，不递归。路径按钮定位实际安装目录。


Library Instruction 详情右上角支持删除模板：按钮和确认弹窗沿用 Project Overview 的删除样式。未保存编辑先确认放弃；删除前读取模板和引用它的 Preset 基准，并在弹窗逐行列出 Preset 名称。确认后由 Rust 校验 Library 路径、资源身份、符号链接、模板和 Preset 内容哈希及引用集合；文件发生变化则停止操作。删除同时清理 Preset 引用并重新编号剩余 Instruction 顺序，保留 Preset 本身（包括空 Preset），不修改已写入的用户级或项目级提示词。多文件处理使用持久日志，中断后在下次读取 Library 或操作 Preset 时核验并继续完成；遇到外部修改会停止恢复，避免覆盖。

## Settings 页面

Settings 使用固定左栏锚点导航，右侧单页依次展示通用和配置导入设置。修改后即时保存到 `~/.ageneat/setting.json`，语言沿用顶层 `locale`，其他选项保存到 `preferences` 字段，保留其他配置；保存失败时保留原值并提示重试。

- Agent 卡片的本机启动检测使用 `cliOnly: true`，仅执行 Adapter 声明的 CLI 版本探测，跳过 Desktop 查找和包内 CLI 搜索；不保存安装状态。初始化的完整 Finding 流程保持不变。
- `cliVersionFrequency`：`daily`（默认）、`weekly`、`never`。进入日常模式、应用恢复前台或打开 Agent 详情时按周期检查，关闭应用期间不运行后台任务。检查结果和时间缓存在当前应用 WebView 本地存储，界面不展示检查时间；失败也计入周期，可用 Latest CLI Version 左侧刷新按钮随时重试。
- `terminalId`：第一版仅支持 `system`，页面展示系统终端，不提供尚未实现的启动器选项。
- `skillWriteMode`：`copy`（默认）或 `symlink`。用于用户级、项目级配置中新选择的 Skill；已存在的写入模式和单项选择优先，不重写现有文件。

语言支持 `en-US` 与 `zh-CN`，保存成功后即时切换，启动时恢复。第一版中文覆盖 Settings 与主导航，其余未翻译文案回退英文。语言选项复用通用 Select 组件。

### Library 置顶

置顶状态保存在 `~/.ageneat/setting.json` 的 `uiState.library.pinnedResourceIds`，只记录资源 ID，不修改资源、标签或 Lock。列表先按资源类别、搜索和标签筛选，再把匹配的置顶资源移到前面，两组内保留原排序。未置顶书签仅在悬停或键盘聚焦时显示；已置顶书签常显绿色。点击书签不会切换详情或丢弃编辑，保存失败保留原状态并提示错误。Library 删除 Instruction 成功后同步清理其置顶状态；暂时读取不到的资源不会自动清除置顶，以免扫描异常丢失偏好。

Choose Resource（项目级和用户级）共用上述置顶设置及排序规则。书签位于添加/勾选图标左侧，独立点击只更新置顶，不改变资源选择或 Preset 修改状态；保存立即生效，取消配置不会撤销置顶。

### Plugin 配置冲突边界

用户级 Edit 使用原生配置的 Plugin 列表，仅提供开关；改动暂存在页面中，Apply 后批量写入，取消不写入。项目级 Edit 负责原生配置条目的新增和移除：新增默认启用，已有条目保留当前启用状态，移除已管理条目时删除对应配置。两者均按完整插件标识匹配，不弹出 Plugin 内容冲突选择；MCP 冲突处理保持不变。

项目 Overview 从当前 scope 的原生配置读取 Plugin，使用通用 Switch 控制启用/禁用。开关只修改对应布尔字段，不修改 Lock 或其他配置；无效状态禁用开关。应用层与原生层均校验文件基准，原生层独立验证只有启用字段发生变化。单文件原子替换前，在用户目录 `.ageneat/tmp/plugin-switch/` 暂存并验证原文；写入成功并验证后删除中转文件。

项目级 Lock 仅跟踪配置归属，不存储开关状态；Codex 共享文件通过 `pluginKeys` 记录完整标识，与 MCP 分开。MVP 不迁移旧 Lock，旧 Codex 项目需重新保存配置后再测试移除。

### Plugin 可用性验证（独立动作）

`application/plugin-validation.ts` 的 `validatePluginAvailability` 按 Adapter 分派，返回 `PluginValidationResult`。当前仅支持用户级，验证本身不扫描、不写入、不含哈希，也未接入 Library、Preset 或 Overview 的业务阻断。

调用方批量提供受限读取取得的 `NativeScanResult`、实际配置根目录，以及本次确实检查过的绝对路径 `inspectedPaths`；目录路径代表该目录递归检查范围。路径必须与快照 `sourcePath` 使用相同表示。可传 `identifiers` 指定目标，否则验证安装登记或配置发现的条目。未检查的文件不能作为不存在处理，跳过路径、断链、读取失败均返回明确原因。调用方不得将缓存快照当成最新验证结果。

结果中 `installationCheck.passed` 表示安装验证通过，`configuration.status` 为 `enabled`、`disabled`、`unconfigured` 或 `readFailed`。`passed` 仅在安装通过且配置明确启用或禁用时成立；配置格式或字段值不合法使用 `readFailed` 配合具体原因。`issues` 返回批次问题，`incomplete` 表示核对存在未完成或无法确认的部分，不代表所有单项都失败。正常完成的检查也可能发现缺失文件等不通过项。

- Claude：读取 `plugins/installed_plugins.json` 的用户级登记，核对完整标识、唯一安装记录、缓存边界内的登记路径、实体文件存在及可选 manifest 身份；支持有安装登记和实体文件的无 manifest 插件。配置取 `settings.json` 的 `enabledPlugins`，仅合法布尔值通过。多条登记不猜测哪个是当前安装。
- Codex：解析 `config.toml` 的 `plugins` 及布尔 `enabled`，按实际配置根下 `plugins/cache/<marketplace>/<name>/` 核对本地包。通过受限读取返回的真实路径合并 `latest` 等别名，多个不同实体版本报告歧义；解析根 `plugin.json` 及兼容 `.codex-plugin/plugin.json`，仅核对 Manifest 可读性、格式与名称。Manifest 缺失、越界或不可读不通过，不自动补写或安装。安装检查通过表示配置对应的本地实体存在且身份匹配，不代表安装管理器登记或运行能力已确认。

两个 Adapter 不将 `"true"`、`"false"`、`"enabled"` 等字符串猜测为布尔状态。将来若原生协议明确支持其他表达，应由对应 Adapter 扩展并补测试。验证仅确认安装与配置，不检查插件运行结果、MCP 连通性或认证。

两个 Adapter 的 Plugin 安装验证均不检查 Skill、MCP、Hook、App 等组件的完整性；声明目录为空、组件正文缺失或不可读不作为安装检查的阻断条件。

两个 Adapter 均不将版本字符串用于可用性判定，安装登记与 Manifest 的版本差异不阻断验证；版本仅作元数据。多个不同实体无法唯一定位时仍报告歧义。


### 用户级 Plugin 概览

- Plugin 列表只读取 Adapter 对应的原生用户配置，不从 Library 或 Lock 回填条目；空列表保留栏目。
- 应用层采集配置和安装快照，直接消费 `PluginValidationResult`，不复制验证规则。已配置但验证未通过的条目保留原因提示，禁止切换；无法解析的启用状态显示未知。
- 进入页面、切换 Agent、窗口重新获得焦点时重新读取，不额外显示刷新按钮。完整刷新和开关期间保留列表；读取失败保留展示但暂停操作，过期请求不能覆盖新结果。不进行定时扫描。
- 开关仅修改已存在条目的启用字段。点击时沿用最近的完整可用性验证，仅检查配置是否变化；保存后仅读取配置确认写入并原位更新状态及所有条目的文件基准，不重复扫描安装实体。操作期间拦截并发切换、保留开关外观，目标开关显示系统 progress 光标。安装实体的外部变动由下一次完整刷新发现。原生层独立限制路径、校验完整配置仅发生目标字段变更、保留备份并原子写入。开关不得补建条目、修改 MCP 或更新 Lock。
- 安装卸载或 Library 入库规则不变，不提供旧 Lock 兼容。


### Claude 用户级未配置插件提示

Overview 完整刷新时，Claude Adapter 同时验证原生配置与用户级安装登记中的标识。仅 `installationCheck.passed` 且 `configuration.status = unconfigured`、`configuration.reason = missingEntry` 的插件进入补齐候选。配置错误、启用值异常、安装未确认不自动修复。Codex、项目级、Edit、初始化扫描和整理逻辑不变。

弹窗说明加入配置后默认禁用，之后可随时切换。三个选择：

- `never mind again`：保存本机偏好 `~/.ageneat/setting.json` → `uiState.pluginConfigurationPrompts.claude.dismissed = true`，以后不再弹出该提示，不改原生插件配置。
- `Not now`：本次应用会话内不再提示同一批候选，跨页面与 Agent 切换保留；不写原生配置。
- `Add`：确认后重新读取并验证，仅给仍缺失且安装验证通过的条目补入 `false`。外部已配置的值原样保留。执行层校验用户路径、配置基准和仅新增禁用值的语义，备份后原子保存；文件原本不存在时可创建。随后重新验证并原位更新 Overview。

`PluginValidationResult` 仍是只读验证，不通过验证函数隐式写入。补齐属于用户明确确认后的独立写入动作。


### 用户级 Plugin 批量编辑

- Edit 隐藏左侧 Plugin 资源分类，右侧从原生配置读取条目并消费 `PluginValidationResult`。验证失败保留原因，禁用对应开关；不从 Lock 还原选择。
- 开关只更新页面草稿。Preset 按完整标识将命中的有效条目设为开启，未命中条目保留当前草稿状态；缺失或验证失败显示原因，不自动补建。保存 Preset 时将已开启且能匹配 Library 的插件作为引用保存。
- Apply 将变化的启用字段、配置路径与文件基准传入执行计划。Adapter 将开关变化与同文件的 MCP 更新合并；Rust 独立验证现有字段、基准和变更边界，通过原有备份及恢复流程统一执行。配置外部发生变更时拒绝覆盖。
- 初始化与用户级 Apply 均不登记 Plugin 资源引用或配置归属。用户级 Lock 只保留其他资源的跟踪；共享文件中的 MCP 仍独立记录。
- 项目级编辑规则不变，仅在 Plugin 行展示 Adapter 提供的目标提示，如 `Add to <project>/.claude/settings.json`、`Add to <project>/.codex/config.toml`。

### 新项目确认与首个会话

New Project 点击 Create 后先生成计划并展示确认弹窗，确认前不写配置。通过当前 Agent 的历史记录检查当前目录：明确没有会话时，显示默认勾选的自动启动选项；已有会话不显示，读取失败或检查不完整时提示重试，不视为无会话。

取消勾选仍保存配置，但不拉起会话；项目需后续手动创建会话后才会被历史列表发现。勾选时在配置成功保存后再次检查历史，仅仍无会话时发送 `sayhello` 启动首个会话。用户级编辑及从已有项目进入的配置编辑不自动启动会话。

### 只读资源边界

内置 Codex 只读资源：MCP `node_repl`；Plugin `computer-use@openai-bundled`、`unified-computer-use@openai-bundled`、`codex-app-tools@openai-bundled`、`browser@openai-bundled`。它们可扫描、可入库，Library 显示 Protected，禁止编辑；不进入 Choose Resource、用户级或项目级 Overview/Edit、Preset 分配及 Lock。初始化保留原生配置、实体与启用状态。

Library 读取时按原始 Agent、类型和完整标识计算权限，不信任调用方传入的权限标记。Rust 独立拦截受保护资源的开关和写入；共享配置文件仅允许其他条目变化，不能通过删除整个文件移除保护条目。现有 PluginValidationResult 规则不变。不迁移旧入库数据或旧 Lock，请重新初始化生成。

仅入库准备通过 `purpose: libraryOnly` 与原生整理区分：Codex 可从现有配置读取宿主或插件来源的 MCP（包括 `node_repl`），但不生成原生写入；普通整理仍只接收用户 MCP。入库继续校验最新来源快照与有效连接配置，不凭名称补建原生条目。

## 项目 Existing Plugin

项目编辑页读取当前项目原生 Plugin 配置，按完整标识判断 Lock 归属；未纳管条目显示 `Existing`，已纳管条目正常显示但不标状态。无 Lock 与已有 Lock 的项目采用同一规则；不加载用户级继承条目，也不要求通过安装可用性验证。只读策略仍生效，配置或 Lock 读取失败不得当作空列表继续写入。

- Existing 默认保留，并提供可撤销删除；Apply 后仅匹配 Library 的保留项纳入 Lock，删除项移除项目配置条目，不卸载插件实体。
- Library 中同完整标识资源与 Existing 合并展示；选择器恢复的是该原生条目，保留并 Apply 后纳管，不重写原生配置值。没有 Library 资源的条目也可以保留、移除，但 Apply 后不能从选择器找回。
- 原生 Plugin 不自动进入 Library 或生成虚构资源引用；按完整标识登记 Lock 的条目归属（Claude 使用 `ownedKeys`，Codex 使用 `pluginKeys`）。Library 无对应资源时不接管、不入库、不登记 Lock；匹配 Library 的保留项同时登记真实资源引用与条目归属。
- 本次操作通过 `ProjectInput.pluginRemoval` 传递文件路径、读取时哈希、移除标识及 `retainedIdentifiers` 保留标识；保留项必须维持原生值，启用、禁用和其他属性均不改变；Adapter 生成原生写入，Rust 独立校验范围、只读策略、文件基准及未涉及字段，沿用项目备份与恢复流程。
- Codex 的 MCP 与 Plugin 同处 `config.toml`，合并成一次文件写入，保留未涉及的 MCP、Plugin 及其他配置。

## 项目已有 Skill 与 MCP

- 项目编辑页读取原生 Skill、MCP，无 Lock 或已有 Lock 的项目使用同一发现流程。未纳管条目默认保留；移除支持撤销，Apply 后才执行。
- 状态与 Lock 归属分离：`Existing` 表示与 Library 内容相同，`Modified` 表示内容不同，`Not in Library` 显式表示未收录，`New` 表示尚未写入项目。Plugin 已有原生配置条目统一显示 `Existing`，新增待写入显示 `New`，不参与 `Modified` 或 `Not in Library` 状态；Instruction 保留原文与新增片段规则。
- Skill 比较实际包内容（不含 Ageneat 元信息），软链接同时固定链接本身与目标内容基准。MCP 比较解析后的配置，忽略字段顺序和排版。读取失败中止预检，不归类为 Modified。
- 预览不入库。Apply 时，保留且未收录的 Skill/MCP 先追加到 Library，再按正常项目写入流程登记 Lock；同名已有 Library 内容不覆盖。
- 外部 Skill 软链接成功入库或匹配 Library 后重定向至 Library，外部源目录不删除。普通 Skill 使用当前写入方式设置。
- Modified 默认保留项目版本且不自动覆盖 Library；选择 Use Library version 明确使用 Library 内容。该操作可在 Apply 前改回使用项目版本。
- 入库采用临时目录校验后发布；项目写入继续使用现有备份与恢复流程。若入库成功但随后项目写入失败，已发布的 Library 副本保留，原项目按执行日志恢复或重试，不删除外部源。
- Protected 不进入项目编辑操作，执行层再次校验。用户级配置及安装卸载流程不变。不增加旧数据兼容。

- Plugin 配置匹配统一使用原生完整标识（包含市场），不使用显示名称或 Library 资源 ID 推导。用户级、项目级及 Preset 加载均从 Library 元数据读取并补齐该标识；读取失败或 Agent 不一致时返回错误，不视为未匹配。

- 编辑页的 `Existing` 仅标识项目中原本存在、尚未纳入 Lock 的资源。已纳入 Lock 且正常的资源不显示状态标签；偏离 Lock 基线时仍显示 `Modified`。

### 项目 Overview 自动收录

- Settings → Project 的自动收录开关默认开启，仅影响 Overview 中未收录 Skill/MCP 的发现与入库；Edit 的完整校对和原有 Modified 判断保持不变。
- 开启后，按 Agent 与项目路径记录本轮发现。首次打开项目执行一次，同轮切换不重复；刷新项目列表后，当前项目重新发现，其他项目下次打开时发现；重启应用后重新开始。
- 发现仅列出 Skill 和解析 MCP 配置，按资源 ID 查询 Library，不比较已有资源内容。成功发现的已有资源不显示新增状态；未收录资源显示 `Not in Library` → `Importing…` → `Added to Library`，成功标签保留到下次打开或刷新。
- Skill 软链接只复制目标内容入库，不改原链接或源目录。自动入库不创建或修改 Lock，不修改项目原生配置或启用状态。复制时仍执行路径、内部链接及内容一致性安全校验，不与 Library 版本校对。
- 普通缺失目录、配置文件、空 MCP 集合按零资源处理，不报错。目录被文件占用、读取失败、配置格式错误分别报错；单项异常不阻断其他条目。无 SKILL.md 的目录不识别为 Skill。
- 失败显示 `Import failed`，Hover 展示原因，不提供 Retry，也不立即重试；下一轮发现重新检查。禁止覆盖已占用目标；正在导入的同一资源跨项目去重。关闭开关后不启动新任务，已开始的单次写入安全完成。
- Protected 资源不进入此 Overview 自动收录流程；既有扫描与整理的保护策略不变。
- 执行层通过独立的轻量读取和单资源入库命令提供能力，Adapter 解析原生条目，application 管理发现轮次、去重和状态，React 仅订阅并展示结果。

### 项目 Skill 路径

- 每个 Agent 必须声明 `projectSkillRoot`（原生路径）及 `projectCompatibleSkillRoots`（兼容路径列表）；无兼容路径时显式填 `[]`。
- Claude 原生路径为 `.claude/skills`，兼容列表为空；Codex 原生路径为 `.codex/skills`，兼容列表为 `[".agents/skills"]`。
- Overview 自动发现和 Edit 校对均检查该 Agent 声明的路径；同名 Skill 优先采用原生路径，不重复入库。
- 新增配置只写入对应 Agent 的原生路径。发现及自动入库不会迁移或修改兼容路径中的源文件。

- 新建配置中 Skill 默认写入方式为 Symlink；已保存的偏好和已有资源写入方式不因默认值改变而重置。

### 资源悬浮预览

- Choose Resource 与 Edit 预览区仅显示基础信息；Overview 增加已有状态、配置路径及 Skill 写入方式、链接目标。Plugin 不显示启用状态。
- 名称悬停或聚焦 400ms 后展开；离开 200ms 后关闭，进入卡片可停留、选择文字及滚动。外部点击、Escape、外部滚动或切换页面关闭，同时仅展示一张卡片。
- 首次展开时按需读取正文，同一资源及版本复用结果；不触发扫描、内容校对、入库或写入。Modified 仅展示现有校对结果。
- 原生资源读取实际配置，Library 资源读取已收录内容。MCP 由 Adapter 提取对应条目，原样显示，不脱敏、不做内容安全判断；文件读取仍遵守路径边界。
- Rust 独立校验读取范围并限制文件大小，application 提取展示内容，React 负责悬浮交互。正文最多展示 8,000 个字符，读取失败在卡片内展示原因。

### Library Skill 副本

- Skill 详情的 `Create new copy` 打开命名弹窗，默认使用原名加 `-02`，目录已收录重名时递增序号；名称使用小写 kebab-case，最多 128 个字符。
- 复制完整内容，仅替换 `SKILL.md` 顶部元数据中的 `name`；新目录、资源 ID 和入库元数据同步生成，重新计算校验值及大小。正文、脚本、附件和原资源不变，不生成 Lock 或项目分配。
- 复制在 application 发起，Rust 在写入锁内独立校验资源类型、保护策略、路径和目标冲突。临时目录完成后再发布，失败清理临时内容并在弹窗显示原因。
- 包内软链接实体化为独立内容，越界链接及循环链接拒绝复制；单次最多 64 MB、10,000 个条目、64 层目录。发布前复核源内容，变化则中止，不覆盖已有目标。

### Skill 原生描述与展示统计

- Library 加载时从 `SKILL.md` 读取描述，并根据原生名称与描述计算 Preload、根据正文计算 SKILL.md 字节统计；缺失描述不回退到 `resource-meta.json` 的旧值。
- 重新打开 Skill 详情时，复用文件树请求返回最新资源信息并更新当前 Library 页面缓存，不增加全库刷新或文件监听。
- 资源 ID、显示名称、目录名、Lock 引用和 Tags 维持原有规则；Skill 总大小与附加文件数量保留缓存统计，不因描述读取遍历整个资源包。
- 创建 Skill 副本时以副本正文生成描述及统计。元数据中的描述仅作为入库快照，读取展示不会回写文件。
- 当前解析支持单行描述；多行 YAML 标记不直接作为描述显示，本轮不扩展完整 YAML 解析。


### 操作临时文件

- 只有初始化整理备份长期保留在 `~/.ageneat/backups/`。
- 设置修改、提示词编辑、Plugin 开关、自动纳管和 Shared 删除的中转副本统一位于 `~/.ageneat/tmp/`，完成后清理，不提供误删找回。
- Project、Agent、Shared、API 配置、链接调整、Preset 保存和 Library 删除的恢复记录也位于 `~/.ageneat/tmp/`；仍未完成的操作保留恢复所需记录，完成后删除。Preset 不再另存一份历史备份。
- 原子写入及目录替换的暂存文件保留在目标附近，确保跨磁盘项目也能安全替换；操作完成后清理。
- 开发阶段不迁移旧操作记录。升级前应结束旧版本中的操作；旧版已完成操作留下的备份不会被自动扫描删除。
