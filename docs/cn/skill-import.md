# Skill 导入

## 模块边界

- `application/skill-import.ts` 管理一次导入任务、候选选择、批内重复、冲突改名、标签、逐项执行及取消清理，不引用 React、Adapter 或 Tauri。
- `app/skill-import-services.ts` 组装文件选择、原生拖放与 Rust 命令。
- `ui/features/skill-import` 负责弹窗展示与交互，复用 ActionDialog、CloseButton、Checkbox、TagPicker。Component Gallery 使用同一个组件与演示服务，不访问真实文件。
- Rust `runtime/skill_import.rs` 负责受限发现、ZIP 解压、快照、重新校验及 Library 原子发布。复用 Skill frontmatter、校验和、metrics、Library 读取及复制快照能力，不调用 Agent 整理流程。
- Rust `commands/github_skill_import.rs` 执行整仓库 Git 浅克隆、ZIP 备用下载、有限重试和字节进度，不执行下载内容。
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
- ZIP 不信任条目路径与声明大小，拒绝越界和重复条目；链接与特殊条目不落盘，仅阻止受影响的技能入库，并保留普通执行位。
- 技能内指向内部的软链接实体化；外部链接、环和特殊文件拒绝。扫描入口本身的软链接拒绝。
- Library 中先构造完整暂存包和元数据，再以不覆盖目标的原子移动发布。替换时校验扫描时的旧版本哈希，旧目录暂存为备份，发布失败恢复旧目录，成功后删除备份；若恢复失败则保留备份。失败清理当前发布暂存；原源文件始终保留。
- 取消会通知原生任务停止后续发现/执行，等待当前有限文件操作完成，再删除任务暂存。已导入资源保留；清理失败可再次尝试。

## 验证

application 测试覆盖批内重复、改名与标签、部分失败、晚到冲突、取消顺序及清理失败重试；Rust 测试覆盖复制入库、Library 重复、改名、ZIP 越界、内部/外部链接、暂存变更和取消。不再执行连通性预检；打开导入弹窗不发起网络探测。

## GitHub 导入

- 支持公开仓库根地址 `https://github.com/<owner>/<repo>`（可带 `.git`），获取默认分支最新版本；不支持私有仓库、分支/子目录 URL；不下载 LFS 实体或子模块，依赖它们的技能单独标记失败。
- Add 锁定 GitHub 模式，优先单分支、无标签、depth=1 浅克隆完整仓库。从本地 `.git/HEAD`、refs/packed-refs 读取实际提交 SHA，不调用 REST 提交、目录树或 Blob API。
- Git 不可用、下载失败或超时后，清理未完成的克隆，改从 `codeload.github.com/<owner>/<repo>/zip/HEAD` 下载 ZIP。ZIP 网络中断、超时或服务器 5xx 重试一次；403/429、404 直接停止。取消、磁盘错误、大小超限和内容校验失败不切换传输。
- Git 使用 `--depth 1 --single-branch --no-tags`，禁止交互、钩子和自动 LFS 下载；未安装 Git 自动使用 ZIP 备用下载。取消或超时终止 Git，Unix 同时终止进程组。
- 下载与克隆每次最多 180 秒；Git 连续 20 秒无输出且目录大小不变时终止进程并切换 ZIP。ZIP 压缩体和展开内容各最多 64 MiB、10,000 项；Git 下载目录也受 64 MiB 上限约束。沿用现有任务技能数量和暂存内容上限。
- 统一临时根路径 `~/.ageneat/tmp/skill-import/<任务 UUID>/github-<UUID>/`；ZIP 和 Git 使用独立文件/子目录。扫描后保留候选快照，移除原始下载目录；勾选其他候选不需要再次下载。
- 仓库级进度显示 Spinner 和 `Downloading 0.8 / 3.2 MB…`；服务未给总大小时只显示已下载量。Git 解析实际接收字节，不用对象数量伪造字节总量；切换 Git 重新计数。下载后显示 Extracting、Scanning。
- 扫描完成才展示真实技能名称、标签及冲突结果，列表不再有 Download 按钮。单个就绪技能默认勾选，多个不预选；用户点击 Import 才写入 Library。
- Component Gallery 用假下载进度与候选演示同一组件，地址含 `single` 演示单技能，其余演示多个技能，不访问网络或文件。
- 回归覆盖进度、单/多候选选择、下载失败重试、模式互斥、取消顺序、URL 和回退分类、Git 字节解析；手动测试 `live_repository_zip_and_clone` 下载到隔离系统临时目录，验证 ZIP 扫描和单提交浅克隆，不写用户 Library。

## 来源记录与 npx

- `source` 保留既有扫描字段，新增可选 `method`（local/github/npx）、`archivePath`、`sourceUrl`、`skillName` 和 `repository`。仓库对象包含 provider、url、path、已知 ref、已知 commitSha、verification。没有可靠证据时省略字段。
- 本地输入记录原始目录或 ZIP 路径，不记录中间解压目录；ZIP 记录 archivePath。只读解析有效 `.git/config`、HEAD、refs/packed-refs，Git 地址只接受无凭据 GitHub 地址。工作区可能有修改，因此只标记 detected。
- GitHub 浅克隆读取本地提交 SHA，成功确认时记录 verified；ZIP 备用路径省略 SHA、记录 detected，不用事后查询的最新版本代替实际版本。npx lock 提供仓库和技能路径但不提供提交 SHA，因此记录 detected 并省略 SHA。非 GitHub npx 来源记录 sourceUrl 和 skillName。
- 来源由原生任务持有，前端不能通过 commit 请求注入来源。只有成功入库才写入 meta；Replace 使用新来源整体替换旧来源。已有编辑与标签操作保留 meta 中的来源，不自动联网补写。
- Library 技能详情展示已知来源、地址、仓库内路径和短 SHA；完整 SHA 保存在 meta，版本旁区分 verified/detected。缺失来源的已有资源仍正常展示。
- npx 首版接受 `npx skills add <source> [--skill name ...]` 或直接来源地址；支持公开 GitHub 仓库（包括 owner/repo）和 open.feishu.cn HTTPS 入口。拒绝全局安装、Agent 目标覆盖、其他 flags、凭据 URL 和 shell 操作符。
- 固定 `skills@1.7.4`，应用构造参数数组，不运行 shell。指定 CLI 的 amp 共享目录目标与 copy 模式，使用隔离 cwd、HOME、XDG 配置、临时目录和 npm 缓存；Node/npx 必须已安装。禁用遥测和 npm 生命周期脚本，不执行技能内容。
- CLI 下载目录位于会话下的 npx-UUID，只收集其中 `.agents/skills`，重复做路径、链接、大小和内容校验；成功扫描后沿用统一候选流程。多技能不预选，只有显式 Import 写入 Library。
- npx 未提供可靠字节总量，显示 Spinner 和 Downloading via npx，之后 Scanning；不伪造百分比。支持取消、300 秒超时、暂存 512 MiB/50,000 项及日志 4 MiB 上限；失败日志保存在任务内 npx-error.log，清空任务时移除。
- `live_npx_sources` 手动验证多技能 GitHub 和飞书入口，全部使用隔离系统临时目录。更新检查、自动升级与回滚不属于本轮范围。

连通性预检及其展示已移除，GitHub/npx 仅在用户提交来源后联网。Git 和 ZIP 进度右侧显示实际字节增量的约 3 秒滑动平均下载速度（每 500ms 刷新，连续 3 秒无新增字节才显示零；首次收到字节前不显示速度），切换传输重新计量；npx 不提供可靠字节进度，不显示虚构速度。

## 候选隔离与重试

- 文件选择窗口关闭即释放选择状态；后续扫描可通过 Clear/关闭取消。
- 发现阶段的目录读取错误、外部链接等记录为单项错误，其他候选继续。LFS 与子模块校验按技能边界执行，不因无关目录阻断整仓库；ZIP 越界、损坏和整体资源超限仍停止该归档。
- 同源失败候选重新添加后使用新快照并保留标签。被去重、已在 Library、无效及被替换的旧候选，通过受限 UUID 清理命令释放暂存和来源记录；不影响仍可导入的候选。
