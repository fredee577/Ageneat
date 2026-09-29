# Agent 命名

Ageneat 使用 `claude`、`codex` 作为 Agent 身份，不将 CLI/Desktop 写入身份、资源 ID 或管理目录。当前改名不包含运行端分类功能。

| 位置 | Claude | Codex |
| --- | --- | --- |
| `agentId` | `claude` | `codex` |
| Adapter 目录、类名 | `src/adapters/claude`、`ClaudeAdapter` | `src/adapters/codex`、`CodexAdapter` |
| 项目配置清单 | `<项目>/.ageneat/claude/project-lock.json` | `<项目>/.ageneat/codex/project-lock.json` |
| Plugin 资源 ID | `plugin/claude/<名称>` | `plugin/codex/<名称>` |
| Plugin 入库目录 | `~/.ageneat/library/plugins/claude/<名称>` | `~/.ageneat/library/plugins/codex/<名称>` |
| 备份 Agent 子目录 | `~/.ageneat/backups/<批次>/claude` | `~/.ageneat/backups/<批次>/codex` |
| 主 Instruction 生成名称示例 | `claude-main-CLAUDE.md` | `codex-main-AGENTS.md` |

管理目录由 `src/adapters/agent-boundaries.json` 声明。Rust 的项目清单、备份和 Plugin 宿主校验读取同一声明；Instruction 名称与 Plugin 资源 ID 由 Adapter 生成。Preset、清单和测试样例中的引用采用相同标识。

原生目录 `.claude`、`.codex`，原生文件 `CLAUDE.md`、`AGENTS.md`、`SKILL.md`，原生命令及第三方 Plugin 标识保持不变。Skill/MCP 等原本不带 Agent 前缀的资源 ID 不增加前缀。

当前为开发阶段，不提供旧标识别名、自动迁移或旧数据兼容。不自动清理开发者的实际资源库、项目配置、备份或密钥链。

验证入口：`npm test`、`npm run build`、`cargo test --manifest-path src-tauri/Cargo.toml`。测试使用临时目录验证扫描、入库、项目配置和备份恢复，不操作实际用户配置。
