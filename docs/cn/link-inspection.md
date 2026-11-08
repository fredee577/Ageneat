# 共用链接检查

本模块用于集中维护和定位节点读取问题，不改变链接业务规则。实现位于 `src-tauri/src/runtime/link_inspection.rs`。

## 检查职责

- `inspect_node`：使用不跟随末级链接的节点检查，区分文件、目录、软链接及其他节点；父目录经过链接不代表末级节点也是链接。
- `raw_target`：读取链接保存的原始路径文本，不解析最终位置；失效链接仍可读取原始目标。
- `resolved_target` / `resolve_target`：解析最终位置，可按需用于链接或普通路径。
- 保留标准 I/O 错误及底层错误码，不引入新错误分类、UI 提示、自动重试或阻断条件。缺失、循环、不可读等情况仍由原调用方决定跳过或报错。

节点检查与目标读取分开调用，不因只需要原始链接而强制解析最终目标。不持久化检查结果、不增加跨页面缓存、不计算内容哈希。执行前的重新检查继续保留。

本轮不增加未被业务使用的直接目标字段，也不改变任何现有 `target` 字段含义。原始文本与最终目标明确分开；直接目标归一化和判断规则留待后续单独实施。

## 首批八个接入点

| 节点 | 位置 | 保留规则 |
| --- | --- | --- |
| 日常轻量发现 | `project_resource_discovery::scan_mode` | 范围、异常过滤、最终位置去重不变 |
| 通用 Skill 文件检查 | `project::skill_file` | 路径校验、节点哈希、目标含义不变 |
| 父目录链接的只读检查 | `project_skill_read::file` | 不把普通子目录标记为链接 |
| 完整检查的 Library 关系 | `project_existing::inspect_filtered` | 仍按最终位置判断，复用已取得的实体位置 |
| Skill 正文预览 | `project_preview::read` | 读取最终目录，返回最终目标 |
| Auto relink 候选复核 | `project_auto_relink::apply` | 最终位置已经是 Library 时仍跳过 |
| Auto relink 结果采集 | `project_auto_relink::changed` | 原始文本、最终位置及 Library 相对目标的返回格式不变 |
| Auto relink 恢复检查 | `project_auto_relink::recover` 使用的 `raw_link` | 事务步骤和校验门槛不变 |

`resolved_skill_target` 保留原接口，底层解析委托共用模块；Library 相对路径转换留在原业务层的 `skill_target_label`，共用模块不认识 Library 或 Agent。

## 保持独立

初始化、导入、备份、其他恢复和删除流程不进行接入改造。路径授权、只读策略、哈希计算和事务执行仍由原模块负责。图标、Edit Apply、Auto manage、Modified 和 Auto relink 判断标准及 Lock 格式不变。

同一个扫描中的最终路径可以复用；不同检查阶段尤其执行前的复核不能使用历史结果代替。

## 回归验证

- 基础节点、缺失节点、原生错误码、绝对／相对链接、多级链接、父目录链接、失效和循环链接。
- Project／Agent／Shared 中，间接指向 Library 的链接仍返回最终目标；发现结果同时保留原始链接文本。
- 间接指向 Library 的链接仍被 Auto relink 跳过，仍可按现有规则纳管；预览仍展示最终目标。
- 原有父目录写入限制、失效链接过滤和 Auto relink 中断恢复测试继续通过。
