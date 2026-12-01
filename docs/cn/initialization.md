# 初始化整理

[English](../en/initialization.md) | 简体中文

初始化用于整理用户级全局配置，并将资源收录到 Library。日常自动处理见 [自动处理](automation.md)。

## 执行顺序

安装发现 → 扫描与选择 → 预检 → 冲突处理 → 等待 Start Organize → 备份 → 整理 → 收尾。

点击 Start Organize 前不创建备份。备份失败时不执行整理。
仅有 `libraryOnly` 项时不备份，但仍等待用户启动。

## 检测结果

Finding 全部完成后自动将 `agentInstallations` 合并保存到 `~/.ageneat/setting.json`，保留其他设置和未参与本次发现的 Agent。点击 START SCAN 时再次保存用户修正。

- `configRoot` 未找到时为 `null`；界面仍展示 Adapter 的目标目录。
- `manualAdjust` 表示该 edition 安装状态是否经用户修正：自动发现为 `false`，实际更改选项后为 `true`。
- 手动修改会清除该 edition 的旧版本，保留 `executablePath` 和 `launch` 检测证据；不会更改另一 edition。
- 不支持的 edition 不保存。Finding 中的 `–` 是临时展示，不落盘。
- 默认目录存在时，沿用资源扫描，即使两种 edition 都未安装。
- 无默认目录但任一 edition 已安装时，仅展示 `config root missing`，不调用资源扫描、不参与整理；两者均没有则不扫描、不展示。
- 结果全部为缺目录提示行时，用户点击「完成初始化」后保存完成状态并进入日常页面；保存失败用 Modal 提示并留在当前页。
- 重新检测保留已保存的手动安装结论，更新自动检测证据和默认配置目录；手动标记未安装时不保留版本。

## 初始化发现边界

- Claude 仅支持 CLI；不查询、展示可编辑状态或保存 Desktop 安装记录。Codex 支持 CLI 和 Desktop。
- Config Root 仅使用当前用户的默认 `.claude` / `.codex`，不支持自定义目录。配置目录存在即可进入资源扫描，不依赖安装状态。
- CLI 优先使用用户 Shell/PATH，覆盖正常配置的 npm、nvm、fnm、Volta；备用检查仅限原生、Homebrew、默认 nvm、Windows npm/WinGet 入口。不遍历包管理器、不递归扫描磁盘、不检查 WSL/远程环境。
- Codex Desktop 查询 macOS Applications 与 Spotlight，Windows 常规目录与 Adapter 声明的 Appx 包登记；不启动桌面应用。
- 安装状态统一为 `Installed` / `Uninstalled` 两种，手动修正长期保留。初始化不弹出 CLI 启动诊断，实际启动能力由使用启动功能时检查。

## 各类资源的处理

| 类型 | 原位置 | Library |
| --- | --- | --- |
| Instruction | 按计划清空内容或移除链接 | 保存为可复用模块 |
| Skill | 移动、复制本体，或删除／重建链接 | 保存完整 Skill |
| Plugin | 用户级禁用 | 保存插件信息，不搬安装目录 |
| MCP | 用户级禁用 | 保存完整连接配置 |
| 只读项 | 不修改原生资源 | 仅在允许入库时收录 |

最终动作以预检和冲突处理后的计划为准，不能用类型直接推断删除范围。

## 选择与冲突

入口在 [organize-workflow.ts](../../src/application/organize-workflow.ts)：

- `prepareOrganize()`：候选预检 → 处理冲突 → 等待用户执行。点击前不创建备份；点击 `Start Organize` 后先完成备份，再按已确认计划整理，备份失败不执行整理。仅有 `libraryOnly` 时跳过备份，仍等待点击。
- `startOrganize()`：用户点击后备份 → 备份成功后整理选中资源 → `libraryOnly` 静默入库 → 满足完成条件后进入收尾。初始化收尾登记 agent-lock、创建初始 Preset，再进入后续初始化步骤。

| 术语 | 含义 |
| --- | --- |
| Mode 未选类别 | 不整理来源；符合条件的 Skill、MCP、Plugin 最后走 `libraryOnly`，Instruction 不入库。 |
| `userSkip`：保留来源 | 已选类别中的单项选择：Instruction 跳过整项；Skill 改为复制；MCP、Plugin 保留来源配置后仍可入库。冲突关联项、软链接不提供相应跳过选项。 |
| Protected：策略禁止 | `access:readOnly`，允许扫描与入库时走 `libraryOnly`；不修改原生来源、不进入 Lock。被选中的只读项在计划页展示只读保护状态。 |
| `libraryOnly`：仅入库 | 不修改来源、不创建备份；同名不同内容静默跳过，失败静默且不标记成功。执行时重新检查 Library。 |

备份不因 `userSkip` 缩减或清除。初始化入库冲突的 `replace / new / remove` 与Skill、MCP、Plugin 配置应用的 `Keep existing / Replace` 属于不同流程。

## 仅入库

扫描保持只读。点击 `Start Organize` 后，先执行选中的整理，再收录未选中的 Skill、Plugin、MCP；Instruction 不参与。`import: false` 禁止入库；可扫描可导入的只读 MCP、Plugin 无论类别是否选中都走仅入库流程。

- Skill 仅复制；其他类型仅新增登记。
- 按整理后的 Library 状态判重；已有资源（包括不同版本）不覆盖、不提示。
- 仅有静默入库项时不创建备份，仍等待用户点击启动。单项失败静默继续，不进入整理错误汇总。
- application 入口为 `src/application/library-only.ts`。
  Native 契约为 `src/contracts/library-only.ts`，Rust 执行为 `src-tauri/src/runtime/library_only.rs`。
  契约不携带 `backupId` 或来源写入指令。
  新资源暂存完成后才提交登记。

## 初始管理记录与 Preset

- 整理与仅入库完成后，核对可管理的保留资源。
- 匹配 Library 的普通 Skill 和可跟踪 MCP 可登记到用户级 Lock。
- Instruction、用户级 Plugin、软链接及共享 Skill 不在此处登记。
- 登记不得改写原生配置。内容不匹配时跳过，之后在 Edit 处理。
- 已有 Lock 保留。无可登记项时可创建空 Lock。
- 单个 Agent 失败继续处理其他 Agent，并汇总错误。
- 收尾生成 `Previous setup` Preset，可快速重新应用原有配置。

实现入口：[create-initial-agent-locks.ts](../../src/application/create-initial-agent-locks.ts)。
共享 Skill 初始化规则见 [配置编辑](configuration.md#shared-skills)。

## 完成统计

- Instruction 显示 `EST. TOKENS`：以初始化扫描为基线，在整理完成及 New Instruction 成功写入后，通过同一 Adapter 只读复查最终文件，计算“最终估算 − 初始估算”。
- 每个 Agent 按去重后的 Instruction 总 UTF-8 字节数除以 4 向上取整。
- 未整理、仅复制、受保护或跳过的文件只要仍在扫描范围内，就继续计入最终估算。
- New Instruction 只刷新原生层确认写入的 Agent。
- 跳过新指令会复查最终状态，保留整理产生的变化。

整体跳过整理仍保留 Agent 行；已知无变化显示 `0`，扫描被策略隐藏、读取失败或存在漏读时显示 `—`。这是 Adapter 可识别的静态 Instruction 估算，不代表模型真实分词或条件规则在某个会话中的实际加载量。

默认标题为 `Initialization complete`；仅全部统计行的 Instruction 变化已知且不增加，并至少存在一项 Instruction、Skill、Plugin 或 MCP 减少时显示 `Now, every new session will start lighter!`。标题沿用原有样式；其他资源的移除/禁用计数口径不变。

用户级写入路径、独立 Lock、共享执行流程及策略边界见 [Agent 用户级配置](configuration.md)。

## API Key 边界

API Key 不参与初始化扫描、整理、入库状态比对或未选中资源的静默入库。通过 Add API key 手工录入，应用范围见 [API 配置](api-providers-and-models.md)。

Adapter 仍可为 MCP、Plugin 读取共享配置，备份与恢复仍覆盖这些文件，但不会提取或单独收集其中的 API Key。改写其他资源时保留既有凭据字段，不清理 Agent 原生凭据、历史备份或已有 Registry 数据；初始化中断重置也保留手工凭据库。

## 备份与恢复

初始化备份长期保留在 `~/.ageneat/backups/`。
备份不会因单项跳过而缩减或清除。它与 Preset 的用途不同：备份用于文件恢复，Preset 用于重新配置。
操作临时文件与写入保护见 [存储与安全](storage-and-safety.md)。
