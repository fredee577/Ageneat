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

## 失效插件发现

- 点击 Library 插件详情时复用本轮安装扫描；安装记录未匹配、来源目录明确不存在、同包缓存中没有其他版本，并确认原生配置也无该标识后，提示 Keep in Library / Remove。同一插件每次应用运行最多提示一次。
- 扫描失败、配置解析失败、跳过读取、目录权限异常或身份歧义不触发自动清理提示。Readonly 继续保留删除保护。
- Remove 使用既有删除清单和事务。确认后重新检查缺失条件；恢复安装或检查无法完成时关闭清理提示并重新加载详情，不执行删除。
- Plugin scan 对所选 Agent 的 Library 插件与当前有效安装结果进行比对，未匹配的记录显示 Unavailable（失效），不默认选中、不可入库，可选择批量移除；此状态只表示本轮未确认有效安装，不断言已卸载。扫描根目录不可用或读取存在跳过时，不以缺失推断失效。

## 扫描中的批量移除

- Unavailable 悬停提示 `No valid installation was found.`，Readonly 不提供移除选择。
- New／导入失败与 Unavailable 互斥选择；有选择后另一类复选框禁用，清空选择后恢复。全选只操作当前类型；无选择时优先 New，否则选择可移除的 Unavailable。
- Import 与红色 Remove 按当前选择类型切换，不同时执行。Remove 首先按 Agent 复用一次扫描复核缺失条件，跳过无法确认的项目。
- 弹窗按插件展示既有删除范围和三列清单；Keep in Library 不写入，Remove 确认后才执行。执行阶段再次按 Agent 扫描复核。
- 逐项复用 ResourceDeleteServices。因前项可能修改共同引用的 Preset，后项重新准备最新校验值；若新增影响项超出用户确认的清单，则跳过并保留。
- 成功项移出列表，失败项保留；同批单项失败不阻断后续已确认项目。
