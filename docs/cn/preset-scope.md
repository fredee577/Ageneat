# Preset 适用范围

Preset 不包含 Plugin 引用时为通用模板，保存为 `agentId: "all"`，空模板也适用。包含 Plugin 引用时必须指定真实 Agent，Plugin 身份必须与其匹配；缺失 Plugin 不会使预设变为通用。

`all` 仅属于 Preset 数据，不加入 Agent 或 Adapter 注册表。旧文件读取时按引用计算范围，不回写实体文件；用户保存时统一写入规范值。

Library、项目预设选择器和当前预设展示使用 All SVG。通用预设按当前目标 Agent 的 Adapter 准备资源和写入计划；用户级固定使用当前 Agent。跨 Agent 使用不改变预设内容，也不构成预设修改。添加或移除最后一个 Plugin 会改变保存范围。

应用前检查全部引用，缺失、不兼容或受保护资源会使整个准备操作失败，不静默部分应用。实际写入仍经过目标 Agent 的原有路径、基线和权限校验。
