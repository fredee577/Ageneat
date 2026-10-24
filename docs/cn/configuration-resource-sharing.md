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
- Agent 在进入 Edit 时发现原生 Skill / MCP；保留或移除沿用 Project 规则。未新增用户级后台自动入库。
- Shared 每次进入 Agents 页面轻量检测数量与 New；打开共享区加载 Overview，进入 Edit 重新校对。
- 轻量检测不做内容哈希比较。Shared New 是入口提醒，与单项 Not in Library 状态独立。
- Shared 未纳管差异资源默认保留、不加入 Lock；在选择器中显式选择 Library 后，按共用替换流程提交。
- 已纳管 Skill 使用 Lock 基线判断 Modified，允许使用共用移除／恢复规则；原生实体缺失但 Library 仍存在时，Edit 保留 Lock 选择。

## Shared 删除扩展

Apply 确认中存在移除时，检索 Adapter 用户级原生 Skill 目录的同名链接，只匹配指向待移除共享条目的链接。独立弹窗确认后，将批准清单传入同一执行流程；取消不执行，执行前再次校验，恢复不得扩大已批准范围。

本次未增加自动纳管、用户级后台自动入库或 Library 全局删除。

## 回归检查

- 同一 Skill 在 Project / Agent / Shared 的状态、纳管、写入方式和链接提示一致。
- Claude / Codex 用户和项目 MCP 使用各自路径，移除保留无关配置。
- 用户级原生入库只在 Apply 执行；外部 Skill 链接的目标不被修改。
- MCP 与 Plugin 同文件变更同时校验，拒绝附带修改无关字段。
- 过期来源、越作用域路径、读取失败不能作为成功或空列表处理。
- Shared 轻量检测、独立删除确认、备份与恢复继续由原回归测试覆盖。
