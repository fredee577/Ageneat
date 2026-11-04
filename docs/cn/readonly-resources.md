# 只读资源范围

只读保护仅作用于 Agent 用户级 MCP 和 Plugin。Project、Shared 和 Skill 不套用用户级只读规则。

- Agent Overview 保留只读条目，灰色展示并标注 Read-only，允许查看详情。
- Plugin Switch 显示原生配置的启停状态并禁用；未知状态显示 Unknown。
- 只读 MCP 不参加 Auto import、Auto manage，不允许通过编辑流程修改；用户级 Plugin 不纳管。
- 写入端独立校验用户级受保护条目，Project 中同名条目正常处理。
- 打开 Agent Overview 时清理旧 Agent Lock 中受保护 MCP 的条目基线和归属，以及用户级 Plugin 引用；保留其他基线和原生配置。存在待恢复操作时暂不清理。
