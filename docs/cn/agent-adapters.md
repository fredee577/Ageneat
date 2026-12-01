# Agent Adapter 开发指南

[English](../en/agent-adapters.md) | 简体中文

新增 Agent 从这里开始。Adapter 解释原生规则，通用流程不按 Agent 名称分支。

快速定位：[接入步骤](#新-agent-接入步骤) · [接入清单](#接入清单) · [Instruction](#instruction-文件类型) · [Plugin 验证](#plugin-可用性验证) · [会话](#项目与会话)

## 职责与维护位置

| 位置 | 内容 |
| --- | --- |
| `src/adapters/agent-discovery.json` | 安装候选、CLI 命令、Desktop 标识与版本检测 |
| `src/adapters/agent-boundaries.json` | 原生根目录、读写边界、Instruction 类型、会话与 API 字段 |
| `src/adapters/<agent-id>/` | JSON / TOML / Markdown 解析、优先级、启停与计划生成 |
| `src/app/agent-config.json` | 名称、Logo、运行形态及 UI 例外 |
| `src/domain/providers/integrations/<agent>.json` | API 认证能力、协议优先级与模型默认规则 |

`configDirectory` 与 `scanRoot` 必须一致，测试负责核对。
读取范围、默认写入目标、兼容目录分别声明，不取数组首项猜测写入位置。
Rust 读取同一边界声明，但仍独立验证每次请求。

## 新 Agent 接入步骤

1. 确认身份、安装方式和默认配置目录，记录官方依据及核对日期。
2. 声明用户级与项目级资源能力。不支持的能力明确省略或标注不支持。
3. 实现原生解析、身份匹配、优先级和有限写入计划。
4. 接入安装发现、项目与会话读取、资源编辑及配置预览。
5. 补齐声明一致性、读取异常、冲突和越界拒绝测试。
6. 在目标平台验证。只有实现并验证的 Adapter 才进入产品支持列表。

未知字段不得照搬其他 Agent。官方支持的平台不等于 Ageneat 已实现该平台。

## 接入清单

### 1. 身份与安装

- [ ] 稳定 `agentId`、显示名称、Logo、CLI / Desktop 版本及支持操作系统。
- [ ] 官方安装文档链接、核对日期、每个渠道的包名与入口；标明官方说明与实机观察。
- [ ] 命令名、默认安装路径、PATH 查找、常用版本管理器候选。
- [ ] 无副作用的版本命令、产品身份匹配表达式、版本输出样例；同名程序不能通过。
- [ ] Desktop 应用名、Bundle ID / 包标识、可执行入口、附带 CLI 路径；每个平台提供样本。
- [ ] 默认配置根、环境变量覆盖规则及本产品是否支持；不得暗中扩大默认目录范围。
- [ ] 安装入口、残留缓存、断裂符号链接、权限不足与超时的区分方法。

### 2. 项目与会话

- [ ] 项目来源：配置登记、会话记录或其他官方数据；具体文件位置与格式。
- [ ] 提取项目路径、会话 ID、更新时间的字段；归档、重复和压缩记录的处理。
- [ ] 用户级 / 项目级范围、无效路径过滤、读取数量与大小上限。
- [ ] CLI 和 Desktop 是否共享配置及项目记录；去重身份与来源归属。
- [ ] 安装状态变化后哪些来源加入或退出读取；共享项目不能因一个来源退出而被删除。

### 3. 各资源类型

Instruction、Skill、MCP、Plugin、API 配置分别填写：

- [ ] 是否支持用户级 / 项目级；默认主目录或文件、兼容读取目录、默认写入目标。
- [ ] 原生文件名与 JSON / JSONL / TOML / Markdown 等格式；编码、解析和错误处理。
- [ ] 标识、名称、描述、版本、启用状态的字段和默认值。
- [ ] 文件与字段优先级、覆盖/合并方式、同名冲突、引用和符号链接规则。
- [ ] 原生启用 / 禁用 / 删除语义；无法安全写入时只读。
- [ ] API 配置的环境变量、认证字段、请求地址、模型映射与作用域；保留无关配置。
- [ ] 读写白名单、备份、哈希、恢复边界；原生文件布局由 Adapter 解释，Rust 独立验证。

### 4. 接入验证

- [ ] 正常安装且默认配置目录存在，可以进入有效 Agent 集合。
- [ ] 只有安装、只有配置残留、错误同名程序、断裂链接，不满足完整发现条件。
- [ ] 超时 / 权限错误不等同卸载，不应清除上次可靠状态。
- [ ] 多渠道安装去重；CLI / Desktop 独立识别但共享来源去重。
- [ ] Agent 注册、发现规则、路径边界一致；扫描与实际写入计划均有测试。
- [ ] 资源格式正常 / 损坏、主目录 / 兼容目录、读写越界及恢复失败样例。
- [ ] 核实项目读取随有效 Agent 集合增减；退出读取不删除用户原生文件或 Library。

## 身份与原生目标

稳定 ID 使用 `claude`、`codex`，不混入 CLI / Desktop。
原生文件、环境变量和第三方标识保持原名。

| 资源 | Claude 用户级 | Codex 用户级 |
| --- | --- | --- |
| 主 Instruction | `~/.claude/CLAUDE.md` | 默认 `~/.codex/AGENTS.md`；已有 override 的读取优先级由 Adapter 保留 |
| Skill | `~/.claude/skills/` | `~/.codex/skills/` |
| MCP | `~/.claude.json` → `mcpServers` | `~/.codex/config.toml` → `mcp_servers` |
| Plugin | `~/.claude/settings.json` → `enabledPlugins` | `~/.codex/config.toml` → `plugins` |

Claude 项目 Skill 主目录为 `.claude/skills`。Codex 为 `.codex/skills`，兼容读取 `.agents/skills`。
同名优先主目录。新配置写入原生主目录，不迁移兼容目录。

## 安装发现

初始化允许默认配置目录存在但未确认安装的 Agent 参与扫描。
日常有效集合要求安装有效且默认配置目录存在。两种场景不要混用。

- 默认 CLI 命令成功时直接采用版本，不再扫描备用本体。
- 失败后查找声明的备用入口及包内 CLI；按真实路径去重，执行版本命令验证身份。
- 选择语义版本较新的有效本体。备用本体不改变默认命令失败状态。
- 不扫描任意磁盘位置，不检查 WSL / 远程环境，不自动创建配置目录。
- macOS 使用 Applications 与 Spotlight，核对 Bundle ID，不启动 Desktop。
- Windows 使用候选路径、版本信息与声明的 Appx 登记。
- CLI 检测限 8 秒、64 KiB。`available` 不代表已登录、联网或可创建会话。
- `launch.status` 为 available / commandNotFound / executionFailed / timeout；时间使用 UTC。
- 初始化手动修正安装状态，不修正命令检测；修改清除旧版本，保留路径证据。
- 日常后台检测更新自动结果。失败保留上次可靠展示，不直接当成卸载。
- 有效集合变化清理展示缓存，不删除原生文件或 Library。

启动命令检测在后台 Shell / PowerShell 获取用户环境。平台执行不属于 Adapter 的业务分支。
官方安装渠道与候选配置以 [发现声明](../../src/adapters/agent-discovery.json) 为准。

## Instruction 文件类型

`AgentAdapter.instructionTypes` 为只读数组，每项描述一种文件类型：

```ts
interface InstructionType {
  readonly id: string
  readonly targets: {
    readonly user?: InstructionTarget
    readonly project?: InstructionTarget
  }
}

type InstructionTarget =
  | { readonly kind: 'file'; readonly path: string }
  | {
      readonly kind: 'directory'
      readonly path: string
      readonly extension: '.md'
      readonly allowSubdirectories: boolean
    }
```

| 字段 | 含义 |
| --- | --- |
| `id` | Adapter 内唯一的类型标识 |
| `targets.user` | 用户级目标，路径相对于用户目录 |
| `targets.project` | 项目级目标，路径相对于项目根目录 |
| `kind: file` | 固定路径和文件名 |
| `kind: directory` | 在指定目录内自定义文件名 |
| `extension` | 允许的文件扩展名 |
| `allowSubdirectories` | 是否允许子目录 |

未声明的作用域表示不支持。路径复用 `agent-boundaries.json`；类型声明不表示文件已存在。

### 当前声明

| Agent | id | 用户级路径 | 项目级路径 | kind |
| --- | --- | --- | --- | --- |
| Claude | main | `.claude/CLAUDE.md` | `.claude/CLAUDE.md` | file |
| Claude | rule | `.claude/rules` | `.claude/rules` | directory |
| Codex | main | `.codex/AGENTS.md` | `AGENTS.md` | file |

Claude `rule` 的 `extension` 为 `.md`，`allowSubdirectories` 为 `true`。

固定文件与自定义目录目标可同时存在。未声明的作用域表示不支持。
实际编辑草稿见 [配置编辑](configuration.md#instruction-文件与模块)。

## 资源计划契约

- `configurationResourcePaths` 提供目标路径。
- `configurationModifiedResources` 使用共用比较规则返回差异。
- `configuration-conflicts.ts` 复用冲突、保留及 Skill 写入规则。
- `retainedPaths` 只声明保留，不授予任意文件读取或写入权限。
- `inspect_configuration` 只检查受管输出；MCP 条目比较所需正文可返回 Adapter。
- Plugin 按完整原生 identifier 匹配；不能从显示名称或 Library ID 猜测。
- 只读限制、输入快照、来源哈希与写入范围均由 Rust 再次校验。

## Plugin 可用性验证

入口为 `application/plugin-validation.ts` 的 `validatePluginAvailability`，返回 `PluginValidationResult`。
仅验证用户级安装与配置，不写入、不探测运行能力。

调用方提供受限快照 `NativeScanResult`、配置根和 `inspectedPaths`。
目录表示已递归检查的范围，路径表示必须与 `sourcePath` 一致。
可用 `identifiers` 限定目标。未检查、跳过、断链与读取失败不能作为不存在。

| 字段 | 语义 |
| --- | --- |
| `installationCheck.passed` | 安装检查通过 |
| `configuration.status` | enabled / disabled / unconfigured / readFailed |
| `passed` | 安装通过，且配置明确启用或禁用 |
| `issues` / `incomplete` | 批次存在未完成或无法确认的检查 |

| Agent | 安装校验 | 配置校验 |
| --- | --- | --- |
| Claude | 唯一用户安装登记、缓存路径、实体及可选 manifest 身份 | `settings.json.enabledPlugins` 的布尔值 |
| Codex | 配置标识对应的本地包、唯一实体、有效 manifest 名称 | `config.toml.plugins.enabled` 的布尔值 |

- Claude 有有效登记与实体时允许无 manifest。多条登记不猜当前版本。
- Codex 合并指向同一真实目录的 latest 等别名，多个实体报告歧义。
- Codex 支持根 `plugin.json` 与 `.codex-plugin/plugin.json`；缺失、越界或不可读不通过。
- 字符串 true / false / enabled 不猜测为布尔值。格式错误返回 readFailed 及原因。
- 不检查组件正文完整性，不比较登记与 manifest 版本，不验证 MCP 连通性或认证。
- 安装通过不等于安装管理器登记或实际运行通过。不得把缓存快照当成最新验证结果。

## 项目与会话

### Claude 项目来源

同时读取 `~/.claude/projects` 会话历史和 `~/.claude.json` 的 `projects` 登记。后者通过 `projectHistoryIndex` 声明，复用受限索引读取；原生字段由 Claude Adapter 解释。

按项目路径合并。只有登记、没有历史的项目显示 0 个会话，不用 `lastSessionId` 推算会话数或活跃时间。目录存在性检查、缺失目录过滤及用户隐藏规则保持不变。登记文件缺失不影响历史发现；读取或解析失败时保留已发现项目并标记发现不完整。

### Codex 压缩历史

项目发现同时读取默认 `.codex/sessions/YYYY/MM/DD/` 下的 `.jsonl` 和 `.jsonl.zst`，沿用主会话身份检查、归档排除及项目筛选。按会话 ID 去重，两种格式并存时优先未压缩文件。Rust 使用内置 Zstandard 解码器，不依赖终端命令，不生成解压文件。

扫描压缩文件仅解码开头 64 KiB，截断到完整记录；不为读取末尾解压全部内容，截断时使用文件保留的修改时间排序。损坏或无法读取的文件标记扫描不完整，不阻断其他文件。详情读取限制解压后内容为 64 MiB，解码窗口上限 128 MiB，继续执行原生路径及内容哈希校验。

会话卡片通过 `SessionActions` 获得恢复目标和删除权限。恢复目标仅支持现有两类：终端命令与 App 深链接。Adapter 提供来源解释和操作策略，application 将项目会话集合与扫描完整性传入策略；UI 不按 Agent 名称判断行为。

### Codex 会话操作

- `Codex Desktop` 的 `vscode`、`exec` 及 `codex_work_desktop` 的 `vscode` 来源视为 Desktop。
- `codex-tui` 的 `cli` 来源明确视为 CLI；其他来源保留未知。子代理不作为项目主会话。
- 项目只要含 Desktop 主会话，所有会话卡片都使用 `codex://threads/<sessionId>`，包括混合项目中的 CLI 会话；删除入口隐藏。每张卡片打开自身的 ID，不替换为其他会话。
- 纯 CLI 项目保留终端恢复和单文件删除。扫描不完整或包含未知来源时不开放删除；明确的 CLI 会话仍可通过终端恢复。
- 深链接由原生系统打开，不启动终端；当前 macOS 复制入口提供 `open "codex://threads/<sessionId>"`。恢复不可用时禁止复制恢复命令。

来源及深链接边界声明在 Adapter 的 `agent-boundaries.json`。原生层只按该声明执行独立校验：使用受限历史读取重新核对同项目主会话，拒绝 Desktop、未知或不完整项目的删除；校验深链接必须与会话文件 ID 完全一致。文件删除继续校验路径、符号链接和内容哈希，不信任界面携带的权限。

本功能不接入原生 archive/delete 命令，不修改会话元数据。Claude 沿用原有终端恢复及会话主文件删除；不执行项目 purge。测试只使用临时目录与模拟数据。

### Windows 终端启动

- 平台层读取 PowerShell profile 环境，再按 PATH/PATHEXT 解析 CLI，通过 Rust 参数列表直接创建 CLI 控制台进程。不得将用户参数拼接到 PowerShell 或 `cmd /c` 脚本。
- `.exe`、`.cmd` 和 `.bat` 使用 Rust 标准库对应的参数编码，保留空参数、引号、中文、空格及命令元字符。命令不存在或系统拒绝参数时返回错误；原有会话来源、参数和目录校验不变。
- CLI 在独立控制台运行，退出后结束该控制台，不再保留额外的 `PowerShell -NoExit` 提示符。macOS 的 Terminal/AppleScript 分支不变。
- 回归使用临时原生程序和批处理转发脚本核对实际收到的参数、工作目录和环境，不启动真实 Agent 会话。

## 官方参考

以下保留原接入资料的来源，不作为当前平台实机验证结论。

- [Claude Code 安装](https://code.claude.com/docs/en/setup)
- [Codex CLI 安装](https://learn.chatgpt.com/docs/codex/cli)
- [Codex 配置](https://learn.chatgpt.com/docs/config-file/config-basic)

npm、Homebrew、WinGet 等渠道的实际候选以发现声明为准。
自定义安装目录依赖 PATH，不遍历所有包管理器目录。
Claude 已卸载入口留下的版本缓存不作为独立安装证据。

## 验证要求

- 声明一致性：发现根、扫描根、默认目标与写入白名单。
- 资源格式：正常、损坏、缺失、重复身份和读取失败。
- 范围隔离：用户级、项目级、兼容目录、只读资源。
- 执行安全：过期快照、父链接、越界、恢复失败。
- 平台行为：路径别名、CLI / Desktop 来源及安装检测错误。

涉及共用资源规则时同时检查 Project、Agent、Shared。命令入口见 [开发说明](development.md#验证入口)。
