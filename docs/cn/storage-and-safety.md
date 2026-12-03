# 存储与安全

[English](../en/storage-and-safety.md) | 简体中文

读取成功不代表允许写入。Rust 始终独立校验请求，不以 UI 状态作为授权。

## 存储布局

| 内容 | 路径 |
| --- | --- |
| 设置与界面偏好 | `~/.ageneat/setting.json` |
| 资源库 | `~/.ageneat/library/` |
| API Key 明文凭据 | `~/.ageneat/secrets/api-registry.json` |
| 用户级 Lock | `~/.ageneat/agents/<agentId>/agent-lock.json` |
| 项目级 Lock | `<project>/.ageneat/<agentId>/project-lock.json` |
| Shared Lock | `~/.ageneat/agents/sharedskill/shared-skills-lock.json` |
| 初始化备份 | `~/.ageneat/backups/` |
| 操作日志与中转文件 | `~/.ageneat/tmp/` |

## 临时文件生命周期

- 只有初始化整理备份长期保留在 `~/.ageneat/backups/`。
- 设置修改、提示词编辑、Plugin 开关、自动纳管和 Shared 删除的中转副本统一位于 `~/.ageneat/tmp/`，完成后清理，不提供误删找回。
- Project、Agent、Shared、API 配置、链接调整、Preset 保存和 Library 删除的恢复记录也位于 `~/.ageneat/tmp/`；仍未完成的操作保留恢复所需记录，完成后删除。Preset 不再另存一份历史备份。
- 原子写入及目录替换的暂存文件保留在目标附近，确保跨磁盘项目也能安全替换；操作完成后清理。
- 开发阶段不迁移旧操作记录。升级前应结束旧版本中的操作；旧版已完成操作留下的备份不会被自动扫描删除。

## 整理失败隔离

- 单项失败或部分完成后，继续处理独立资源，结束后统一列出失败和跳过项。
- 共享配置、同一实体或相同目标的操作仍成组执行。失败时不继续提交该组配置。
- 仅对确有待清理配置的 Skill 报告延后清理失败。
- 备份失败、公共存储故障或完成状态保存失败时，保留阻断，不绕过校验继续写入。

## Lock 与内容基线

- `resources` 记录资源引用，`outputs` 记录输出归属与必要基线。
- 用户级输出路径相对 Home，项目级相对项目根目录。
- Instruction 不登记模块引用或输出归属。API 使用独立的 `apiConfiguration` 字段。
- Copy Skill 保存内容哈希；Link 保存链接目标，不因 Library 内容更新标记 Modified。
- MCP 按条目比较。对象键顺序与排版不影响结果，数组顺序保留。
- MCP / Plugin 共享配置不做整文件 Modified 跟踪。MCP 保留条目基线，Plugin 不比较版本或内容。
- `trackHash: false` 由 Adapter 声明，Rust 限定允许的共享配置文件。
- 预检与恢复仍使用完整文件快照，防止覆盖并发修改。
- 文件执行与校验完成后才提交 Lock。失败项不能登记为成功。

`expectedHash` 可记录 Keep existing 时的 Library 预期基线。
MCP `entries` 包含 `resourceId`、Adapter 提供的 `keyPath` 和预期 `value`。
保留资源的 `retainedPaths` 不得与写入项重叠。

## Skill 哈希

按相对路径排序，计算文件内容与目录记录。不纳入执行权限位。
只排除包根目录的 `resource-meta.json`，嵌套同名文件仍参与比较。
复制与恢复保留原文件权限；权限不作为 Modified 状态。

## 受限读取

先验证 Adapter 声明的逻辑入口，再解析链接。最终目录可位于 Home 或项目之外。
不接受未声明入口、路径穿越，不因读取失败尝试修改权限。
`path_guard.rs` 集中提供：

- `read_only_path`：校验相对路径，保留原始逻辑路径；调用方必须先验证 Adapter 归属。可用于需要保留“文件不存在”语义的读取。
- `resolve_read_only_path`：在上述基础上解析最终实体，失效、循环及权限错误返回读取失败，不退回严格写入接口或尝试修改权限。
- `read_only_source_path`／`guarded_read_only_source`：额外验证 Agent 原生入口范围，分别提供逻辑路径和最终路径。

Project／User／Shared 的 Skill 读取复用这些规则。末级 Skill 为链接与父目录为链接分别处理：普通 Skill 位于链接根目录下时，仍按普通 Skill 展示；末级链接保留链接身份和节点哈希。只读快照保留逻辑资源路径，内部以真实目录读取。Library、lock、备份、恢复记录和临时目录不采用宽松读取入口。

### 读取范围

- Skill 根目录扫描、既有资源检查、配置只读检查、资源预览和 Auto import 来源。
- MCP、Instruction、Agent 设置和 Plugin 原生配置读取。
- 原生来源快照、原生 Plugin 树、项目历史根目录和会话内容读取。

历史／插件树内递归遍历仍保留原有层级、数量和嵌套链接限制，不因根目录放宽而无限追踪内部链接。原生来源快照的旧 `allowReadOnlySymlinks` 字段仍保留，但只读入口不再依赖调用方启用该字段；它不能授予写入权限。

### 写入限制

`guard`、`guarded_source`、`skill_leaf` 继续用于覆盖、删除、备份恢复及原生变更执行。读取成功不代表可写：链接父目录下的原生覆盖和删除依旧拒绝。合法末级链接的删除只操作链接节点，不删除外部目标。

复制入库只放宽来源；Library 目标和临时目录仍严格校验。发布副本前重新核对来源真实路径及内容，来源在复制期间变化则拒绝发布。Skill 包内部链接保持原有哈希／复制限制，不随读取范围放宽。

## 链接检查

实现：[link_inspection.rs](../../src-tauri/src/runtime/link_inspection.rs)。

| 方法 | 含义 |
| --- | --- |
| `inspect_node` | 不跟随末级链接，区分文件、目录、链接 |
| `raw_target` | 链接内保存的路径文本，失效链接也可读取 |
| `direct_target` | 解析相对路径，但不跟随目标末级链接 |
| `resolved_target` / `resolve_target` | 解析最终实体 |

父目录为链接，不代表其普通子目录也是链接。
展示、Edit 改指与 Auto-link 使用直接目标。内容比较与纳管使用最终目标。
例如 Agent → Shared → Library 可改为 Agent → Library。
`ProjectFile.directTarget` 与发现结果 `directTargets` 保存直接目标，`target` 保留最终目标。
Auto-link 更新同轮链接缓存，不因此重新扫描目录。

节点读取与路径授权分开。保留原始 I/O 错误，不统一猜测为“缺失”。
同次发现可复用结果，执行前必须重新检查。该模块不做持久缓存、哈希或业务授权。

## 只读保护

只读保护仅作用于 Agent 用户级 MCP 和 Plugin。Project、Shared 和 Skill 不套用用户级只读规则。

- Agent Overview 保留只读条目，灰色展示并标注 Read-only，允许查看详情。
- Plugin Switch 显示原生配置的启停状态并禁用；未知状态显示 Unknown。
- 只读 MCP 不参加 Auto import、Auto manage，不允许通过编辑流程修改；用户级 Plugin 不纳管。
- 写入端独立校验用户级受保护条目，Project 中同名条目正常处理。
- 打开 Agent Overview 时清理旧 Agent Lock 中受保护 MCP 的条目基线和归属，以及用户级 Plugin 引用；保留其他基线和原生配置。存在待恢复操作时暂不清理。

## 中断恢复

不同操作采用自己的恢复语义，不承诺统一撤销。

| 操作 | 恢复规则 |
| --- | --- |
| Project / Agent / Shared Apply | 加载前静默恢复一次；失败时保留已完成写入，符合基线的缺失原文件可还原 |
| Library 删除 | 未提交事务恢复原文件与元数据；已提交事务继续清理隔离区 |
| API 配置 | 失败尝试回滚；外部变化时保留日志并停止覆盖 |
| 自动调整链接 | 未完成事务回滚，已完成事务清理中转 |
| Skill 导入替换 | 发布失败恢复旧目录；恢复失败保留中转副本 |

放弃配置恢复后清理操作中转。文件系统拒绝清理时保留记录，不报告成功。
未完成事务可能阻止新写入。具体限制见对应功能文档。
成功操作不保留通用撤销历史，也不提供误删找回。

## 凭据与私有权限

API Key 掩码只用于展示，不是加密。Registry、原生配置和恢复日志可能含明文凭据。
Unix 私有目录与文件使用 `0700` / `0600`；Windows 使用当前用户私有 ACL。
错误与日志不回传密钥或服务端敏感正文。
