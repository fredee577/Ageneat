# 新增 Adapter 个性化数据清单

维护日期：2026-10-30。首批适用 Claude Code CLI、Codex CLI / Desktop。

新增 Agent 时复制下方清单逐项填写；不支持的能力明确填写“不支持”，未知信息填写“待验证”，不要沿用另一个 Agent 的猜测值。只有已经实现并验证的 Adapter 才进入产品支持列表。

## 规则放在哪里

| 数据 | 维护位置 |
| --- | --- |
| 安装命令名、可执行文件候选、桌面应用标识、版本校验 | `src/adapters/agent-discovery.json` |
| 原生配置根、资源主目录、兼容目录、读写白名单 | `src/adapters/agent-boundaries.json`，TS 经 `agent-rules.ts` 引用 |
| 文件解析、字段含义、优先级、启停及写入计划 | `src/adapters/<agent-id>/` |
| 展示名称、图标、支持版本与能力注册 | 现有 Agent 注册与配置入口 |
| Provider 与 Agent API 配置关系 | 现有 Provider 规则与对应 Adapter，不混入安装检测 |

`agent-discovery.json` 是实际执行契约，TS 与 Rust 共同读取，不能随意加入说明字段。当前 `configDirectory` 与边界文件的 `scanRoot` 必须一致，由 `agent-rules.test.ts` 检查。官方来源及维护说明记录在本文件。

## 首批官方安装渠道

| Agent | 官方渠道 | 当前检测方式 |
| --- | --- | --- |
| Claude Code CLI | 原生安装、npm、Homebrew、WinGet | PATH 中的 `claude`；原生入口、常见包管理器入口；执行版本命令校验身份 |
| Codex CLI | 原生安装、npm、Homebrew | PATH 中的 `codex`；原生入口、常见包管理器入口；执行版本命令校验身份 |
| Codex Desktop | 官方桌面应用 | 应用候选位置、包标识及现有桌面识别实现；可查找应用附带的 CLI |

- Claude npm 包：`@anthropic-ai/claude-code`；Homebrew cask：`claude-code`、`claude-code@latest`；WinGet：`Anthropic.ClaudeCode`。
- Codex npm 包：`@openai/codex`；Homebrew cask：`codex`。本轮不把 WinGet 候选路径当成“官方支持 WinGet 安装”的证据。
- `~/.local/bin`、Homebrew 常见入口与 npm Windows 全局入口是候选；自定义 npm prefix / Homebrew 安装位置依赖 PATH。nvm 路径是额外查找候选，不代表官方安装方式。未加入 PATH 的任意自定义目录不保证发现。
- Claude 原生版本缓存 `~/.local/share/claude/versions/*` 不再作为独立安装候选，避免入口卸载但缓存残留导致误判。
- 当前平台契约仅支持 macOS / Windows；官方文档里的 Linux、WSL 不等于本应用已经支持扫描这些环境。
- 桌面应用名称、Bundle ID、Windows 包名及附带 CLI 路径属于发布包实现细节，需要实机样本验证。当前保留已有候选；官方安装页面不能证明每个路径或历史 ChatGPT 包都具备 Codex 能力。

官方来源（2026-10-30 查询）：

- [Claude Code 安装说明](https://code.claude.com/docs/en/setup)：原生、npm、Homebrew、WinGet 安装及卸载入口。
- [Codex CLI 安装说明](https://learn.chatgpt.com/docs/codex/cli)：原生、npm、Homebrew 安装。
- [官方桌面应用说明](https://learn.chatgpt.com/docs/app)：原 Codex App 文档地址目前跳转至此；具体包身份仍需实机验证。
- [Codex 配置说明](https://learn.chatgpt.com/docs/config-file/config-basic)：默认用户配置位于 `~/.codex/config.toml`。

## 每个新 Adapter 必填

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

## 日常化方向与当前边界

取消独立 Quick Scan，不再推进 Find → Scan → Organize 向导。Home 的未实现 Quick Scan 快捷入口已移除；Library 自身的维护占位不代表 Agent Quick Scan。

后续分开接入：启动时轻量安装检测；刷新资源时检查该范围异常；执行写入时检查冲突与备份；成功修复后重新读取状态。Overview 红点由真实异常决定，扫描本身不直接抹掉红点。

日常发现的目标条件是：**有效安装证据 AND 默认配置目录存在**。该条件是 Ageneat 的产品规则，不是 Agent 官方安装要求。刚安装但尚未生成默认配置目录时不加入有效集合，也不自动创建目录。

日常模式已接入启动后台检测，并在 Agent 卡片列表下方提供手动刷新。`application/daily-agent-discovery.ts` 合并重复请求、判断有效范围、保存检测结果；app 层将有效集合同时用于卡片、资源读取与项目来源。范围变化后清理项目与会话展示缓存，不删除原生文件或 Library。

启动先读取上次结果再检测，失败保留上次展示并允许手动重试；CLI 超时、执行异常以及配置目录读取错误不直接视为卸载。日常检测更新自动结论，不继续沿用初始化时的手动安装覆盖；初始化流程本身保持原有行为。桌面包检测目前没有独立的错误状态，不能承诺所有桌面查询异常都与卸载精确区分。
