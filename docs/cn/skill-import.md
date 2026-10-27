# Skill 本地导入

## 模块边界

- `application/skill-import.ts` 管理一次导入任务、候选选择、批内重复、冲突改名、标签、逐项执行及取消清理，不引用 React、Adapter 或 Tauri。
- `app/skill-import-services.ts` 组装文件选择、原生拖放、Rust 命令与短时连接缓存。
- `ui/features/skill-import` 负责弹窗展示与交互，复用 ActionDialog、CloseButton、Checkbox、TagPicker。Component Gallery 使用同一个组件与演示服务，不访问真实文件。
- Rust `runtime/skill_import.rs` 负责受限发现、ZIP 解压、快照、重新校验及 Library 原子发布。复用 Skill frontmatter、校验和、metrics、Library 读取及复制快照能力，不调用 Agent 整理流程。
- 不修改用户原文件、Agent/Project/Shared skills 配置或 lock；不读取自动入库开关。

## 流程

打开弹窗 → 拖入/选择文件夹或 ZIP → 锁定 Local → 暂存与识别 → 勾选和设置标签 → Import → 逐项结果。

仅选择成功并提交路径才锁定 Local。取消文件选择不锁定。未选择的技能保留到清空/关闭任务时清理。

同批相同来源/内容不重复展示；相同内容不同来源标记重复。同名不同内容不自动覆盖，可改名或明确选择 Replace 后点击 Import 替换 Library 版本。仅批内同名而 Library 无对应资源时不提供 Replace。Library 重复与冲突在入库时再次检查。批次部分失败不回滚成功项，重试只执行仍选中的可导入项。

## 文件边界

- 暂存位置：`~/.ageneat/tmp/skill-import/<UUID>/`。
- 一个 Skill 由根目录 `SKILL.md` 确定，找到后不继续将内部附件识别为独立技能。
- 排除 `.git`、`node_modules`、`__MACOSX`、`.DS_Store`；不支持单独导入 `SKILL.md`。
- 单 Skill 快照 / 单 ZIP 展开最多 64 MiB、10,000 项；发现深度最多 32 层；单任务最多 200 个技能、256 MiB 暂存技能内容；单次最多 100 个输入路径。
- ZIP 不信任条目路径与声明大小，拒绝越界、重复条目和链接条目，并保留普通执行位。
- 技能内指向内部的软链接实体化；外部链接、环和特殊文件拒绝。扫描入口本身的软链接拒绝。
- Library 中先构造完整暂存包和元数据，再以不覆盖目标的原子移动发布。替换时校验扫描时的旧版本哈希，旧目录暂存为备份，发布失败恢复旧目录，成功后删除备份；若恢复失败则保留备份。失败清理当前发布暂存；原源文件始终保留。
- 取消会通知原生任务停止后续发现/执行，等待当前有限文件操作完成，再删除任务暂存。已导入资源保留；清理失败可再次尝试。

## 连接指示器

GitHub API、GitHub 文件端点、npm registry 分别检测。只访问固定 HTTPS 端点，单请求最多 5 秒；npx 同时检查当前应用环境能否定位 Node 和 npx。没有运行 skills 安装命令。

界面并行请求，结果缓存 5 分钟，手动重试绕过缓存；关闭弹窗发送取消请求。响应时间是预检请求延迟，不代表下载速度或某个仓库可用。网络下载与 npx 实际导入本轮未实现，输入及 Add 按钮禁用。

## 验证

application 测试覆盖批内重复、改名与标签、部分失败、晚到冲突、取消顺序及清理失败重试；Rust 测试覆盖复制入库、Library 重复、改名、ZIP 越界、内部/外部链接、暂存变更和取消。真实网络测试默认忽略，可手动执行 `live_import_connectivity`，断网返回连接失败属于预期结果。
