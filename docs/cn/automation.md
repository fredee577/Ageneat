# 自动处理

[English](../en/automation.md) | 简体中文

Overview 轻量发现独立运行。三个自动处理开关互相独立，编辑器仍执行完整检查。

## 顺序与范围

发现 → 按需入库 → 按需调整链接 → 按需纳管 → 按需检测 Modified → 展示。

| 动作 | 默认 | Project | Agent 用户级 | Shared |
| --- | --- | --- | --- | --- |
| 自动入库 | 开启 | Skill、MCP | Skill、MCP | Skill |
| 自动调整链接 | 关闭 | Skill 链接 | Skill 链接 | Skill 链接 |
| 自动纳管 | 关闭 | Skill、MCP、Plugin | Skill、MCP | Skill |
| Overview Modified 检测 | 关闭 | 按基线检查 | 按基线检查 | 编辑检测保持独立 |

默认值以 [preferences.ts](../../src/contracts/preferences.ts) 为准。
用户级只读保护见 [存储与安全](storage-and-safety.md#只读保护)。

## 发现与缓存

- Skill 只检查直接子项、目录与 `SKILL.md`，不读正文或遍历附件。
- 按 Adapter 主目录、兼容目录顺序发现。同一真实根与真实 Skill 去重，保留逻辑入口。
- MCP 解析原生条目，不在发现阶段比较内容。
- 失效、循环、不可读取或不符合范围的链接不进入轻量结果。
- Instruction、Plugin 使用各自原生读取入口。
- 每轮首次打开对应 Overview 执行。切换回来复用结果，刷新后开启新轮次。
- 合并同范围在途请求。应用内保存使相关缓存失效，不启动文件监听。
- 失败结果也保留到下轮，避免反复执行。关闭开关不撤销已安全完成的写入。
- 卡片预读和列表加载不直接触发纳管。外部新增文件在下轮发现。

## 自动入库

- 任务与进度由应用层持有；Agent、Project 页面切换只解除订阅，不取消或重置入库。返回 Overview 恢复进行中或已完成的快照，不重复导入。
- 手动刷新、相关配置变更仍可使缓存失效；关闭自动入库会停止后续条目，已经发出的单项写入等待结束。此机制不保证退出软件后继续执行。

- 按 Library 身份识别，不用 In library 表示内容一致。
- 自动入库不改原生配置、链接、启用状态或 Lock。
- 同名已存在的资源不覆盖；失败项保留原因，下轮重新检查。
- 已纳管项提前排除，Library 缺失也不自动补回。
- 正常缺失目录、空配置按零资源处理。读取失败与解析错误不能当成空数据。
- 同资源跨项目去重。单项失败不阻断其他项。
- 删除时的忽略偏好在入库前检查，Rust 再次验证。手动导入规则见 [Library](library.md#自动入库忽略)。

### Agent 用户级 Plugin

- 复用 Overview 已读取的配置与轻量安装信息，不额外调用全量 Plugin scan；只处理当前配置列出的插件，禁用状态不影响入库。
- 按 Adapter 的 Library 身份排除已有、归档、忽略及只读资源；仅 New 读取完整来源，复用手动入库的来源解析和 Rust 安全校验。
- 队列与进度由应用持有；切换页面继续处理，返回恢复状态。单项失败不阻断后续，配置未变时不因重新进入页面重试；手动刷新后可重试。
- 不修改插件配置、启用状态及安装目录，不自动升级已有版本；Project 插件与手动扫描、入库流程保持原有行为。

## 自动调整链接

只处理允许写入的单个 Skill 链接。必须与 Library 包内容一致。

- 已直接指向对应 Library 的链接跳过哈希计算。
- 不处理实体目录、整个 skills 根链接、断链或父目录经过链接的入口。
- 不修改源包与 Library 内容，不因名称相同替换不同版本。
- Agent → Shared → Library 可改为 Agent → Library。
- 未纳管项不建 Lock；已有匹配链接输出同步目标，不把 Copy 记录改成 Link。
- 同批按真实目录缓存哈希，执行前独立复核，不复用历史授权结果。
- 成功更新同轮链接缓存；失败使缓存失效。恢复规则见 [存储与安全](storage-and-safety.md#中断恢复)。

## 自动纳管

身份匹配、已入 Library、未纳管且允许管理时，追加管理记录。
普通 Skill / MCP 内容不同也可纳管，基线取 Library，原生内容保留并可显示 Modified。

| 类型 | 匹配与写入 |
| --- | --- |
| 普通 Skill | 匹配资源 ID，记录 Library 内容哈希，不覆盖本体 |
| Link Skill | 内容一致且目标为对应 Library；外部链接跳过 |
| MCP | 匹配原生名称与资源 ID，记录 Library 条目基线 |
| Plugin | 按 Agent 与完整 identifier 唯一匹配，记录项目归属 |

只处理原生 Skill 主目录，兼容目录不为纳管而搬动。
不修改资源、启用状态、链接或 `.gitignore`。无匹配项不建空 Lock。
已有引用、基线与项目字段保留。Shared 不额外登记 Agent 归属。

已有 Lock 暂存于 `~/.ageneat/tmp/project-auto-manage/`，校验后原子写入，成功清理。
待恢复操作阻止纳管。失败保留 Overview 与手动编辑入口，下轮可重试。

### 提前排除

先读取 Lock，再处理未纳管候选。Skill 在读正文和计算哈希前排除已纳管项。
MCP 仍须读取共享配置，只排除已有条目，不能跳过整个文件。
Plugin 按完整标识排除已有归属。执行前重新检查 Library、来源、链接与 Lock。

## Modified 与展示统计

Modified 开关只控制 Overview，编辑器和写入安全检查不受影响。
开启后按 Lock / Library 基线比较；关闭后仍展示已发现资源与管理状态。
按范围缓存同轮比较，保存或刷新后失效。

指标读取独立于发现和 Modified：

- Copy：读取原生名称、描述与包大小，不计算内容哈希。
- Link：读取目标 `SKILL.md` 计算 Preload，不遍历附件，Size 显示 `—`。
- Preload 按名称与描述的 UTF-8 字节数估算，不是模型精确分词。
- 单项失败保留占位，不阻断整表。Library 同名统计不能替代原生指标。

## 实现入口

- `application/resource-discovery.ts`：发现缓存与链接结果更新。
- `application/project-resource-maintenance.ts`：顺序、并发合并与轮次。
- `application/project-auto-import.ts`：自动入库。
- `application/auto-relink.ts`：链接调整。
- `application/project-auto-manage.ts`：纳管编排。

Rust 在提交前独立校验来源与写入边界。发现结果不能作为写入授权。
