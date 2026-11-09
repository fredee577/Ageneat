# Plugin scan

## 范围与职责

Library 左下角的 Plugins scan 打开手动扫描弹窗。左侧显示已发现且 Adapter 支持插件的 Agent；选择范围后点击 Start scan，只执行 Plugin 类别扫描，不扫描其他资源。

application/plugin-scan.ts 复用 scanUserResourceStage、Adapter 原生标识及来源解析、readSourceSnapshots 和 importLibraryOnly。React 只维护选择、标签、弹窗及进度展示。入库只新增 Library 记录，不修改原生插件、用户级启用状态、项目配置、Preset 或 Lock。

## 结果与交互

- 表头：选择、Name、Fast tag、Agent、Status；表头固定，列表独立滚动。
- 按完整 Library 资源 ID 匹配并去重，不以插件显示名称判断。
- New 表示未入库，默认全部选中；没有 New 时不自动选择，Import 禁用。
- In library、Archived、Imported 不显示 checkbox；已归档资源不重复导入，也不取消归档。
- Imported 绿色显示；Import failed 保留选择，可重试。单项失败不阻断其他插件。
- 底部统计 selected、found、new；未成功入库的失败项仍计入 new。
- Readonly 可扫描、入库，名称后标注 Readonly；不开放标签编辑，沿用现有 Library 只读保护。
- 可写插件支持入库前标签选择。标签保存失败单独提示，已成功入库资源不会误报为入库失败。

## 新鲜度与安全

入库前重新读取 Library 和原生来源。原生标识发生变化时拒绝导入该项；已存在记录保持不变。实际写入复用 Rust 的来源快照、安全边界及禁止覆盖校验。

扫描和入库期间禁用重复操作；关闭按钮、遮罩点击和 Escape 共用关闭确认。有待处理结果或在途任务时提示，确认后停止后续项，等待当前调用完成再关闭；单个 Agent 扫描失败不影响其他 Agent 的结果。关闭弹窗只丢弃本轮选择，不影响已入库资源。
