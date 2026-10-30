# 项目自动管理

Settings → Ageneat management → 自动管理，默认关闭，与 Auto-import resources 独立。

## 执行时机与范围

- 加载或刷新项目列表只读取已有管理状态，不触发自动入库或自动纳管。
- 每轮项目列表加载后，首次打开项目 Overview 执行一次 Auto import → Auto manage。切换项目再返回不重复执行；入库中间进度仅刷新展示，不启动第二轮纳管。
- 重新加载／刷新列表时重置执行记录；纳管完成后的状态回读不重置。失败结果也保留到下轮，避免反复执行；用户可刷新列表重试。
- 两个开关同时开启时，Overview 通过 `project-resource-maintenance` 执行：每个项目先等待整轮 Auto import 完成，再执行 Auto manage，最后刷新状态。单项入库失败不阻断其余条目；纳管仍只选择 Library 中内容匹配的资源。中间进度、某一项成功都不代表整轮完成。
- 列表刷新前作废入库缓存，避免沿用上轮结果；等待期间发生刷新时，等待新轮次及旧轮次尚未结束的写入，不提前纳管。只开启 Auto import 时保留原有发现入口；只开启 Auto manage 时不启动入库。
- 同一项目、同一 Agent 的并发请求合并。关闭开关后不启动新检测；已经读取但尚未提交的任务重新检查开关，Rust 写入前也读取持久化设置。
- 支持项目级 Skill、MCP、Plugin。Instruction 继续直接读取原生文件。

## 匹配条件

必须同时满足：资源已在 Library、尚未纳管、内容匹配且允许管理。

- 普通 Skill：整个目录内容哈希与 Library 相同，不只比较目录名或 `SKILL.md`。
- 软链接 Skill：内容一致，且实际目标为对应 Library 实体；不改链接。外部链接即使内容一样也跳过。
- MCP：原生名称和结构化连接定义与 Library 一致；忽略配置文件排版差异，不改动字节或重排字段。
- Plugin：按当前 Agent 与完整原生标识（含 marketplace）唯一匹配 Library，登记原生配置条目的归属；保留启用／禁用状态，不安装插件、不改配置。
- 同名不同内容、未入 Library、只读资源、已纳管资源不自动处理。
- 当前 lock 写入边界仅支持原生 Skill 主目录；兼容读取目录中的 Skill 不自动纳管，不为纳管搬动资源。

没有符合条件的资源就不写入，不创建空 project-lock。已有 lock 追加资源与基线，保留项目 ID、既有资源、输出、Git 忽略配置与其他字段；不重置已有基线。

## 写入与保护

仅写 Ageneat 元数据：项目 lock、必要的项目身份登记，以及已有 lock 的备份。原生 Skill、MCP、Instruction、Plugin、软链接和 `.gitignore` 都不修改。

已有 lock 写入前备份至 `~/.ageneat/backups/project-auto-manage/<操作 ID>/project-lock.json`，回读确认备份字节。写入使用原子替换；新 lock 使用禁止覆盖的创建方式，再核对实际落盘结果。

TS Adapter 负责识别原生资源；application 负责筛选、设置开关和请求合并。Rust 命令持有全局写锁，独立校验路径、资源权限、原生哈希、Library 内容、软链接目标、既有 lock 与未完成操作；提交前重新读取，拒绝过期数据。存在待恢复操作时不自动纳管，避免覆盖恢复状态。

自动纳管失败时，Overview 保留原有内容和手动配置入口，提示刷新重试。成功后重新读取管理状态与 Overview。
