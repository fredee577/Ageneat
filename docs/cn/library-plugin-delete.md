# Library Plugin 删除

- 复用 Skill／MCP 的删除弹窗、预览校验、Adapter 局部配置删除及事务恢复。
- 删除 Library 插件记录目录、Preset 中对应引用、已登记项目中同一 Agent 的原生插件配置条目，以及 Project Lock 中对应引用和条目记录。
- 使用 Library 元数据中的完整原生 identifier 匹配项目配置，不以显示名称匹配。项目没有 Lock 时仍检查实际配置。
- 不删除原生插件安装目录，不修改用户级配置及用户级开关。Readonly 在界面及执行端均禁止删除。
- 不比较 Modified；执行前重新生成清单、验证配置快照，独立校验配置变化仅为移除目标条目，保留其他字段及配置文件。
- 清理归档和固定记录；Preset 本身保留。日常 Auto import 不导入 Plugin；重新初始化仍可能重新入库。

## 提示规则

弹窗列表固定说明删除 Library 插件信息。项目配置及 Preset 引用说明仅在清单包含对应条目时显示，Preset 说明动态使用插件名称。不显示不可撤销及项目级写入限制提示。

下方展示三列删除清单，底部合并说明插件仍保持安装及原生 Agent 卸载方式；按钮为 Cancel、Archive、Delete。Archive 仅执行已有归档流程。

## 分工与验证

使用既有路径规则读取项目原生配置，application 调用 Adapter 生成 JSON／TOML 局部删除，Rust 独立验证路径、Readonly、快照及语义变化并执行事务。

回归覆盖 Claude／Codex、有无 Project Lock、保留用户级配置与原生插件、保留其他字段和条目、清理预设及 Lock、Readonly 拒绝、过期清单、越界修改和中断回滚。
