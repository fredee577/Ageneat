# Ageneat 开发规范

## Git 信息规范

- Git 提交信息、版本更新说明、变更日志和发布说明统一使用中英双语，中文在前、英文在后。
- 中英文内容应表达相同信息，不得省略关键变更、影响范围或兼容性说明。
- 提交信息示例：`feat: 增加 Agent 发现功能 / Add Agent discovery`。

## 命名总览

```text
代码内部：遵循各语言原生惯例
├── TypeScript(.ts)：camelCase + PascalCase
└── Rust(.rs)：snake_case + PascalCase

对外接口（JSON/YAML）：统一 camelCase

文件系统与资源定位：默认使用小写 kebab-case
├── 源文件：TS 用 kebab-case.ts，Rust 用 snake_case.rs
├── 配置/资源文件：kebab-case
├── 目录：kebab-case
└── 资源 ID：type/kebab-case

工具原生文件：保持原名，豁免
```

## 命名规范

| 位置 | 规则 | 示例 |
| --- | --- | --- |
| JSON / YAML 字段名 | `camelCase` | `resourceId`、`importOrigin` |
| JSON / YAML 枚举值 | `camelCase` | `"projectExisting"`、`"nativeEnable"` |
| TypeScript 变量、函数 | `camelCase` | `loadRegistry()`、`resourceId` |
| TypeScript 类型、接口、类 | `PascalCase` | `ResourceMeta`、`ProjectLock` |
| TypeScript 源文件 | `kebab-case.ts` | `resource-meta.ts` |
| Rust 变量、字段、函数、模块 | `snake_case` | `resource_id`、`load_registry` |
| Rust 类型、结构体、枚举 | `PascalCase` | `ResourceMeta`、`ProjectLock` |
| Rust 源文件 | `snake_case.rs` | `resource_meta.rs` |
| Rust JSON 序列化 | 使用 `#[serde(rename_all = "camelCase")]` | `resource_id` → `resourceId` |
| 配置、资源文件 | 小写 `kebab-case` | `resource-meta.json`、`project-lock.json` |
| 自定义目录 | 小写 `kebab-case` | `code-review/`、`project-existing/` |
| 资源 ID | `<type>/<kebab-case>` | `skill/code-review` |
| 修订目录 | `r` + 正整数 | `r1/`、`r2/` |

## Rust 序列化规范

结构体与枚举统一标注 `#[serde(rename_all = "camelCase")]`。枚举变体遵循该规则：单词变体序列化为全小写（`Ageneat` → `"ageneat"`），多词变体为小驼峰（`ProjectExisting` → `"projectExisting"`）。

## 代码注释规范

- 新增或修改代码时，仅在关键逻辑、核心字段语义或默认值变更处添加最简中英双语注释，说明功能边界或改动理由。
- 不注释显而易见的实现，不重复代码已经表达的含义。

## 例外

- 工具原生文件（`Cargo.toml`、`SKILL.md`、`CLAUDE.md`、`.claude/`）及环境变量（如 `CODEX_HOME`）保留原名，不强制改造。
- `Cargo.toml` 中的包名使用 `kebab-case`，例如 `ageneat-core`；未显式指定库 crate 名时，Cargo 会自动将其转换为 `snake_case` 供 Rust 代码引用，例如 `ageneat_core`。
