# 配置资源共用边界

Project、Agent、Shared skills 复用资源规则，分别持有路径、Lock、草稿与刷新生命周期。

## 共用实现

- `application/configuration-resources.ts`：未纳管资源草稿、纳管引用、Library 替换选择、移除／恢复、写入方式与链接提示、Lock 选择恢复。
- `application/project-existing.ts`：Project / Agent 发现入口的错误处理与只读过滤；作用域传给 Adapter。
- Adapter 的 `project-existing.ts`、`configuration-conflicts.ts`：Skill / MCP 识别、Library 比较、Modified、内容保护、冲突和写入计划。
- `application/project-write.ts`：三个作用域的预检、冲突重新规划及统一错误结果；具体扫描与执行接口由 app 组装。
- `configuration-resource-row.tsx`：原生资源行、状态、写入方式、链接提示、统计及移除展示。
- `configuration-write-controls.tsx`：Cancel / Apply 后的共用确认、无变更、失败及恢复交互。
- Rust `project_existing.rs`：原生来源校验、虚拟预览、暂存入库与提交校验；三个作用域均执行，前端判断不能替代后端校验。

通用规则变更应修改以上共用实现，并运行跨作用域测试；不要在 Shared 页面另写状态或纳管判断。

## 保留的差异

| 范围 | Project | Agent | Shared skills |
| --- | --- | --- | --- |
| 目标 | 项目目录 | Adapter 用户目录 | `~/.agents/skills/` |
| 资源 | 项目支持的资源 | 用户级支持的资源 | 仅 Skill |
| Plugin | 项目引用、保留与移除 | 用户已安装插件开关 | 无 |
| Lock | 项目独立 Lock | Agent 独立 Lock | `~/.ageneat/agents/sharedskill/shared-skills-lock.json` |
| 附加操作 | Git 忽略配置、初始会话 | Agent 设置 | 删除关联链接确认及清理 |

Instruction 不登记为 Lock 资源引用。MCP 配置路径和格式由 Adapter 按作用域提供。入库来源分别记录为 `projectExisting`、`userExisting`、`sharedExisting`。

## 触发边界

- Project 保持现有自动发现开关与刷新入口。
- Project、Agent、Shared Overview 的自动发现与入库统一受 Settings 自动入库开关控制；Agent 收录用户级 Skill / MCP，Shared 仅收录共享目录的 Skill。开关关闭后不做 Overview 未入库状态判断或自动入库，Edit 仍可主动发现。
- Shared 每次进入 Agents 页面轻量检测数量；New 提示受自动入库开关控制。开启时后台入库成功会更新 New，打开共享区加载 Overview，进入 Edit 重新校对。
- 轻量检测不做内容哈希比较。Shared New 是入口提醒，与单项 Not in Library 状态独立。
- Shared 未纳管差异资源默认保留、不加入 Lock；在选择器中显式选择 Library 后，按共用替换流程提交。
- 已纳管 Skill 使用 Lock 基线判断 Modified，允许使用共用移除／恢复规则；原生实体缺失但 Library 仍存在时，Edit 保留 Lock 选择。

## Overview 顺序与刷新

三个作用域使用 `configuration-overview.tsx`：先按 Lock 记录顺序显示已纳管资源，再按扫描返回顺序追加未纳管资源，不额外按名称排序。入库成功不会改变管理状态或移动条目。

自动入库共用 `project-auto-import.ts` 的任务去重、失败原因、开关取消和缓存；用户级原生路径由 Adapter 提供，共享来源单独提供仅 Skill 规则。Agent 卡片切换复用当前页面扫描缓存，重新进入 Agents 时重新检测；Shared Apply / 恢复后只作废共享入口缓存。

状态沿用 `Not in Library → Importing… → Added to Library`；失败显示 `Import failed` 及 Hover 原因，不提供 Retry。下次打开该入口清除成功标签。

## Shared 删除扩展

Apply 确认中存在移除时，检索 Adapter 用户级原生 Skill 目录的同名链接，只匹配指向待移除共享条目的链接。独立弹窗确认后，将批准清单传入同一执行流程；取消不执行，执行前再次校验，恢复不得扩大已批准范围。

自动入库只发布 Library 副本，不修改原生配置、原链接或 Lock；未增加自动纳管或 Library 全局删除。

## 回归检查

- 同一 Skill 在 Project / Agent / Shared 的状态、纳管、写入方式和链接提示一致。
- Claude / Codex 用户和项目 MCP 使用各自路径，移除保留无关配置。
- 用户级原生入库只在 Apply 执行；外部 Skill 链接的目标不被修改。
- MCP 与 Plugin 同文件变更同时校验，拒绝附带修改无关字段。
- 过期来源、越作用域路径、读取失败不能作为成功或空列表处理。
- Shared 轻量检测、独立删除确认、备份与恢复继续由原回归测试覆盖。

## Edit 展示顺序

Project、Agent 和 Shared skills 的资源预览统一调用 `configurationEditRows`：未纳管资源保留发现顺序并置前，其余资源保留选择顺序；已有 Lock 引用按还原顺序显示，新选资源追加。待移除的已有资源保留原位置，恢复时不跳位。该规则不改变左侧资源选择器排序及各作用域的 Plugin 特有展示。

## 链接目标展示

Project、Agent、Shared skills 的 Overview 与 Edit 共用最终目标解析，逐层解析软链接后再显示路径及判定图标颜色。最终目标位于 Library 时保持灰色，否则显示红色；Library 路径显示为 `~/.ageneat/library/...`。已纳管资源优先使用本次原生检查结果，不以 Lock 中的旧目标作为当前显示值。目标无法解析时按现有读取失败流程处理，不将中间链接冒充最终目标。解析不会重写软链接；原链接节点哈希及 Shared 删除时的直接指向匹配继续保留。

## 非技能目录

Project、Agent、Shared skills 的 Edit 检查统一跳过未纳管且缺少 `SKILL.md` 的目录（包括指向此类目录的软链接），不修改其内容或链接。已在 Lock 中登记的资源继续进行完整性校验；权限错误、失效链接及 `SKILL.md` 不是普通文件等异常不作为普通目录忽略。

## 卡片基础信息

- `EditResourcePreviewCard` 是唯一基础卡片；`OverviewResourcePreviewCard` 直接复用，仅追加 Status。页头、Information、只读正文、滚动和调宽样式全局共享，Overview 仅在弹出时优先选择左侧。
- `application/resource-preview.ts` 的 `createResourcePreviewLoader` 统一加载基础信息与正文，`resourcePreviewInformation` 统一生成字段。页面提供资源身份、读取来源和 Status，不为 Information 增加页面专属规则。
- 已入库资源按资源 ID 匹配，Plugin 按完整原生标识匹配；基础描述、版本、来源和统计使用 Library 元数据。实际配置路径放在 Status，原生正文仍通过受限读取获取，不以 Library 副本冒充现场内容。
- 原生 Instruction 是完整文件，不按文件名匹配 Library 指令模块；Tokens 根据读取的文件内容估算。未入库原生资源无权威元数据时，两种卡片统一隐藏未知属性，不使用某个页面单独补充的值。
- 重新触发卡片时刷新元数据；读取错误明确显示。Gallery 使用本地示例数据和同一基础字段生成函数，不访问真实 Library。
