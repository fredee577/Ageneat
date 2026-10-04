# Agent 用户级配置

Agents 页点击 Edit，复用项目配置编辑器与资源选择器。当前只处理 Instruction、Skill、Plugin、MCP；不涉及 API Key、继承展示或自动同步。

## 入口与分工

- `src/application/agent-configuration.ts`：绑定当前 Agent，加载用户级资源、恢复 Lock 引用、套用 Preset，调用用户级 Native 契约。
- `src/application/project-write.ts`：共用预检、执行、冲突决策与中断恢复接口；项目清除功能仍只属于项目入口。
- `src/adapters/<agent>/project-plan.ts`：接收 `scope`，生成原生文件变更。用户级和项目级复用资源处理逻辑，路径差异由 Adapter 决定。
- `src/adapters/agent-boundaries.json`：`userFiles` 为用户级文件白名单，`skillRoot` 为用户级 Skill 根目录。Rust 独立验证这些 Home 相对路径；不接受任意用户目录。
- `src-tauri/src/commands/agent_configuration.rs`：独立的用户级读取、预检、应用、恢复命令。
- `src-tauri/src/runtime/project.rs`：两种入口共用快照、哈希、符号链接、暂存、写入校验和向前恢复机制，按 `WriteScope` 隔离目标、Lock 和日志。

## 原生目标

| 资源 | Claude | Codex |
| --- | --- | --- |
| Instruction | `~/.claude/CLAUDE.md` | 已有 `~/.codex/AGENTS.override.md` 时优先写入，否则写入 `~/.codex/AGENTS.md` |
| Skill | `~/.claude/skills/<name>/` | `~/.codex/skills/<name>/` |
| Plugin | `~/.claude/settings.json` 的 `enabledPlugins` | `~/.codex/config.toml` 的 `plugins` |
| MCP | `~/.claude.json` 的 `mcpServers` | `~/.codex/config.toml` 的 `mcp_servers` |

Skill 复制 Library 内容；Plugin 只配置启用，不负责下载安装。Codex 选择已有 override 时不改同级 AGENTS.md；没有额外的 override 出现或消失检测，仅保留通用快照失效检查。

用户级选择器排除 Instruction 元数据明确标为 `scope: project` 的内容。配置写入仍沿用各 Adapter 原有冲突处理；下一轮可在共用冲突契约与 Adapter 规划入口统一规则。

`agent-config.json` 的资源限制与写入能力分离：隐藏或禁用资源不得新增，Preset 套用同样排除；已有受限引用和配置保留。当前 Codex Plugin 虽具备写入能力，仍受现有隐藏规则限制。

## Lock 与恢复

```text
~/.ageneat/agents/<agentId>/agent-lock.json
~/.ageneat/agents/<agentId>/operation.json   # 仅在写入尚未完成时存在
```

`agent-lock.json` 保存 `schemaVersion`、`agentId`、`updatedAt`、`resources`、`outputs`，资源引用及输出结构与 project-lock 相同。输出 `path` 相对 Home；不包含 `projectId`、Git 忽略字段或继承结果。共用执行器内部的项目形状 DTO 不改变持久化格式。

文件执行并校验后最后提交 Lock；失败资源不能登记为成功。中断复用现有恢复交互，向前完成写入。错误使用现有 Modal，不增加页面错误区域。

用户级编辑不显示项目路径选择、Git 忽略及 API 分类，不启动项目初始会话。现有项目级入口、Lock 路径和冲突规则保持不变。
