# 资源自动管理

Settings → Ageneat management → 自动管理，默认关闭，与 Auto-import resources 独立。

## 支持范围

| 范围 | 自动纳管 | Lock |
| --- | --- | --- |
| Project | Skill、MCP、Plugin | project-lock |
| Agent 用户级 | Skill、MCP | agent-lock |
| Shared | 共享 Skill | share-lock |

用户级 Plugin 仍实时读取原生配置，不纳管；Auto import 范围保持不变，不增加 Plugin 自动入库。

## 执行时机与范围

- 加载或刷新项目列表只读取已有管理状态，不触发自动入库或自动纳管。
- 每轮项目列表加载后，首次打开项目 Overview 执行一次 Auto import → Auto manage。切换项目再返回不重复执行；入库中间进度仅刷新展示，不启动第二轮纳管。
- 重新加载／刷新列表时重置执行记录；纳管完成后的状态回读不重置。失败结果也保留到下轮，避免反复执行；用户可刷新列表重试。
- 两个开关同时开启时，Overview 通过 `project-resource-maintenance` 执行：每个项目先等待整轮 Auto import 完成，再执行 Auto manage，最后刷新状态。单项入库失败不阻断其余条目；纳管选择 Library 中身份匹配的资源，包含本地内容不同的 Modified 项。中间进度、某一项成功都不代表整轮完成。
- 列表刷新前作废入库缓存，避免沿用上轮结果；等待期间发生刷新时，等待新轮次及旧轮次尚未结束的写入，不提前纳管。只开启 Auto import 时保留原有发现入口；只开启 Auto manage 时不启动入库。
- Agent／Shared 首次打开资源页时，等待对应范围整轮入库后纳管并回读；同轮切换不重复执行。Agent 刷新按钮或重新进入页面重置轮次。卡片预读不触发纳管。
- 共享目录的 Skill 只写 share-lock，不额外创建 Agent 归属；Agent 指向共享目录的链接不属于 Library 目标链接，自动纳管跳过。
- 同一项目、同一 Agent 的并发请求合并。关闭开关后不启动新检测；已经读取但尚未提交的任务重新检查开关，Rust 写入前也读取持久化设置。
- 支持项目级 Skill、MCP、Plugin。Instruction 继续直接读取原生文件。

## 匹配条件

必须同时满足：资源已在 Library、身份匹配、尚未纳管且允许管理。Existing 与 Modified 均可自动纳管；未入库项跳过。

- 普通 Skill：按资源 ID 匹配 Library，lock 的目录哈希固定为本次 Library 内容哈希；本地内容不覆盖。
- 软链接 Skill：内容一致，且实际目标为对应 Library 实体；不改链接。外部链接即使内容一样也跳过。
- MCP：按原生名称及资源 ID 匹配 Library，条目基线固定为本次 Library 的连接定义；本地连接配置不改动、不重排。
- Plugin：按当前 Agent 与完整原生标识（含 marketplace）唯一匹配 Library，登记原生配置条目的归属；保留启用／禁用状态，不安装插件、不改配置。
- 未入 Library、只读资源、已纳管资源不自动处理；已纳管项的历史基线不自动重设。
- 当前 lock 写入边界仅支持原生 Skill 主目录；兼容读取目录中的 Skill 不自动纳管，不为纳管搬动资源。

Overview 按 Lock 基线显示已纳管资源的 Modified 状态；新纳管的差异资源因基线采用 Library 内容，纳管后仍显示 Modified。尚未纳管的差异项保留未纳管标识。展示检查只读取资源，不重新触发自动入库或纳管。

没有符合条件的资源就不写入，不创建空 project-lock。已有 lock 追加资源与基线，保留项目 ID、既有资源、输出、Git 忽略配置与其他字段；不重置已有基线。

## 写入与保护

仅写 Ageneat 元数据：项目 lock、必要的项目身份登记，以及已有 lock 的备份。原生 Skill、MCP、Instruction、Plugin、软链接和 `.gitignore` 都不修改。

已有 lock 写入前备份至 `~/.ageneat/backups/project-auto-manage/<操作 ID>/project-lock.json`，回读确认备份字节。写入使用原子替换；新 lock 使用禁止覆盖的创建方式，再核对实际落盘结果。

TS Adapter 负责识别原生资源；application 负责筛选、设置开关和请求合并。Rust 命令持有全局写锁，独立校验路径、资源权限、原生哈希、Library 内容、软链接目标、既有 lock 与未完成操作；提交前重新读取，拒绝过期数据。存在待恢复操作时不自动纳管，避免覆盖恢复状态。

自动纳管失败时，Overview 保留原有内容和手动配置入口，提示刷新重试。成功后重新读取管理状态与 Overview。

用户级与共享范围复用受限写入流程，根目录由后端固定为实际 Home；分别编码 agent-lock／share-lock，不写项目身份记录。已有 Lock 备份、并发变化与待恢复操作检查同样适用。

项目 Overview 的 Modified 检测与列表轮次一致缓存，合并同项目在途请求；刷新列表清空缓存，保存项目配置只清空该项目的检测结果。等待当前入库和纳管完成后才生成检测缓存；Instruction、Plugin 原生展示继续实时读取。

## 自动维护的提前排除

Auto import 与 Auto manage 在 Project、Agent 用户级、Shared 三种范围均先读取对应 lock，再发现未纳管资源。

- Skill 按资源 ID 或已记录的原生路径提前排除，在读取 `SKILL.md`、解析链接目标、计算内容哈希之前跳过。自动纳管检查也不加载这些 Skill 的 Library 内容或目录指标。
- MCP 必须读取并解析共享配置文件，Adapter 按资源 ID、原生条目路径或已记录名称排除已有条目，再处理同文件中的新增条目；不跳过整个配置文件。
- 项目 Plugin 继续按完整原生标识判断归属，已纳管项不参与 Library 匹配。用户级 Plugin 不纳管。
- 自动纳管使用专用的未纳管资源检查入口，常规 Overview／手动配置的完整读取不变；本轮没有增加或修改 Modified 检测开关。
- Auto import 返回 lock 供 Adapter 筛选 MCP，实际入库前重新读取 lock，防止扫描之后已纳管的候选被再次入库。已纳管资源在 Library 中丢失时，不再自动补回。
- Rust 提交前仍重新检查未纳管候选的原生内容、Library、链接与完整 lock；已纳管资源的内容不属于本次写入校验范围，已有基线保留。

开关、执行轮次和整轮 Auto import → Auto manage 的顺序保持不变。排除只减少自动维护的开销，Overview 自身的 Modified 检测仍可能读取已纳管资源。

## Overview 差异显示开关

Settings → Ageneat management → **Show modified status in Overview**，默认关闭，持久化字段为 `showModifiedStatusInOverview`。

- 关闭：Project／Agent Overview 按 lock 展示资源，不执行该页面的 lock 基线内容比较；Project 也不扫描未纳管资源与 Library 的差异。Project Plugin 展示不附带读取 Skill 内容。
- 开启：恢复上述比较及 Modified 状态。Project 沿用同轮检测缓存，切换开关后重新建立缓存。
- 编辑器继续执行完整差异检查；Auto import、Auto manage 和写入前安全校验不受开关影响。Shared 的资源编辑面板保留原有检测。
- 文案：`Check against lock or Library baselines. When off, modified status remains available in the editor. May increase loading time.`
