# Preset 适用范围

Preset 不包含 Plugin 引用时为通用模板，保存为 `agentId: "all"`，空模板也适用。包含 Plugin 引用时必须指定真实 Agent，Plugin 身份必须与其匹配；缺失 Plugin 不会使预设变为通用。

`all` 仅属于 Preset 数据，不加入 Agent 或 Adapter 注册表。旧文件读取时按引用计算范围，不回写实体文件；用户保存时统一写入规范值。

Library、项目预设选择器和当前预设展示使用 All SVG。通用预设按当前目标 Agent 的 Adapter 准备资源和写入计划；用户级固定使用当前 Agent。跨 Agent 使用不改变预设内容，也不构成预设修改。添加或移除最后一个 Plugin 会改变保存范围。

应用前检查全部引用，缺失、不兼容或受保护资源会使整个准备操作失败，不静默部分应用。实际写入仍经过目标 Agent 的原有路径、基线和权限校验。

## 只读引用的应用与清理

应用预设按当前 Library 标记过滤只读引用；原预设保留，Edit 的选择差异仍显示 Modified。提示提供 Keep in preset / Remove from preset。前者不写入，后者仅删除当前只读引用，复用文件校验、事务和恢复机制，保留名称、备注、其他引用及顺序。全部只读时保留当前选择；缺失、不兼容与读取失败仍报错。清理后无 Plugin 时保存为 All agents。初始化与 Choose Resource 继续排除 readonly。

## 独立新建和编辑模式

Library 的 New Preset 和详情编辑入口复用 Edit 页面的选择器、预览组件及布局；Preset 模式只注入预设服务，不挂载项目扫描、写入或 lock 更新。左侧隐藏 Preset 分类，右侧不显示路径、Git 选项或项目状态。Plugin 适用范围由 Adapter 判断，无 Plugin 时为 All agents。

Save 更新原 ID，名称和 Note 可以同时修改；Save as 生成新的唯一 ID 并切换到新预设，原实体不变。两种操作都重新读取 Library 校验引用，更新保留文件 checksum 校验。只读引用不进入候选列表；已有引用可保留或在草稿中移除，新建和另存为不能带入只读引用。缺失引用显示明确条目，用户移除前不能保存。

`skillModes` 按资源 ID 保存 `copy` / `symlink`，只允许引用列表内的 Skill。未指定条目沿用当前写入偏好；应用预设时载入指定值。删除 Skill 及其预设引用时同步移除对应模式。
