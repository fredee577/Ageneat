# Library MCP 删除

- 复用 Skill 的删除确认弹窗、三列清单、归档替代入口和事务恢复流程。
- 删除 Library 资源目录、Preset 中该资源的引用，以及 Agent／Project Lock 明确登记的 MCP 配置条目。
- 未纳管的同名 MCP 不自动删除；Readonly 在界面及执行端均禁止删除。
- 配置文件及其他字段保留；最后一个 MCP 移除后也保留空配置文件。
- 清理相应 Lock 引用、条目记录、归档记录和固定项，不删除 Preset 本身。
- 不比较 Modified；确认前读取配置快照，执行前检查快照是否仍一致。

## 分工

application/library-resource-delete.ts 接收受限配置快照，调用 Adapter 的 createProjectClearWrites 生成局部删除内容，复用 JSON／TOML 格式处理。配置正文和写入计划暂存在服务内部，不用于弹窗展示。

Rust 删除模块与 Skill 共用事务机制，独立验证 Agent 路径边界、Lock 条目归属、Readonly 策略、配置快照，以及写入前后的语义差异只能是目标 MCP 条目移除。清单校验通过后统一执行；失败或中断沿用原事务恢复规则。

## 验证

覆盖 Claude／Codex、用户级／项目级、保留其他字段与 MCP、空文件保留、未纳管条目不变、差异内容删除、Readonly 拦截、过期清单及越界修改拒绝、中断回滚，并运行原 Skill 删除回归。
