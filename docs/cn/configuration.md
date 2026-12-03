# 配置编辑与应用

[English](../en/configuration.md) | 简体中文

Project、Agent 和 Shared 共用资源选择、草稿、预检与执行流程。路径、Lock 和刷新范围独立。

## 作用域

| 范围 | 目标 | 差异 |
| --- | --- | --- |
| Project | 项目目录 | 支持项目资源、Git 忽略与首个会话 |
| Agent | Adapter 用户目录 | 用户级资源及 Agent 快捷设置 |
| Shared | `~/.agents/skills/` | 仅 Skill，删除时检查关联链接 |

Home 及其真实路径别名只使用用户级配置。项目历史仍保留，隐藏项目配置入口。
普通 Home 子目录可作为项目。原生执行端再次校验，不能绕过界面写入 Home。

## 编辑到应用

选择资源 → 修改草稿 → Apply 预检 → 处理冲突 → 确认计划 → 执行 → 刷新。

- 添加、移除、恢复、排序和改名只修改草稿。取消不写文件。
- 保留原生未纳管资源，不将未读取成功的配置当成空配置。
- 写入前重新核对来源、目标与 Library。过期计划拒绝执行。
- 文件执行成功后才更新 Lock。恢复规则见 [存储与安全](storage-and-safety.md)。
- Overview 先显示 Lock 顺序，再追加发现项。Edit 先显示未纳管项，再显示选择项。
- 已有待删除项留在原位置，恢复不跳位。新增项按选择顺序追加。
- 缺少 `SKILL.md` 的未纳管普通目录跳过。权限错误、断链与已纳管损坏不能按普通目录忽略。

实现入口：`configuration-resources.ts`、`project-write.ts`、`agent-configuration.ts`、`shared-skills.ts`。
原生规则由 Adapter 生成，Rust 独立验证。

## Instruction 文件与模块

默认使用主文件。Adapter 支持其他类型时，可增加文件；支持自定义命名时可改名。
新增模块加入当前选中文件。模块仅在 Instruction 组内排序或跨文件移动。
类型与路径契约见 [Instruction 类型](agent-adapters.md#instruction-文件类型)。

- 原文件作为一个 Existing 内容块，不拆分历史模块。
- 保留原内容后添加模块表示追加；移除原内容后添加模块表示替换。
- 删除文件项表示 Apply 时删除文件。保留文件但移除全部内容块表示写入空文件。
- 文件删除后，其内容块不可编辑；恢复文件保留此前草稿。
- 改名保留原正文引用，不新增空的“待删除”草稿文件。
- Instruction 不进入 Lock，也不随管理记录清理自动删除。

### 草稿契约

Project 与 Agent 共用 `instructionFiles` 数组，每个文件包含：

| 字段 | 含义 |
| --- | --- |
| `path` | 预计写入的相对路径 |
| `expectedHash` | 读取时的哈希；新文件为 `null` |
| `removed` | Apply 时删除该文件 |
| `blocks` | 按写入顺序排列的内容块 |

内容块有两种：`existing` 保存原文件的 `path`、`expectedHash`；`resource` 保存 Library 的 `resourceId`。原正文不自动拆分为历史模块。

改名用“移除旧路径 + 创建新路径”表达，原正文块仍引用旧路径。Rust 独立验证路径、哈希和拼接内容，复用现有执行与恢复流程。拖动和改名只更新草稿，Apply 才写入。

现有单文件 `instruction` 仍用于其他调用入口；Edit 提供 `instructionFiles` 时按多文件草稿生成计划。Preset 仍保存模块引用，不保存文件分组。

## Skill 写入方式

用户级与项目级共用逐项 Copy / Symlink 选择，新选资源默认使用设置中的写入方式。Preset 的保存规则见 [Preset 适用范围](#preset)。

- Copy：独立复制，沿用内容哈希及 Modified 保护。
- Symlink：创建指向 Library Skill 的目录链接，Library 更新自动体现；通过链接修改也会改变本体。仅比较链接目标，Library 内容更新不标记 Modified。
- Edit 从 Lock 回显方式；Keep existing 保留当前实体及方式，已有 Modified 继续保护。切换复用 Skill 暂存与中断恢复；删除链接只删除链接节点。
- Lock 的 Skill 输出增加 `mode: "copy" | "symlink"`。Copy 保留 `hash`；Symlink 保存 Home 相对 `target`，不保存内容哈希。输出 `path` 仍按原 Scope 解释。
- 请求的 `skillModes` 按资源 ID 指定方式。新链接目标由 Rust 从 Library 定位，拒绝越界与符号链接路径；父目录继续拒绝链接。链接失效沿用现有错误反馈，不自动修复。

## 原生资源与状态

| 状态 | 含义 |
| --- | --- |
| Existing | 原生已存在、尚未纳管的资源；具体内容判断由资源类型决定 |
| Modified | 内容偏离 Lock 或编辑器比较基线 |
| Not in Library | 原生资源未入库 |
| New | 本次新增，尚未写入 |

已纳管且正常的资源不显示 Existing。Plugin 不参与内容或版本 Modified 判断。
归档资源仍参与已有引用解析，归档不等于缺失。

### Skill 与 MCP

- Skill 比较包内容，不含根目录 Ageneat 元信息；链接同时校验节点与目标。
- MCP 比较配置语义，忽略键顺序与排版。读取失败不能标为 Modified。
- 同名冲突提供 Keep existing / Replace，不默认选择。
- Keep existing 保留原内容与写入方式。需要登记基线时只更新 Lock。
- Modified 默认保留原生版本，不覆盖 Library；Use Library version 是显式替换选择。
- Apply 保留未收录项时先入库，再登记 Lock。同名 Library 内容不自动覆盖。
- 外部 Skill 链接匹配或入库后可改指 Library，外部源目录不删除。
- 入库成功但后续配置失败时，保留已发布的 Library 副本，再处理配置恢复。

### Plugin

| 范围 | 来源与操作 |
| --- | --- |
| 用户级 | 原生配置条目；Edit 仅暂存启停，Apply 批量写入 |
| 项目级 | 原生项目条目；可保留、添加或移除，不加载用户继承项 |

使用完整原生 identifier 匹配，不用显示名称推导身份。
项目保留项只有匹配 Library 才纳入 Lock；未匹配项仍可保留或移除。
已有项目配置值原样保留，新项默认启用。移除不卸载插件实体。
MCP 与 Plugin 共用文件时合并为一次写入，保留无关字段。

用户级 Plugin 不纳管。Overview 切换只改现有启用字段，不改 Lock。
完整刷新验证安装与配置；切换时检查配置基准，保存后只回读配置。
验证失败或状态未知时禁止切换。验证规则见 [Adapter 指南](agent-adapters.md#plugin-可用性验证)。

### Claude 缺失 Plugin 配置

仅安装确认有效、原生配置明确缺条目的插件进入补齐候选。
未知状态、读取失败或配置错误不自动补齐。

- 不再提示：保存本机偏好，不改原生配置。
- 稍后：本次应用会话不再提示同批候选。
- Add：重新验证，仅为仍缺失的条目加入 `false`，保留外部已有值。

补齐是用户确认后的独立写入，验证函数本身不写文件。

## Preset

Preset 不包含 Plugin 引用时为通用模板，保存为 `agentId: "all"`，空模板也适用。包含 Plugin 引用时必须指定真实 Agent，Plugin 身份必须与其匹配；缺失 Plugin 不会使预设变为通用。

`all` 仅属于 Preset 数据，不加入 Agent 或 Adapter 注册表。旧文件读取时按引用计算范围，不回写实体文件；用户保存时统一写入规范值。

Library、项目预设选择器和当前预设展示使用 All SVG。通用预设按当前目标 Agent 的 Adapter 准备资源和写入计划；用户级固定使用当前 Agent。跨 Agent 使用不改变预设内容，也不构成预设修改。添加或移除最后一个 Plugin 会改变保存范围。

应用前检查全部引用；缺失、不兼容与读取失败报错，只读引用按下述规则处理。实际写入仍经过目标 Agent 的原有路径、基线和权限校验。

### 只读引用

- 应用预设按当前 Library 标记过滤只读引用。
- 原预设保留，Edit 的选择差异仍显示 Modified。
- 提示提供 Keep in preset / Remove from preset。
- 前者不写入，后者仅删除当前只读引用，复用文件校验、事务和恢复机制，保留名称、备注、其他引用及顺序。
- 全部只读时保留当前选择。
- 缺失、不兼容与读取失败仍报错。
- 清理后无 Plugin 时保存为 All agents。
- 初始化与 Choose Resource 继续排除 readonly。

### 保存与应用

Library 的 New Preset 和详情编辑入口复用 Edit 页面的选择器、预览组件及布局；Preset 模式只注入预设服务，不挂载项目扫描、写入或 lock 更新。左侧隐藏 Preset 分类，右侧不显示路径、Git 选项或项目状态。Plugin 适用范围由 Adapter 判断，无 Plugin 时为 All agents。

Save 更新原 ID，名称和 Note 可以同时修改；Save as 生成新的唯一 ID 并切换到新预设，原实体不变。两种操作都重新读取 Library 校验引用，更新保留文件 checksum 校验。只读引用不进入候选列表；已有引用可保留或在草稿中移除，新建和另存为不能带入只读引用。缺失引用显示明确条目，用户移除前不能保存。

`skillModes` 按资源 ID 保存 `copy` / `symlink`，只允许引用列表内的 Skill。未指定条目沿用当前写入偏好；应用预设时载入指定值。删除 Skill 及其预设引用时同步移除对应模式。

Plugin 引用不约束版本。仍检查存在性、Agent 匹配、重复引用和 Instruction 顺序。
用户级套用 Preset 时，只开启命中的有效原生 Plugin；未命中项保留草稿，不补建缺失项。
保存用户级 Preset 时，只记录已开启且能匹配 Library 的 Plugin。

## Shared Skills

入口始终展示 `~/.agents/skills/`。中间 Agent 说明不代表安装或启用状态。
无目录时可查看，首次 Apply 才创建资源目录。

初始化时，目录不存在不建 Lock；空目录可建空 Lock，已有 Lock 保留。
仅登记与 Library 相同的副本及直接指向对应 Library 的链接。外部链接和不同内容不自动纳管。
读取失败报告错误，不当成空目录或完成初始化。

### 关联链接删除

编辑页直接复用共用 Cancel / Apply 控件、预检、冲突、无变更、错误和成功提示。最终确认执行前，仅当有共享 Skill 移除计划时，检查 Adapter 声明的用户级原生 Skill 目录；不检查兼容目录、项目或未声明路径。

- 同时满足同名、入口为软链接、链接目标按相对路径归一化后直接指向被移除共享入口时，显示独立 Modal，按 Skill 名称列出路径：`Removing <name> will break the following links. They will also be removed.`，按钮 Cancel / OK。
- 取消整次 Apply 并保留编辑。
- 指向同一 Library 实体但不经过共享入口的链接不匹配。
- 间接多级链接不扩大清理范围。

- 确认后重新扫描核对清单及原 Agent Lock。
- 目标变化、读取失败、关联 Agent 有待恢复操作时中止。
- 共用执行日志记录已确认链接及原 Lock，先保存共享主体与链接信息至 `~/.ageneat/tmp/shared-removal-<hash>/`，再清理链接和对应 Agent Lock 引用，最后处理共享主体与共享 Lock。
- 中断恢复使用已确认清单，不自动扩大删除范围。
- 只删除链接节点，不删除其他位置的实体。

## Overview 与原生编辑

Instruction 读取 Adapter 声明的实际文件与规则目录，不展开正文外部引用。
无文件时隐藏栏目；空内容显示 empty。Token 按 UTF-8 字节数除以 4 向上取整。
Library 模块更新不会自动重写已应用的 Instruction。

### Instruction 编辑

- 用户级与项目级 Overview 的 Instruction 可在弹窗中直接编辑，复用 Library 的 `InstructionEditor`。
- 顶部展示目标文件及可定位的完整路径，编辑正文取消弹窗左侧缩进。
- Adapter 支持自定义命名的目录文件可原位改名，输入时省略 `.md`，确认后补全。主文件不能改名。
- 改名立即生效，保留未保存正文；后续保存写入新路径。后端核验原文件哈希，拒绝重名、越界与符号链接。
- 关闭、Escape 或点击遮罩时，未修改直接退出，存在修改则提示继续编辑、放弃或保存。
- 保存失败保留草稿，保存成功更新当前资源统计。
- Library 切换资源与离开页面同样支持保存后继续。

- `application/native-instruction` 负责调用有限读写接口，UI 不拼装 Agent 原生路径。
- Rust 根据现有 Instruction 边界重新核实目标，拒绝非 Instruction 文件及符号链接。
- 在全局写锁内校验读取时的哈希、文本大小与待恢复操作。
- 写入前复用已验证备份与原子替换，中转副本位于 `~/.ageneat/tmp/instruction-edit/`，成功后清理。
- 此操作只修改目标文件，不新增 Library 条目或 Lock 引用。

### Agent 设置

Agents 中间详情栏在公共备份入口下展示 Adapter 提供的快捷设置；当前仅 Claude 声明这些能力，UI 与 application 不按 Agent 增加业务分支。

- 默认跳过权限确认：写入用户级 `.claude/settings.json` 的 `permissions.defaultMode` 和 `skipDangerousModePermissionPrompt`，开启后新终端会话直接进入跳过权限确认模式，关闭后恢复 `default` 模式及启用提示。
- 更新渠道：保存 `autoUpdatesChannel`，仅接受 `stable` 和 `latest`，缺失时显示 Claude 默认的 `latest`。Homebrew 安装通过包名选择渠道。

展示反映用户配置文件；外部终端环境、项目配置和组织策略可能覆盖它。页面聚焦时重新读取，修改立即保存，读取或保存失败保留原状态并显示错误。

- Adapter 解释字段并生成有限变更。
- `agent-boundaries.json` 声明可写文件、字段路径和枚举值。
- Rust 在全局写锁内独立检查声明、当前哈希、待恢复操作及符号链接边界，只合并被允许的字段，复用现有配置原子写入和备份验证。
- 写入前的原始字节暂存于 `~/.ageneat/tmp/agent-settings/`，成功后清理。
- 不修改 Lock 和无关配置。

### 资源预览

基础卡片由 `EditResourcePreviewCard` 提供，Overview 追加 Status。
共同使用 `createResourcePreviewLoader` 与 `resourcePreviewInformation`。

- 悬停或聚焦 400ms 展开，离开 200ms 关闭；卡片内可选择和滚动。
- 外部点击、Escape、外部滚动或切页关闭；同时只展示一张。
- 基础元信息优先来自匹配的 Library 资源。实际路径和状态来自现场。
- 原生正文读取实际配置，不以 Library 副本替代。Instruction 不按文件名猜测模块身份。
- 触发时刷新元信息；正文按资源与版本复用，最多展示 8,000 字符。
- 读取错误在卡片显示，不触发扫描、入库或写入。不对 MCP 正文脱敏。

## 项目入口与清理

### 新建项目

New Project 点击 Create 后先生成计划并展示确认弹窗，确认前不写配置。通过当前 Agent 的历史记录检查当前目录：明确没有会话时，显示默认勾选的自动启动选项；已有会话不显示，读取失败或检查不完整时提示重试，不视为无会话。

取消勾选仍保存配置，但不拉起会话；项目需后续手动创建会话后才会被历史列表发现。勾选时在配置成功保存后再次检查历史，仅仍无会话时发送 `sayhello` 启动首个会话。用户级编辑及从已有项目进入的配置编辑不自动启动会话。

### 失效项目路径

项目列表读取历史记录后，使用现有原生目录校验接口识别路径状态。目录不存在显示可能已删除、移动或改名；根目录（例如 `/`）、非目录或不允许作为项目的路径显示无效项目路径。权限及其他读取失败继续显示，不归入缺失项目。

`Hide missing projects` 默认启用，隐藏缺失和无效路径项目；关闭后显示具体原因。该开关沿用项目过滤设置持久化，刷新时重新检查路径，目录恢复后可再次显示。不会删除或修改 Agent 的历史会话。

### 移除项目

- Project Overview 的删除弹窗默认选择“仅删除 Ageneat 管理记录”：移除当前 Agent 的项目 Lock，保留已写入资源。
- 选择另一选项则删除 Lock 纳管的 Skill 及 Plugin/MCP 配置条目，再删除管理记录。
- 共享配置中的其他内容、其他 Agent 的 Lock 和 Library 原件保留。
- 当前 Agent 的空元数据目录随之清理，最后一个 Lock 删除后移除项目登记及空 `.ageneat` 目录。

完整清理由 application 获取快照、Adapter 生成配置变更，Rust 独立校验 Lock/文件哈希和条目归属后执行。资源清理失败时保留 Lock，允许重试；未纳管的 Instruction 等资源不受影响。仅删除记录不解析资源配置，配置损坏也可解除管理。

## API 配置

Overview 的 API 槽位独立于上述资源草稿。支持范围、模型规则与写入流程见 [API 服务与模型](api-providers-and-models.md)。
