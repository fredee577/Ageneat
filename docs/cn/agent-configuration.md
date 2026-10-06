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

用户级选择器排除 Instruction 元数据明确标为 `scope: project` 的内容。配置冲突采用下述共用规则。

`agent-config.json` 的 `resourcePicker.<类别>.load` 仅控制用户级、项目级选择器候选，未配置默认 `true`。完整 Catalog 仍供概览、已有 Lock、Preset 套用和配置写入使用；不以此规则限制写入权限。Adapter 能力及 Instruction scope 校验保持不变。

## Lock 与恢复

```text
~/.ageneat/agents/<agentId>/agent-lock.json
~/.ageneat/agents/<agentId>/operation.json   # 仅在写入尚未完成时存在
```

`agent-lock.json` 保存 `schemaVersion`、`agentId`、`updatedAt`、`resources`、`outputs`，资源引用及输出结构与 project-lock 相同。输出 `path` 相对 Home；不包含 `projectId`、Git 忽略字段或继承结果。共用执行器内部的项目形状 DTO 不改变持久化格式。

文件执行并校验后最后提交 Lock；失败资源不能登记为成功。中断复用现有恢复交互，向前完成写入。错误使用现有 Modal，不增加页面错误区域。

用户级编辑不显示项目路径选择、Git 忽略及 API 分类，不启动项目初始会话。项目级入口和 Lock 路径保持不变；冲突规则与用户级共用。


## 同名内容冲突与 Modified

- 未托管的同名不同内容逐项确认：Instruction 为 Append、Keep existing、Replace；Skill、MCP 和 Plugin 配置值冲突为 Keep existing、Replace。没有默认选择。
- Append 保留旧指令并追加新内容；后续相同模块不会重复追加，新增模块重新确认。Keep existing 不把被排除的新资源登记成已应用。
- 同内容不弹窗；执行器对相同输出跳过实体写入，允许建立对应管理记录。全部保留且无其他变更时直接结束。
- Lock 有对应 output、实体存在且哈希或可执行属性变化时标记 Modified。Skill 按目录整体检查，其他配置按整个文件检查；缺失实体不属于 Modified。
- 概览及编辑页显示 Modified。关联实体、原资源引用及原写入哈希自动保留，不弹冲突框；取消选择也不删除。共享文件被修改后，该文件的全部写入暂停，其他文件继续执行。
- `outputs.hash` 是目标写入基线，不是 Library 元数据哈希。不能用外部修改后的哈希更新基线；恢复入口尚未开发。

### 新增 Adapter 接入

1. `configurationResourcePaths(snapshot, scope, resourceId)` 提供资源对应的原生目标，UI 和 application 不判断 Agent 名称。
2. 规划器复用 `src/adapters/configuration-conflicts.ts` 的逐项决策、指令追加、Skill 和保留逻辑；Adapter 负责 JSON／TOML 等原生解释与渲染。
3. `retainedPaths` 只声明保留已有输出，Rust 独立验证路径、Lock 归属及预检实体，不允许与写入项重叠。操作日志保存保留实体的预检哈希，原 Lock 仍保存最初写入基线。
4. 展示通过 `inspect_configuration` 只读检查受管理输出，不生成写入计划、不清理暂存目录、不读取 Library 本体。预检后目标再次变化仍使用原错误反馈。

### Skill 哈希口径

Skill 入库的 `spec.resourceTotalChecksum`、写入预检及 Lock 输出使用 `runtime/skill_checksum.rs` 的统一记录规则：相对路径排序、文件内容哈希、可执行标记及目录记录。完整复制后应相同；目标仍独立计算并校验，不能直接沿用 Library 元数据值。

仅 Library 根目录的 `resource-meta.json` 排除；嵌套同名文件参与计算，目标新增同名文件也会触发 Modified。原有路径与软链接校验不变。旧 Library 元数据不会自动迁移；需重新入库生成新哈希，不增加旧格式兼容。

## 初始化登记保留配置

- 仅初始化入口在 `organize → libraryOnly` 完成后调用 `src/application/create-initial-agent-locks.ts`，再进入原有完成流程。日常扫描维护不调用此步骤；Native 接口在初始化已完成后拒绝创建。
- 从已按最终 `organize` 策略过滤的扫描资源中核对保留实体。普通 Skill 的复制入库、userSkip、libraryOnly，以及 Library 中已存在的同内容资源均可登记；API Key、共享目录 Skill、软链接、非用户级 Plugin、派生 MCP 不登记。
- MCP 复用入库冲突比对，Plugin 必须启用且 `upToDate`；Instruction 仅检查本轮实际复制入库的模块。Adapter 的用户级计划必须无需改写任何原生内容；同名不同内容静默排除，之后在配置编辑时处理。
- `prepare_initial_agent_lock` 读取快照且不清理暂存文件；`create_initial_agent_lock` 重新验证快照、路径、软链接和 Skill 哈希，只原子创建 Lock，不执行配置写入、不生成备份。共享配置文件的 `ownedKeys` 仅合并实际登记的条目；`outputs.hash` 记录登记时实体的实际基线。
- 已有 Lock 保留；没有可登记资源的已发现 Agent 创建空清单。单个 Agent 失败仍继续其他 Agent，技术错误复用整理流程的最终错误反馈。libraryOnly 单项失败仍静默，失败资源不会因此登记成功。
