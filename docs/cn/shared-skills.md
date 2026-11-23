# 用户级共享 Skill 管理

Agents 页左下角的 Shared skills 入口始终显示，仅管理 `~/.agents/skills/`。中间的 Codex、Pi Agent 为静态共享规则说明，不表示安装或启用状态；Logo 待素材确认后接入。

## 独立边界

- UI：`src/ui/features/shared-skills/`，样式：`src/styles/shared-skills.css`。
- 应用流程：`src/application/shared-skills.ts`，依赖接口与注入的 Skill 规则，不引用具体 Adapter 或 Tauri。
- Adapter：`SharedSkillAdapter.rules` 单向使用共用 Skill 发现、内容比较与计划规则，不引用 Project UI。
- Rust：独立 Shared 命令及范围校验，复用配置执行器的哈希、备份、符号链接和中断恢复；不允许其他资源或 Agent 原生路径写入。
- Lock：`~/.ageneat/agents/sharedskill/shared-skills-lock.json`。
- 未完成操作：同目录 `operation.json`，加载前恢复一次，失败后归档记录并解除新 Apply 的阻塞。
- Usage 单独列为 Shared skills，不按支持 Agent 重复计数。

共用 Skill 规则变化会同步影响共享区；项目专属规则、UI 和缓存变化不会自动传入。具体共用模块与验收边界见 [配置资源共用边界](configuration-resource-sharing.md)。

## 初始化与读取

初始化完成前尝试建立共享 Lock：目录不存在时不创建目录或 Lock；空目录创建空 Lock；已有 Lock 保留。只登记与 Library 内容相同的副本、实际指向对应 Library 的链接。外部链接、不同内容及未入库资源不自动纳管。读取失败时报告具体错误，不把失败当成空目录，也不完成初始化。

每次进入 Agents 页面，轻量列出共享 Skill 入口，只检查 SKILL.md 文件存在性、Library 同名目录及共享 Lock，不读正文、不遍历附件、不计算内容哈希。数量包含目录内全部有效 Skill 入口；未入 Lock 且 Library 没有同名目录的入口触发红色 New，查看不清除。切换卡片不重复轻量扫描，无轮询。首次打开共享 Overview 时加载完整指标，进入 Edit、Apply 或恢复成功后重新读取并更新数量与 New。无目录时入口仍可进入，第一次 Apply 才按选择创建资源目录。Overview 自动入库与 Project、Agent 共用 Settings 开关：开启后收录缺失资源并显示状态，关闭后隐藏 New 及未入库状态，仅保留数量监测和 Edit 主动发现。自动入库不加入 Lock、不改变原链接。

## 编辑与应用

Edit 使用与 Agent / Project 一致的双栏布局：左侧复用 ResourceList 选择器，仅展示 Skill，支持搜索和标签筛选；右侧复用资源预览行、指标表头和移除控件。Overview 直接复用共用列表：Lock 记录按原顺序在前，自动发现项追加在后；状态及失败提示与 Project 一致。中间路径栏、左侧选中入口沿用 Agent 页面样式。

只选择 Skill，支持移除和 Copy / Symlink。未入库资源保留后在 Apply 收录；已有外部链接保留后改指向 Library，原目标不删除。已经指向 Library 的链接不显示重新链接提示。未纳管且内容不同的资源默认保留原文件，不自动覆盖或加入 Lock；用户在选择器显式选择 Library 后，沿用共用替换流程。已纳管资源允许切换写入方式；Modified 资源沿用共用保护规则。

Apply 前展示变更与冲突；执行时重新校验路径和预览哈希。移除链接只移除入口，移除副本只处理共享目录内对应资源，不删除 Library 或外部链接目标。未保存编辑关闭前确认放弃。

## 共享移除的关联链接清理

编辑页直接复用共用 Cancel / Apply 控件、预检、冲突、无变更、错误和成功提示。最终确认执行前，仅当有共享 Skill 移除计划时，检查 Adapter 声明的用户级原生 Skill 目录；不检查兼容目录、项目或未声明路径。

同时满足同名、入口为软链接、链接目标按相对路径归一化后直接指向被移除共享入口时，显示独立 Modal，按 Skill 名称列出路径：`Removing <name> will break the following links. They will also be removed.`，按钮 Cancel / OK。取消整次 Apply 并保留编辑。指向同一 Library 实体但不经过共享入口的链接不匹配；间接多级链接不扩大清理范围。

确认后重新扫描核对清单及原 Agent Lock；目标变化、读取失败、关联 Agent 有待恢复操作时中止。共用执行日志记录已确认链接及原 Lock，先保存共享主体与链接信息至 `~/.ageneat/backups/shared-removal-<hash>/`，再清理链接和对应 Agent Lock 引用，最后处理共享主体与共享 Lock。中断恢复使用已确认清单，不自动扩大删除范围。只删除链接节点，不删除其他位置的实体。

## 未完成操作恢复

- Project、Agent Edit 和 Shared Overview 在读取当前配置前静默恢复一次。
- 失败后保留已完成的写入，不回滚；原路径缺失且备份校验一致时还原备份。
- 执行记录改名为 `failed-operation-<uuid>.json`，留作排错，不再作为待恢复操作。
- 随后按当前状态加载，不显示 Resume / Retry，不阻塞新的 Apply。
- 路径校验继续保留；文件系统拒绝还原或记录归档时保留记录，不伪装清理成功。
