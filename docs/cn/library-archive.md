# Library 临时归档

归档记录保存于 `~/.ageneat/library/archive.json`，按资源 ID 记录 `archivedAt`（UTC 时间）。不写入资源正文、资源元数据或 Lock，不修改文件路径与内容哈希。恢复时删除对应记录。

归档支持 Skill、Instruction、Plugin、MCP、Preset、API Key，包括 readonly 资源。Rust 校验资源存在、存储路径及符号链接边界，使用写锁与原子替换保存记录。正常删除 Instruction、Preset、API Key 时清理对应归档记录。

完整 Library Catalog 保留归档资源，只在 Library 正常列表、Choose Resource 及快捷 Preset 候选列表过滤。既有配置、Preset 引用解析、资源发现、Auto import、Auto manage 和 Modified 校验继续使用完整目录；归档不等于资源不存在。

Library 左下角 Archive 入口复用 Shared Skills 入口样式，显示归档数量。归档列表按 Preset、Instruction、Skill、Plugin、MCP、API Key 分组，同类按归档时间倒序排列。名称前显示复用资源标签颜色的类型字母图标（P、I、S、P、M、A），右侧提供恢复按钮，不显示品牌 Logo、Tags 筛选、搜索或收藏按钮。详情保留原有展示，顶部按钮可归档或恢复；归档前确认，恢复直接执行。未保存的编辑继续使用现有离开确认。

归档确认弹窗左下角提供默认不勾选的“不再询问”。仅勾选并成功归档后，保存 `setting.json` 中的 `uiState.library.skipArchiveConfirmation`；取消或归档失败不保存。此偏好只跳过后续归档确认，不影响删除确认。
