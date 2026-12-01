# Library Skill 删除

归档只影响 Library 和 Choose Resource 的列表显示；删除则清理资源及已确认的配置引用。

## 删除范围

- Library 中的 Skill 本体。
- 所有可读取 Preset 中该 `resourceId` 的引用，保留 Preset 本身及其他资源。
- 已登记 Project、Agent 用户级、Shared 的 Lock 所记录的该 Skill Copy / Link，以及对应 Lock 资源和输出记录。
- Library 归档记录和固定列表中的该资源记录。

删除不计算 Modified，不比较 Copy 内容与 Lock / Library 基线。即使副本已经修改，确认后也会删除。未纳管的同名目录不属于可确认归属的删除范围，不会通过名称猜测删除；保留的未纳管副本仍可能在之后 Auto import 时重新入库。

## 预览与执行

弹窗先生成 Scope / Item / Path 三列清单，路径单行省略，悬停显示完整路径。Cancel 不修改文件；Archive 保留现有配置并隐藏 Library 记录；Delete 执行清单。

前端只发送资源 ID 和预览校验值。原生层重新枚举并验证清单、路径、Lock 输出模式及软链接目标；预览期间引用变化、存在待恢复配置操作、无法完整读取 Lock 时停止删除，允许刷新清单。写入路径和父目录仍使用独立路径校验，不因读取范围支持软链接而放宽删除权限。

## 中断恢复

执行前在 `~/.ageneat/tmp/skill-delete.json` 记录事务，待删实体重命名到各自父目录的临时隔离位置，随后更新 Preset / Lock 等元数据。软链接只移除链接本身，不跟随目标。

未提交事务在下一次读取 Library 或删除操作前恢复原文件及元数据；已提交事务仅继续清理隔离位置，不再删除原路径。该恢复用于异常中断，不提供用户撤销已完成删除的功能。

成功后刷新 Library 并失效资源发现、自动维护和 Modified 缓存，避免继续展示旧的引用状态。
