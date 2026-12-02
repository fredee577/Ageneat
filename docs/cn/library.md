# Library 资源库

[English](../en/library.md) | 简体中文

Library 保存可复用资源。入库不会自动应用到 Agent 或项目。
配置与 Preset 应用见 [配置编辑](configuration.md)，后台维护见 [自动处理](automation.md)。

快速定位：[资源发现](#资源发现) · [导入](#skill-导入) · [MCP 工具目录](#mcp-连接与工具目录) · [归档](#归档) · [删除](#删除范围)

## 资源发现

| 类型 | 身份来源 |
| --- | --- |
| Skill | `resource-meta.json` 与可读取的 `SKILL.md` |
| MCP / Plugin | `resource-meta.json` |
| Instruction | Markdown 文件头的 `resourceId` |
| Preset | `presets/*.json` |
| API Key | 私有 Registry |

每次加载生成内存目录，不使用 `library/registry.json`。
搜索、筛选和界面重渲染不重新扫描。外部修改在下次加载时可见。
重复 ID 全部排除，不得当作新资源覆盖。无效资源按不可用反馈处理。
写入前独立核对，暂存完整后才发布；MCP / Plugin 最后发布元数据。
`.defaults-installed` 仅标记默认 Instruction 已安装，删除默认模块不会自动补回。

## 详情与编辑

| 类型 | 可维护内容 | 特殊边界 |
| --- | --- | --- |
| Instruction | 名称、Note、标签、正文 | 不自动重写已应用的原生文件 |
| Skill | 标签、创建副本 | 标签不改正文和内容哈希 |
| MCP | 名称、Note、标签、连接配置入口、工具清单 | Probe 不改原生配置 |
| Plugin | Library 信息、标签、安装文件树 | 文件树来自当前原生安装目录 |
| Preset | 名称、Note、资源组合与 Skill 方式 | 详见配置文档 |
| API Key | 名称、Note、密钥预览与复制 | 掩码不是加密 |

Instruction / Preset 使用 `note`。MCP 的来源描述 `description` 与用户 `note` 分开保存。
未知描述留空，不用备注填充。身份与类型不能从显示名称推导。

### Instruction

正文和标签独立保存，不覆盖对方草稿。切页或切资源时确认未保存正文。
编辑器不显示管理头部，写入保留身份与元信息。
Rust 检查完整文件哈希，外部变化时拒绝覆盖并保留草稿。
正文 Token 按 UTF-8 字节数除以 4 向上取整。

### Skill

标签来自 `resource-meta.json.tags`，显式空数组表示无标签；缺省读取原 `SKILL.md` 标签。
名称、描述与 Preload 从原生 `SKILL.md` 读取，缺失描述不回退旧元数据。
重新打开详情刷新原生描述与正文统计；包大小和附件数量仍使用缓存指标。
当前仅解析单行描述，不把多行 YAML 标记当成描述文本。

### 创建 Skill 副本

- Skill 详情的 `Create new copy` 打开命名弹窗，默认使用原名加 `-02`，目录已收录重名时递增序号；名称使用小写 kebab-case，最多 128 个字符。
- 复制完整内容，仅替换 `SKILL.md` 顶部元数据中的 `name`；新目录、资源 ID 和入库元数据同步生成，重新计算校验值及大小。正文、脚本、附件和原资源不变，不生成 Lock 或项目分配。
- 复制在 application 发起，Rust 在写入锁内独立校验资源类型、保护策略、路径和目标冲突。临时目录完成后再发布，失败清理临时内容并在弹窗显示原因。
- 包内软链接实体化为独立内容，越界链接及循环链接拒绝复制；单次最多 64 MB、10,000 个条目、64 层目录。发布前复核源内容，变化则中止，不覆盖已有目标。

### Plugin 安装目录

Plugin 显示实际 Agent 安装路径、名称、描述、标签及文件树，不显示 Skill 指标。打开详情时读取 Library 插件标识，复用对应 Adapter 的插件扫描与解释流程，按标识解析当前安装目录；不采用入库时的旧来源路径。未安装、路径不唯一或目录不可读时显示目录不可用，可重试，不回退到 Library 文件树。

名称、描述和标签来自 Library，标签保存不修改 Agent。Rust 按 Adapter 声明的插件目录边界校验真实路径，并限制遍历深度与数量；树内软链接仅列出，不递归。路径按钮定位实际安装目录。

## 标签、置顶与使用位置

标签用于分类，不移动实体路径。可选标签来自当前 Library。
置顶只记录 `uiState.library.pinnedResourceIds`，不改资源或 Lock。
先筛选，再将匹配的置顶项排到前面，组内保持原序。
Choose Resource 共用置顶设置；取消配置不会撤销已保存的置顶。
暂时读取不到的资源不自动移除置顶，删除成功时清理相关记录。

### 使用位置统计

`application/resource-usage.ts` 按 `resourceId` 返回 `byResourceId` 索引。

| 类型 | 统计依据 | 不代表什么 |
| --- | --- | --- |
| Skill / MCP | 用户级、项目级及 Shared 对应 Lock 引用 | 不核对实体存在或内容一致 |
| Plugin | 用户原生配置与已登记项目的显式条目 | 不代表启用、继承、安装或实际加载 |
| Instruction / Preset | 不提供使用数量 | 未统计不能显示为“未使用” |

- Skill 写入模式与目标来自 Lock。自动入库但未纳管的资源不计入。
- Plugin 按 Agent 与完整 identifier 匹配，包含禁用及未知状态条目。
- 项目来源为 `projects/<id>/project.json`，不要求 Lock；不搜索未登记项目或读取会话。
- 读取失败、解析异常或模式未知时返回 `issues` 与 `incomplete`，保留可用结果。
- 按作用域、Agent、根路径去重，不写入或改动 Lock。
- 进入 Library 读取一次。切换资源复用；重载或重新进入时更新，不保存磁盘索引。

## Skill 导入

本地文件夹 / ZIP、GitHub、npx 来源共用候选与发布流程。
选择来源 → 暂存与识别 → 选择、命名、标签 → Import → 逐项结果。
取消文件选择不锁定模式。只有点击 Import 才写入 Library。

- 同来源同内容去重。相同内容不同来源标记重复。
- 同名不同内容不自动覆盖，可改名或显式 Replace。
- 仅批内重名不提供 Replace。发布前重新核对 Library 与源快照。
- 单个就绪候选默认选中，多个不预选。部分失败保留成功项，重试只处理可导入项。
- 不修改原始输入、Agent / Project / Shared 配置或 Lock，不依赖自动入库开关。

### 文件与暂存边界

- 暂存位置：`~/.ageneat/tmp/skill-import/<UUID>/`。
- 一个 Skill 由根目录 `SKILL.md` 确定，找到后不继续将内部附件识别为独立技能。
- 排除 `.git`、`node_modules`、`__MACOSX`、`.DS_Store`；不支持单独导入 `SKILL.md`。
- 单 Skill 快照 / 单 ZIP 展开最多 64 MiB、10,000 项；发现深度最多 32 层；单任务最多 200 个技能、256 MiB 暂存技能内容；单次最多 100 个输入路径。
- ZIP 不信任条目路径与声明大小，拒绝越界和重复条目；链接与特殊条目不落盘，仅阻止受影响的技能入库，并保留普通执行位。
- 技能内指向内部的软链接实体化；外部链接、环和特殊文件拒绝。扫描入口本身的软链接拒绝。
- Library 中先构造完整暂存包和元数据，再以不覆盖目标的原子移动发布。替换时校验扫描时的旧版本哈希，旧目录暂存为备份，发布失败恢复旧目录，成功后删除备份；若恢复失败则保留备份。失败清理当前发布暂存；原源文件始终保留。
- 取消会通知原生任务停止后续发现/执行，等待当前有限文件操作完成，再删除任务暂存。已导入资源保留；清理失败可再次尝试。

### GitHub 来源

- 支持公开仓库根地址 `https://github.com/<owner>/<repo>`（可带 `.git`），获取默认分支最新版本；不支持私有仓库、分支/子目录 URL；不下载 LFS 实体或子模块，依赖它们的技能单独标记失败。
- Add 锁定 GitHub 模式，优先单分支、无标签、depth=1 浅克隆完整仓库。从本地 `.git/HEAD`、refs/packed-refs 读取实际提交 SHA，不调用 REST 提交、目录树或 Blob API。
- Git 不可用、下载失败或超时后，清理未完成的克隆，改从 `codeload.github.com/<owner>/<repo>/zip/HEAD` 下载 ZIP。ZIP 网络中断、超时或服务器 5xx 重试一次；403/429、404 直接停止。取消、磁盘错误、大小超限和内容校验失败不切换传输。
- Git 使用 `--depth 1 --single-branch --no-tags`，禁止交互、钩子和自动 LFS 下载；未安装 Git 自动使用 ZIP 备用下载。取消或超时终止 Git，Unix 同时终止进程组。
- 下载与克隆每次最多 180 秒；Git 连续 20 秒无输出且目录大小不变时终止进程并切换 ZIP。ZIP 压缩体和展开内容各最多 64 MiB、10,000 项；Git 下载目录也受 64 MiB 上限约束。沿用现有任务技能数量和暂存内容上限。
- 统一临时根路径 `~/.ageneat/tmp/skill-import/<任务 UUID>/github-<UUID>/`；ZIP 和 Git 使用独立文件/子目录。扫描后保留候选快照，移除原始下载目录；勾选其他候选不需要再次下载。
- 仓库级进度显示 Spinner 和 `Downloading 0.8 / 3.2 MB…`；服务未给总大小时只显示已下载量。Git 解析实际接收字节，不用对象数量伪造字节总量；切换 Git 重新计数。下载后显示 Extracting、Scanning。
- 扫描完成才展示真实技能名称、标签及冲突结果，列表不再有 Download 按钮。单个就绪技能默认勾选，多个不预选；用户点击 Import 才写入 Library。
- Component Gallery 用假下载进度与候选演示同一组件，地址含 `single` 演示单技能，其余演示多个技能，不访问网络或文件。

### 来源记录与 npx

- `source` 保留既有扫描字段，新增可选 `method`（local/github/npx）、`archivePath`、`sourceUrl`、`skillName` 和 `repository`。仓库对象包含 provider、url、path、已知 ref、已知 commitSha、verification。没有可靠证据时省略字段。
- 本地输入记录原始目录或 ZIP 路径，不记录中间解压目录；ZIP 记录 archivePath。只读解析有效 `.git/config`、HEAD、refs/packed-refs，Git 地址只接受无凭据 GitHub 地址。工作区可能有修改，因此只标记 detected。
- GitHub 浅克隆读取本地提交 SHA，成功确认时记录 verified；ZIP 备用路径省略 SHA、记录 detected，不用事后查询的最新版本代替实际版本。npx lock 提供仓库和技能路径但不提供提交 SHA，因此记录 detected 并省略 SHA。非 GitHub npx 来源记录 sourceUrl 和 skillName。
- 来源由原生任务持有，前端不能通过 commit 请求注入来源。只有成功入库才写入 meta；Replace 使用新来源整体替换旧来源。已有编辑与标签操作保留 meta 中的来源，不自动联网补写。
- Library 技能详情展示已知来源、地址、仓库内路径和短 SHA；完整 SHA 保存在 meta，版本旁区分 verified/detected。缺失来源的已有资源仍正常展示。
- npx 首版接受 `npx skills add <source> [--skill name ...]` 或直接来源地址；支持公开 GitHub 仓库（包括 owner/repo）和 open.feishu.cn HTTPS 入口。拒绝全局安装、Agent 目标覆盖、其他 flags、凭据 URL 和 shell 操作符。
- 固定 `skills@1.7.4`，应用构造参数数组，不运行 shell。指定 CLI 的 amp 共享目录目标与 copy 模式，使用隔离 cwd、HOME、XDG 配置、临时目录和 npm 缓存；Node/npx 必须已安装。禁用遥测和 npm 生命周期脚本，不执行技能内容。
- CLI 下载目录位于会话下的 npx-UUID，只收集其中 `.agents/skills`，重复做路径、链接、大小和内容校验；成功扫描后沿用统一候选流程。多技能不预选，只有显式 Import 写入 Library。
- npx 未提供可靠字节总量，显示 Spinner 和 Downloading via npx，之后 Scanning；不伪造百分比。支持取消、300 秒超时、暂存 512 MiB/50,000 项及日志 4 MiB 上限；失败日志保存在任务内 npx-error.log，清空任务时移除。

GitHub/npx 仅在用户提交来源后联网，不在打开弹窗时探测。Git 和 ZIP 进度右侧显示实际字节增量的约 3 秒滑动平均下载速度（每 500ms 刷新，连续 3 秒无新增字节才显示零；首次收到字节前不显示速度），切换传输重新计量；npx 不提供可靠字节进度，不显示虚构速度。

### 候选隔离与重试

- 文件选择窗口关闭即释放选择状态；后续扫描可通过 Clear/关闭取消。
- 发现阶段的目录读取错误、外部链接等记录为单项错误，其他候选继续。LFS 与子模块校验按技能边界执行，不因无关目录阻断整仓库；ZIP 越界、损坏和整体资源超限仍停止该归档。
- 同源失败候选重新添加后使用新快照并保留标签。被去重、已在 Library、无效及被替换的旧候选，通过受限 UUID 清理命令释放暂存和来源记录；不影响仍可导入的候选。

实现由 `application/skill-import.ts` 编排，`app/skill-import-services.ts` 组装。
Rust 执行受限发现、下载、快照与原子发布，不执行 Skill 内容。

## Plugin 扫描

只扫描所选且支持 Plugin 的 Agent，不修改安装目录、启用状态、配置或 Lock。
按完整资源 ID 去重，导入前重新核对 Library 和原生身份。

| 状态 | 处理 |
| --- | --- |
| New | 默认选中，可导入 |
| In library / Archived / Imported | 不重复导入，不取消归档 |
| Import failed | 保留选择，可重试 |
| Unavailable | 未确认有效安装，可选择移除，不等于已卸载 |

初始化整理与扫描共用 Plugin 入库模块。入库只写 Library，不修改原生启用状态。
初始化流程入库后，按计划单独执行用户级禁用；扫描和仅入库调用不执行启停。
新资源自动添加 Adapter ID 标签，与所选标签合并去重，一次保存。
已有资源更新保留用户标签、备注和创建时间，不强制补回已移除的来源标签。
扫描仍跳过已入库或归档资源；初始化按计划更新定义。底层区分新增、更新、无变化和失败。
只读项可扫描入库并获得来源标签，不开放用户标签编辑。
Plugin 自动导入尚未接入；后续可复用仅入库接口，无需调用整理或启停。
单个 Agent 或单项失败不阻断其他项。
关闭时若有在途任务或待处理结果，确认后停止后续项，等待当前调用安全结束。

### 失效检查

- 点击 Library 插件详情时复用本轮安装扫描；安装记录未匹配、来源目录明确不存在、同包缓存中没有其他版本，并确认原生配置也无该标识后，提示 Keep in Library / Remove。同一插件每次应用运行最多提示一次。
- 扫描失败、配置解析失败、跳过读取、目录权限异常或身份歧义不触发自动清理提示。Readonly 不自动触发缺失提示，用户可在详情页主动删除。
- Remove 使用既有删除清单和事务。确认后重新检查缺失条件；恢复安装或检查无法完成时关闭清理提示并重新加载详情，不执行删除。
- Plugin scan 对所选 Agent 的 Library 插件与当前有效安装结果进行比对，未匹配的记录显示 Unavailable（失效），不默认选中、不可入库，可选择批量移除；此状态只表示本轮未确认有效安装，不断言已卸载。扫描根目录不可用或读取存在跳过时，不以缺失推断失效。

### 批量移除

- Unavailable 悬停提示 `No valid installation was found.`，Readonly 不提供移除选择。
- New／导入失败与 Unavailable 互斥选择；有选择后另一类复选框禁用，清空选择后恢复。全选只操作当前类型；无选择时优先 New，否则选择可移除的 Unavailable。
- Import 与红色 Remove 按当前选择类型切换，不同时执行。Remove 首先按 Agent 复用一次扫描复核缺失条件，跳过无法确认的项目。
- 弹窗按插件展示既有删除范围和三列清单；Keep in Library 不写入，Remove 确认后才执行。执行阶段再次按 Agent 扫描复核。
- 逐项复用 ResourceDeleteServices。因前项可能修改共同引用的 Preset，后项重新准备最新校验值；若新增影响项超出用户确认的清单，则跳过并保留。
- 成功项移出列表，失败项保留；同批单项失败不阻断后续已确认项目。

## API Key 添加

首页与 Library 共用 Add API key。套餐和地区有单个值时也显示。
切换服务清空密钥和模型，避免凭据混用。

Fetch 是独立可选操作。失败或空列表仍可保存，关闭或更换输入后忽略旧结果。
列表只供本次预览，不保证权限、余额或全部能力可用，不持久化账号模型清单。
密钥存储、Service 关系和 Agent 配置见 [API 服务与模型](api-providers-and-models.md)。
名称与 Note 独立编辑，失败保留输入；修改不更换记录 ID、密钥或 Service。

## MCP 连接与工具目录

Probe 只握手和读取清单，不调用工具，不读取 Prompt 内容或 Resource 正文。
Library 的 Get tools 只获取 tools，分页不完整或失败不保存部分清单。

### 连接规则

- `type: stdio`：使用 `command`、`args`、`env`；继承应用进程环境，覆盖传入环境变量，不使用 shell 拼接命令。
- `type: http` 或省略类型并提供 `url`：优先 Streamable HTTP；只有 HTTP 404/405/415 或不支持的响应媒体类型，才尝试同一地址的旧 HTTP/SSE。
- `type: streamableHttp`：仅新版 HTTP，不回退。
- `type: sse`：直接连接旧 HTTP/SSE。
- 未声明类型且只有 `command` 时使用 stdio；命令、URL 同时存在或类型与字段冲突，返回 `invalidConfig`。
- HTTP 仅支持 http/https，认证通过 `headers` 提供；不启动 OAuth 登录流程。不跟随重定向，不将认证头转发到其他来源。旧 SSE 的消息地址必须与连接地址同源。
- HTTP 401/403 直接返回认证失败，不回退、不自动重试。
- Library 的 Get tools 使用 `run(config, ['tools'], true)` 开启匿名目录读取：仅 HTTP／SSE 中 `Authorization`、`X-API-Key`、`API-Key`（忽略大小写）引用缺失环境变量时，临时省略对应请求头。
  原配置不变，凭证完整时不增加请求。
  URL、其他请求头及 stdio 参数仍严格校验。
  默认 Probe 不开启此策略。
- 匿名读取成功仅代表目录可获取，不代表认证通过或工具可执行；成功清单仍由现有保存流程写入 `catalog.json`。
- 握手请求使用协议 `2025-03-26`；接受 `2024-11-05`、`2025-03-26`、`2025-06-18`、`2025-11-25` 的服务端协商结果，其他版本返回 `unsupportedProtocol`。
- Streamable HTTP 支持 JSON 和 SSE 响应，保留会话标识，并发送协商后的协议版本。关闭时尝试 DELETE 会话；服务端不支持 DELETE 不影响检查结果。

### 清单结果

| 类型 | MCP 方法 | 支持判断 |
| --- | --- | --- |
| tools | tools/list | capabilities.tools |
| prompts | prompts/list | capabilities.prompts |
| resources | resources/list | capabilities.resources |
| resourceTemplates | resources/templates/list | capabilities.resources |

结果保留服务端原始条目字段，包括说明、输入结构、URI 等，不压缩为仅名称。每类清单分别记录状态、条目、耗时和安全错误码。

- `success`：成功，包括空列表。
- `unsupported`：未声明能力，或服务端返回方法不存在。
- `failed`：读取失败，尚未获得条目。
- `incomplete`：已获得部分条目，但后续页失败、重复 cursor 或达到限制。

整轮只握手一次，同类清单去重后请求；每类失败不影响继续检查其他类型。关闭入口通信失败时保留原结果，并附加 `cleanupError`。

### 限制与清理

- 建立连接超时 10 秒；握手（初始化及通知）总计 30 秒；单页清单请求 20 秒，单类清单总计 30 秒，最多 20 页、10,000 条、8 MiB JSON 条目。
- 单条 stdio/HTTP JSON 消息或 SSE 数据缓冲最多 4 MiB。
- 未关闭会话在建立 180 秒后开始自动回收；若正在读取，等待该次有界读取结束。正常调用应使用 `finally` 主动关闭。
- stdio 在 Unix 上创建独立进程组，关闭时结束该组并回收子进程；Windows 当前关闭直接启动的子进程。
- 不调用 Tools、不获取 Prompt 内容、不读取 Resource 正文。仅响应服务端 ping，其他服务端请求返回不支持。
- 不记录命令、密钥、环境变量、认证头、stderr 或原始错误正文。错误只返回已知代码和可选 HTTP 状态。
- 启动 stdio 会实际执行配置中的程序；程序自身可能下载依赖或产生其他行为。本模块不会因此声称测试完全无副作用。
- 不执行自动重连、后台能力订阅、采样、OAuth 或 Agent 实际使用验证。

### 清单存储

- Configuration 上方显示 Components；未获取时提供 Get tools，成功后显示 `tools × N`，成功的空清单显示 `tools × 0`。
- `createMcpLibraryServices.fetchTools` 通过 Probe 的匿名目录策略读取 tools；只列出工具，不调用工具，不读取其他清单。分页未完成或失败不保存部分结果。
- `save_library_mcp_tools` 独立校验资源路径和元数据校验值，原子写入资源目录下的 `catalog.json`。沿用顶层 `tools` 数组，仅保存名称、说明，新增 `fetchedAt`、`connectionChecksum`，保留其他清单字段。
- 尚未获取的旧空数组没有 `fetchedAt`，不视为成功结果。连接配置指纹不匹配时不展示旧数量；修改备注和标签不会让清单失效。
- Readonly MCP 也允许维护这份 Library 探测记录，不修改原生配置。
- 401 提示检查认证凭证，403 提示检查权限；超时单独提示请求超时，连接失败及进程启动失败提示连接问题；其他错误和保存失败分别提示，不回传服务端原始敏感错误。

### 环境变量

- Probe 在 Rust 内将 command、args、env 值、url、headers 值中的 `${NAME}` 展开为当前 Ageneat 进程的环境变量。
- 缺失变量返回 `missingEnvironmentVariable`，不发送字面占位符、不启动连接。
- 解析不递归、不运行 shell，不自动读取 `.env` 或 shell 配置。
- 桌面启动的进程不保证继承终端中临时设置的变量。
- 展开后的凭证不会写入 catalog 或替换资源原配置。

### 工具 Token

- Get tools 按每个完整工具对象（包含 inputSchema 等字段）紧凑 JSON 的 UTF-8 字节数计算 `sizeBytes`，与名称、描述一起写入 `catalog.json`。
- 工具弹窗复用 `estimateTokensFromBytes`，按完整定义字节数除以 4 向上取整，显示 `≈ N tokens`。
- 这是通用估算，不是特定模型 tokenizer 的精确计数，也不只计算描述。
- 旧清单缺少该字段时重新获取，不估算旧数据大小。

实现入口：`application/mcp-probe.ts`、`runtime/mcp_probe.rs`。
`run` 一次完成并清理；分步 `connect/list/close` 必须在 finally 中关闭。
服务对象可使用单服务的 `mcpServers` / `servers` 包装，多服务及混合表达拒绝。

## 归档

归档支持全部资源类型，包括只读资源。记录写入 `library/archive.json`，不改变实体与 Lock。
正常 Library、Choose Resource 和快捷 Preset 隐藏归档项；已有配置、引用解析与自动处理仍使用完整目录。

Archive 入口按类型分组，同类按归档时间倒序。恢复只删除归档记录。
归档前确认，恢复直接执行。未保存编辑仍先确认。
“不再询问”仅在勾选且归档成功后保存，不影响删除确认。

## 删除范围

删除前列出 Scope / Item / Path 清单，执行前重新核对。引用或文件变化时停止。
Instruction 删除需先确认未保存正文，并列出受影响的 Preset；空 Preset 也保留。
Instruction 删除事务在下次读取 Library 或操作 Preset 时继续恢复。
删除不按 Modified 自动保护已修改副本，确认范围以清单为准。

| 类型 | 删除内容 | 保留内容 |
| --- | --- | --- |
| Instruction | Library 文件及 Preset 模块引用，重排剩余顺序 | 已写入的原生提示词、Preset 本身 |
| Skill | Library 本体、Preset 引用、Lock 明确管理的 Copy / Link 与记录 | 未纳管同名资源、外部链接目标 |
| MCP | Library 记录、Preset 引用、Lock 明确登记的原生条目 | 未纳管条目、其他字段、配置文件 |
| Plugin | Library 记录、Preset 引用、已登记项目内同 Agent 原生条目及 Lock 引用 | 安装目录、用户级配置与启停状态 |
| 只读 MCP / Plugin | 仅 Library 记录及归档、置顶记录 | 原生资源、Preset 引用、Lock |
| API Key | Registry 记录及对应归档信息 | 已配置到原生文件的密钥 |

Plugin 即使项目没有 Lock，也按完整原生标识检查已登记项目的配置。
MCP 最后一个条目删除后仍保留空配置文件。
删除成功清理相应归档与置顶记录，并使相关发现缓存失效。

Skill / MCP / Plugin 采用可恢复事务。未提交恢复，已提交继续清理；不提供成功删除的撤销。
Instruction 使用自己的持久日志继续完成。外部变化时停止恢复，不盲目覆盖。

## 自动入库忽略

- Skill、MCP、Plugin 删除弹窗左下角提供 `Skip future auto-imports`。仅 Readonly MCP／Plugin 默认勾选；其余默认不勾选，均可手动修改。
- 忽略记录保存在 `~/.ageneat/setting.json` 的 `autoImportIgnoredResources` 字符串数组中，以实际 Library 资源 ID 精确匹配。
  Skill 为 `skill/<name>`，MCP 为 `mcp/<规范化名称>`。
  Plugin 由 Adapter 生成，例如 Codex 按完整 identifier、Claude 按插件名称生成 Agent 内 ID。
- 勾选确认删除时添加记录，未勾选确认删除时清除同 ID 记录；取消、归档均不修改。设置与删除共用事务和恢复日志。
- Auto import 在入库前过滤，Rust 写入入口再次检查，覆盖 Project、Agent、Shared 现有自动入库范围；不影响轻量发现、Overview 展示和原生使用。
- 当前 Plugin 没有日常自动入库流程，只记录忽略偏好，不新增自动导入。手动 Plugin scan 仍显示 New 并允许导入。
- 手动 Skill Import、Add MCP、Library-only 导入成功后清除同 ID 忽略记录。初始化整理不属于日常 Auto import，不受此忽略项限制。

## 写入校验

应用层通过 Adapter 生成有限配置变更。Rust 校验路径、身份、只读范围、快照与引用集合。
共享配置只允许目标条目变化。链接删除只移除节点。
完整规则见 [存储与安全](storage-and-safety.md)。
