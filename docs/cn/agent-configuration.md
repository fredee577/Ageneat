# Agent 用户级配置

Agents 页点击 Edit，复用项目配置编辑器与资源选择器。当前只处理 Instruction、Skill、Plugin、MCP；不涉及 API Key、继承展示或自动同步。

## 入口与分工

- `src/application/agent-configuration.ts`：绑定当前 Agent，加载用户级资源、恢复 Lock 引用、套用 Preset，调用用户级 Native 契约。
- `src/application/project-write.ts`：共用预检、执行、冲突决策与中断恢复接口；项目清除功能仍只属于项目入口。
- `src/adapters/<agent>/project-plan.ts`：接收 `scope`，生成原生文件变更。用户级和项目级复用资源处理逻辑，路径差异由 Adapter 决定。
- `src/adapters/agent-boundaries.json`：`userFiles` 为用户级文件白名单，`skillRoot` 为用户级 Skill 根目录。Rust 独立验证这些 Home 相对路径；不接受任意用户目录。
- `src-tauri/src/commands/agent_configuration.rs`：独立的用户级读取、预检、应用、恢复命令。
- `src-tauri/src/runtime/project.rs`：两种入口共用快照、哈希、符号链接、暂存、写入校验和向前恢复机制，按 `WriteScope` 隔离目标、Lock 和日志。

## 原生目标

| 资源 | Claude | Codex |
| --- | --- | --- |
| Instruction | `~/.claude/CLAUDE.md` | 已有 `~/.codex/AGENTS.override.md` 时优先写入，否则写入 `~/.codex/AGENTS.md` |
| Skill | `~/.claude/skills/<name>/` | `~/.codex/skills/<name>/` |
| Plugin | `~/.claude/settings.json` 的 `enabledPlugins` | `~/.codex/config.toml` 的 `plugins` |
| MCP | `~/.claude.json` 的 `mcpServers` | `~/.codex/config.toml` 的 `mcp_servers` |

Skill 复制 Library 内容；Plugin 只配置启用，不负责下载安装。Codex 选择已有 override 时不改同级 AGENTS.md；没有额外的 override 出现或消失检测，仅保留通用快照失效检查。

Library Instruction 不再保存或读取 `scope` 分类，用户级和项目级均可选择同一资源。实际写入位置仍由目标 `WriteScope` 决定，配置冲突采用下述共用规则。

初始化默认指令、迁移指令和手动新建指令统一保存到 `~/.ageneat/library/instructions/`，通过 Tags 与 Note（存储字段 `note`）整理。内置模板统一为 `ageneat-default.md`（`instruction/ageneat-default`），不区分用户级和项目级。Note 与示例正文统一使用中英双语，英文在前；不随界面语言变化。保留 `.defaults-installed` 标记，避免覆盖编辑或重新生成已删除的模板。旧的两份模板不自动迁移或删除。已有子目录继续递归读取，不批量移动文件或删除旧文件头字段；旧 `scope` 不参与筛选与校验。

`agent-config.json` 的 `resourcePicker.<类别>.load` 仅控制用户级、项目级选择器候选，未配置默认 `true`。完整 Catalog 仍供概览、已有 Lock、Preset 套用和配置写入使用；不以此规则限制写入权限。Adapter 能力与实际目标路径的安全校验保持不变。

## Lock 与恢复

```text
~/.ageneat/agents/<agentId>/agent-lock.json
~/.ageneat/agents/<agentId>/operation.json   # 仅在写入尚未完成时存在
```

`agent-lock.json` 保存 `schemaVersion`、`agentId`、`updatedAt`、`resources`、`outputs`，资源引用及输出结构与 project-lock 相同；Instruction 不记录模块引用或输出归属。输出 `path` 相对 Home；不包含 `projectId`、Git 忽略字段或继承结果。共用执行器内部的项目形状 DTO 不改变持久化格式。

打开 Agent 概览时，缺失 Lock 自动创建空 Lock，不扫描或登记原生资源；已有有效 Lock 保留，损坏或读取失败沿用错误 Modal，不覆盖。Instruction 独立扫描真实文件，无文件时隐藏栏目；其他类别仍按 Lock 展示。

文件执行并校验后最后提交 Lock；失败资源不能登记为成功。中断复用现有恢复交互，向前完成写入。错误使用现有 Modal，不增加页面错误区域。

用户级编辑不显示项目路径选择、Git 忽略及 API 分类，不启动项目初始会话。项目级入口和 Lock 路径保持不变；冲突规则与用户级共用。


## 同名内容冲突与 Modified

- Skill、MCP 和 Plugin 的未托管同名配置冲突仍为 Keep existing、Replace，没有默认选择。Instruction 使用下述草稿组合，不再弹出写入冲突选择。
- Instruction 再次打开时只读取整个当前文件为原本内容，不恢复历史模板，也不根据旧模块 ID 自动去重。
- Skill、MCP 选择 Keep existing：保留本地内容，将 Library 引用及本次预期内容基准登记到 Lock，并显示 Modified。只有 Lock 需要更新时不改写实体。
- Skill 按目录整体哈希比较；MCP 按名称对应条目的完整字段比较，忽略对象键顺序，保留数组顺序。同文件其他 MCP 和无关字段不影响该 MCP 状态；实体或条目缺失不标记 Modified。
- 已有 Modified 的实体和引用默认保留。配置页点击减号后条目置灰划线，可点灰色加号恢复（hover 变绿）；确认时通过 `removedResources` 明确删除。Rust 验证原 Lock 归属、最新快照及删除范围，其他 MCP 条目继续受保护。
- 概览和编辑页加载时重新只读计算 Modified，页面内复用结果；没有轮询或文件监听。
- Library 后续更新不改变 Lock 基准；恢复入口、版本更新提示与应用更新本轮不提供。

### 输出基准字段

`resources` 保存资源引用；`outputs` 保存原生输出及必要的预期内容基准：

- `hash`：真实输出文件或 Skill 目录的校验哈希。正常写入时记录实际结果；整项自动保留时沿用原记录。
- `expectedHash`（可选）：Skill 首次选择 Keep existing 时记录 Library 本体的预期哈希，与实际目录哈希分开。共用配置文件继续写入其他 MCP 时，也用于保留原文件级保护基准，避免重置非 MCP 资源的 Modified 状态。
- `entries`（可选）：MCP 的条目基准数组，每项包含 `resourceId`、`keyPath`、`value`。`keyPath` 是 Adapter 提供的两级原生字段路径，例如 `["mcpServers", "demo"]` 或 `["mcp_servers", "demo"]`；`value` 是应用时的完整预期条目，而非动态 Library 引用。

Skill 执行项的 `keepExisting: true` 仅登记引用和基准，不复制、不删除；不能与 `replace: true` 并用。MCP 通过原生文件写入项携带 `entries`，内容未变化时执行器跳过实体写入。Rust 独立验证快照、路径、符号链接、预期来源，以及已修改条目与基准未被覆盖；继续使用现有错误反馈。

旧 Lock 不做迁移。使用新条目级判断前，应重新生成相关 `project-lock.json` / `agent-lock.json`；Library 无需清空。不要删除原生资源配置。

### 新增 Adapter 接入

1. `configurationResourcePaths(snapshot, scope, resourceId)` 提供原生目标；`configurationModifiedResources(snapshot, scope)` 通过共用比较函数返回 Modified 资源 ID。原生格式由 Adapter 解码，UI 和 application 不判断 Agent 名称。
2. 规划器复用 `src/adapters/configuration-conflicts.ts` 的逐项决策、指令追加、Skill 和保留逻辑；Adapter 负责 JSON／TOML 等原生解释与渲染。
3. `retainedPaths` 只声明保留已有输出，Rust 独立验证路径、Lock 归属及预检实体，不允许与写入项重叠。操作日志保存保留实体的预检哈希，原 Lock 仍保存最初写入基线。
4. 展示通过 `inspect_configuration` 只读检查受管理输出，仅包含 MCP 条目基准的文件返回内容供 Adapter 比较，其他文件仍只返回哈希。不会生成写入计划、清理暂存目录或读取 Library 本体。预检后目标再次变化仍使用原错误反馈。

### Skill 哈希口径

Skill 入库的 `spec.resourceTotalChecksum`、写入预检及 Lock 输出使用 `runtime/skill_checksum.rs` 的统一记录规则：相对路径排序、文件内容哈希、可执行标记及目录记录。完整复制后应相同；目标仍独立计算并校验，不能直接沿用 Library 元数据值。

仅 Library 根目录的 `resource-meta.json` 排除；嵌套同名文件参与计算，目标新增同名文件也会触发 Modified。原有路径与软链接校验不变。旧 Library 元数据不会自动迁移；需重新入库生成新哈希，不增加旧格式兼容。

## 初始化登记保留配置

- 仅初始化入口在 `organize → libraryOnly` 完成后调用 `src/application/create-initial-agent-locks.ts`，再进入原有完成流程。日常扫描维护不调用此步骤；Native 接口在初始化已完成后拒绝创建。
- 从已按`scan && import && access === managed` 策略过滤的扫描资源中核对保留实体。普通 Skill 的复制入库、userSkip、libraryOnly，以及 Library 中已存在的同内容资源均可登记；共享目录 Skill、软链接、非用户级 Plugin、派生 MCP 不登记。
- MCP 复用入库冲突比对，Plugin 必须启用且 `upToDate`；Instruction 不再参与初始化 Lock 登记。Adapter 的用户级计划必须无需改写任何原生内容；同名不同内容静默排除，之后在配置编辑时处理。
- `prepare_initial_agent_lock` 读取快照且不清理暂存文件；`create_initial_agent_lock` 重新验证快照、路径、软链接和 Skill 哈希，只原子创建 Lock，不执行配置写入、不生成备份。共享配置文件的 `ownedKeys` 仅合并实际登记的条目；`outputs.hash` 记录登记时实体的实际基线。
- 已有 Lock 保留；没有可登记资源的已发现 Agent 创建空清单。单个 Agent 失败仍继续其他 Agent，技术错误复用整理流程的最终错误反馈。libraryOnly 单项失败仍静默，失败资源不会因此登记成功。

## Home 目录的项目入口

用户主目录及指向它的真实路径别名仅使用 Agent 用户级配置。项目历史仍保留会话，概览显示 `Inherit <agentName> User Scope Settings`，隐藏项目配置入口。New Project 选择目录后先只读校验，选中 Home 时保留原有效目录并提示 `Invalid project folder`；普通 Home 子目录仍可作为项目。原生写入阶段复用相同校验并返回 `homeFolder` 原因，前端隐藏入口不能替代写入校验。

## 资源执行权限边界

资源快照、写入计划、agent-lock / project-lock 和中断执行日志不记录执行权限；Modified、清理及一致性检查不比较执行权限。Skill 校验和仅纳入路径、内容及目录结构，不再纳入执行权限位。配置文本按普通文件默认权限写入；Skill 底层复制与备份恢复继续保留原文件权限，不新增权限管理状态。Agent CLI 的程序路径和启动校验不属于资源权限字段，保持原有行为。

该变更不提供旧数据迁移。开发验证前需清理并重新生成受影响的 Skill Library 校验数据、Lock 和未完成操作记录；不要使用旧操作记录续写。清理应通过已有重置/恢复流程确认处理，不自动删除用户原生资源。

## MCP 与 Plugin 内容跟踪边界

Plugin 不参与 Modified 判定。MCP 与 Plugin 的共享配置文件记录均不保存 `hash` / `expectedHash`；MCP 仅保留配置条目基线用于 Modified 判断，其他字段或文件格式变化不影响条目状态。Adapter 在写入计划中声明 `trackHash: false`，Rust 根据随应用发布的 `pluginConfigPath` / `pluginConfigKey` 及 `mcpConfigPaths` / `mcpConfigKey` 校验，不允许 Instruction 或 Skill 借此关闭内容跟踪。初始化登记与后续配置应用采用相同规则。

快照和中断日志仍使用临时文件哈希防止覆盖并发修改。无哈希的 MCP / Plugin 记录不代表拥有整个共享配置文件，清理项目 Lock 时保留该文件；不因 Plugin 登记而删除其中其他配置。已有旧 Lock 不自动迁移，需在开发重置后重新生成。


## Skill 写入方式

用户级与项目级共用逐项 Symlink 选择，默认 Copy；仅保存时执行，Preset 本轮不保存写入方式。

- Copy：独立复制，沿用内容哈希及 Modified 保护。
- Symlink：创建指向 Library Skill 的目录链接，Library 更新自动体现；通过链接修改也会改变本体。仅比较链接目标，Library 内容更新不标记 Modified。
- Edit 从 Lock 回显方式；Keep existing 保留当前实体及方式，已有 Modified 继续保护。切换复用 Skill 暂存与中断恢复；删除链接只删除链接节点。
- Lock 的 Skill 输出增加 `mode: "copy" | "symlink"`。Copy 保留 `hash`；Symlink 保存 Home 相对 `target`，不保存内容哈希。输出 `path` 仍按原 Scope 解释。
- 请求的 `skillModes` 按资源 ID 指定方式。新链接目标由 Rust 从 Library 定位，拒绝越界与符号链接路径；父目录继续拒绝链接。链接失效沿用现有错误反馈，不自动修复。
- 仅扩展 Skill 配置，不新增共享技能页面、导入入口或旧数据迁移。


## Overview 的 Instruction 展示

用户级与项目级 Overview 从 Adapter 声明的原生文件读取 Instruction，不再通过 Lock 的 Instruction 引用或 Library 模板推断内容。配置页也读取真实主文件，使用一次性写入草稿。

- 用户级读取 `instructionFiles`、`instructionRoots`；项目级读取 `projectInstructionFiles`、`projectInstructionRoots`，均定义于 `src/adapters/agent-boundaries.json`。
- 仅扫描入口文件及规则目录下的 Markdown 文件，不遍历整个项目，不展开文件中的外部引用。Rust 保留路径、符号链接、读取体积与遍历数量限制。
- 文件不存在则不展示；无可展示文件时隐藏 Instruction 栏目。空白内容显示 `empty`，其余按 UTF-8 字节数除以 4 向上取整估计 Token。
- 文件名旁展示禁用的编辑图标，暂不跳转；悬停文件名可查看完整路径。读取失败进入现有错误状态，不伪装为文件不存在。
- Library Preset 仍展示模板引用，不采用原生文件扫描。

## 项目路径失效提示与过滤

项目列表读取历史记录后，使用现有原生目录校验接口识别路径状态。目录不存在显示可能已删除、移动或改名；根目录（例如 `/`）、非目录或不允许作为项目的路径显示无效项目路径。权限及其他读取失败继续显示，不归入缺失项目。

`Hide missing projects` 默认启用，隐藏缺失和无效路径项目；关闭后显示具体原因。该开关沿用项目过滤设置持久化，刷新时重新检查路径，目录恢复后可再次显示。不会删除或修改 Agent 的历史会话。


## Instruction 一次性配置

用户级与项目级共用主文件树：父项为 Adapter 解析的目标文件，子项为整份原本内容及本次多选的 Library 模板。规则目录不参与主文件组合。

- 原本内容默认保留；新增模板按选择顺序拼接正文。保留原本内容即追加，移除原本内容即替换。
- 删除父项表示确认后删除文件；仅删除全部子项且保留父项表示确认后写入空文件。
- 父项删除时子项不可操作，恢复父项保留此前子项选择。删除/恢复只修改本次草稿，取消不落盘。
- `instruction.expectedHash` 固定打开配置时的文件基准；确认前重新读取、执行前再次比较快照。外部修改阻止覆盖，需要重新进入配置读取。
- Instruction 不进入 Lock 的 `resources` 或 `outputs`，不再随配置清理而删除，也不自动加入托管文件的 Git 忽略清单。执行日志仍记录本次文件写入，保留路径、符号链接、哈希和中断恢复校验。
- `ReversibleRemove` 为通用展示组件，样式在 `components.css`，Gallery 提供实际交互；业务状态与文件执行由调用方及应用流程负责。

### Codex 压缩历史

项目发现同时读取默认 `.codex/sessions/YYYY/MM/DD/` 下的 `.jsonl` 和 `.jsonl.zst`，沿用主会话身份检查、归档排除及项目筛选。按会话 ID 去重，两种格式并存时优先未压缩文件。Rust 使用内置 Zstandard 解码器，不依赖终端命令，不生成解压文件。

扫描压缩文件仅解码开头 64 KiB，截断到完整记录；不为读取末尾解压全部内容，截断时使用文件保留的修改时间排序。损坏或无法读取的文件标记扫描不完整，不阻断其他文件。详情读取限制解压后内容为 64 MiB，解码窗口上限 128 MiB，继续执行原生路径及内容哈希校验。


## Agent 快捷设置

Agents 中间详情栏在公共备份入口下展示 Adapter 提供的快捷设置；当前仅 Claude 声明这些能力，UI 与 application 不按 Agent 增加业务分支。

- 默认跳过权限确认：写入用户级 `.claude/settings.json` 的 `permissions.defaultMode` 和 `skipDangerousModePermissionPrompt`，开启后新终端会话直接进入跳过权限确认模式，关闭后恢复 `default` 模式及启用提示。
- 更新渠道：保存 `autoUpdatesChannel`，仅接受 `stable` 和 `latest`，缺失时显示 Claude 默认的 `latest`。Homebrew 安装通过包名选择渠道。

展示反映用户配置文件；外部终端环境、项目配置和组织策略可能覆盖它。页面聚焦时重新读取，修改立即保存，读取或保存失败保留原状态并显示错误。

Adapter 解释字段并生成有限变更；`agent-boundaries.json` 声明可写文件、字段路径和枚举值。Rust 在全局写锁内独立检查声明、当前哈希、待恢复操作及符号链接边界，只合并被允许的字段，复用现有配置原子写入和备份验证。最近一次写入前的原始字节保存在 `~/.ageneat/backups/agent-settings/`；不修改 Lock 和无关配置。

## Overview 原生 Instruction 编辑

用户级与项目级 Overview 的 Instruction 可在弹窗中直接编辑，复用 Library 的 `InstructionEditor`。顶部展示目标文件及可定位的完整路径；关闭、Escape 或点击遮罩时，未修改直接退出，存在修改则提示继续编辑、放弃或保存。保存失败保留草稿，保存成功更新当前资源统计。Library 切换资源与离开页面同样支持保存后继续。

`application/native-instruction` 负责调用有限读写接口，UI 不拼装 Agent 原生路径。Rust 根据现有 Instruction 边界重新核实目标，拒绝非 Instruction 文件及符号链接；在全局写锁内校验读取时的哈希、文本大小与待恢复操作。写入前复用已验证备份与原子替换，备份位于 `~/.ageneat/backups/instruction-edit/`。此操作只修改目标文件，不新增 Library 条目或 Lock 引用。

## Agent 路径与解析规则维护

- `src/adapters/agent-boundaries.json` 是 Agent 原生路径的声明来源。用户级/项目级默认 Instruction 和 MCP 目标单独声明；`instructionFiles` 等读取范围、`projectCompatibleSkillRoots` 兼容发现目录与写入白名单保持独立，不根据数组首项推断默认写入位置。
- TS 通过 `src/adapters/agent-rules.ts` 引用声明，扫描、已有资源识别、备份、配置写入和插件验证不再各自定义相同的 Agent 根路径。JSON/TOML 解释、启用语义及读取优先级仍属于各自 Adapter。
- Rust 继续从同一 JSON 加载受信任边界并独立验证路径、符号链接及写入范围；共享 Skill 的来源判断和定位也引用声明，不扩大 Agent 写入权限。
- `src/adapters/skill-metadata.ts` 共用扫描展示用的 Skill 描述提取。保持原有简单 frontmatter 解析口径，不增加完整 YAML 支持，不替代 Rust 的入库校验。两端通过 `src/adapters/fixtures/skill-metadata.json` 检查共同支持的展示样例。
- 调整规则时运行 `agent-rules.test.ts`、`skill-metadata.test.ts`、对应 Adapter 测试和 Rust 测试。一致性检查覆盖扫描范围、默认目标、兼容目录隔离与实际写入计划；既有测试继续约束 Codex override 优先级和原生文件格式。
- Agent 发现规则、界面策略、Provider 目录和 Ageneat 自身存储布局保持各自职责，不合并成通用规则引擎。本轮不改变扫描读取深度，也未增加 Quick Scan。

### 安装发现与新增 Adapter

安装检测候选统一维护在 `src/adapters/agent-discovery.json`。官方渠道、来源和新增 Adapter 必填数据见 [新增 Adapter 个性化数据清单](new-adapter-list.md)。Quick Scan 独立功能已取消；启动检测、资源刷新及写入校验按各自日常操作接入。日常模式启动后后台检测，卡片下方的刷新图标可手动重试；有效 Agent 必须同时满足安装有效与默认配置目录存在。卡片资源及项目列表共用有效范围，范围变化时清理展示缓存。检测失败保留上次结果，明确移除只退出读取范围，不删除用户文件。

### 项目自动管理

Settings 可独立开启项目自动管理，默认关闭。加载项目时，将内容与 Library 一致的未纳管 Skill、MCP 追加到 project-lock；缺少 lock 且存在匹配资源时创建。只写 Ageneat 元数据，不改原生配置或资源。匹配边界、备份和错误处理见 [项目自动管理](project-auto-manage.md)。

### 项目移除

Project Overview 的删除弹窗默认选择“仅删除 Ageneat 管理记录”：移除当前 Agent 的项目 Lock，保留已写入资源。选择另一选项则删除 Lock 纳管的 Skill 及 Plugin/MCP 配置条目，再删除管理记录；共享配置中的其他内容、其他 Agent 的 Lock 和 Library 原件保留。当前 Agent 的空元数据目录随之清理，最后一个 Lock 删除后移除项目登记及空 `.ageneat` 目录。

完整清理由 application 获取快照、Adapter 生成配置变更，Rust 独立校验 Lock/文件哈希和条目归属后执行。资源清理失败时保留 Lock，允许重试；未纳管的 Instruction 等资源不受影响。仅删除记录不解析资源配置，配置损坏也可解除管理。

### Claude 项目发现

同时读取 `~/.claude/projects` 会话历史和 `~/.claude.json` 的 `projects` 登记。后者通过 `projectHistoryIndex` 声明，复用受限索引读取；原生字段由 Claude Adapter 解释。

按项目路径合并。只有登记、没有历史的项目显示 0 个会话，不用 `lastSessionId` 推算会话数或活跃时间。目录存在性检查、缺失目录过滤及用户隐藏规则保持不变。登记文件缺失不影响历史发现；读取或解析失败时保留已发现项目并标记发现不完整。

### 资源描述与备注

- Instruction、Preset 只维护 `note`，不使用 `description`。
- MCP 的 `description` 保存来源描述；缺失时留空，本轮不增加获取机制。
- MCP 的 `note` 独立保存用户备注，编辑备注不覆盖描述、连接参数或工具描述。
- Instruction 的 `note` 写入 Markdown 文件头，Preset 的 `note` 写入预设 JSON。
- 开发阶段不转换旧 `description` 备注；旧数据需重新生成或手动重新填写 Note。
