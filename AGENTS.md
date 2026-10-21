# Ageneat 开发规范

## Git 信息规范

- Git 提交信息、版本更新说明、变更日志和发布说明统一使用中英双语，英文在前、中文在后。
- 中英文内容应表达相同信息，不得省略关键变更、影响范围或兼容性说明。
- 提交标题简洁概括主题，格式示例：`feat: Add Agent discovery / 增加 Agent 发现功能`。
- 提交正文先列全部英文条目，再列全部中文条目，两组之间空一行，不逐条交替中英文。每行一条关键变更，使用简短列表，不写长段落。
- 正文在保证信息准确完整的前提下，以最简单精炼的表达总结本次关键修改、影响范围及验证结果；有兼容性变化时明确说明，不仅重复标题。
- 每条只表达一个要点，直接写修改结果，不罗列实现过程；验证结果须与实际执行一致。

简短示例：

```text
fix: Align plugin identities and resource hints / 统一插件标识与资源提示

- Fix Plugin identity matching in Library and Presets.
- Move import notes to status tooltips; exclude New.
- Pass type checks and related tests.

- 修复 Library 和 Preset 的 Plugin 标识匹配。
- 入库说明改为状态提示，New 不加提示。
- 通过类型检查及相关测试。
```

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
- css样式的修改不用增加注释
## 例外

- 工具原生文件（`Cargo.toml`、`SKILL.md`、`CLAUDE.md`、`.claude/`）及环境变量（如 `CODEX_HOME`）保留原名，不强制改造。
- `Cargo.toml` 中的包名使用 `kebab-case`，例如 `ageneat-core`；未显式指定库 crate 名时，Cargo 会自动将其转换为 `snake_case` 供 Rust 代码引用，例如 `ageneat_core`。


## 架构约束
- React 只负责展示、交互与界面状态；扫描、备份、整理、恢复等业务流程放在 `application`，并能脱离 React 测试。
- `application` 依赖接口，不引用具体 Adapter 或 Tauri 实现；具体实现仅在 `app` 层组装。
- Agent 原生目录布局、路径识别规则、配置字段解释、命名和启用/禁用规则由 TS Adapter 负责。新增 Agent 不在 UI、通用应用流程或 Rust 中增加 Agent 业务分支。
- Rust 负责受限读取、独立安全校验、存储、文件执行与恢复；不得因前端已校验而省略路径、符号链接、哈希及备份校验。`platform.rs` 只处理平台差异。
- 优先复用现有模块与有限执行请求；按实际职责拆分，不为未来需求提前引入框架、通用引擎或无实际用途的抽象层。
- 涉及流程、Adapter 或执行契约的修改，运行相关测试；行为或契约发生变化时，补充必要的回归测试。架构边界发生变化时同步文档。

## 组件维护

- `src/ui/features/debug/component-gallery.tsx` 是通用组件的唯一展示、交互验证和视觉参考入口，不再参考或同步 `docs/design/component-library.html`。
- 新增或修改通用组件时，同步 Component Gallery 的实际组件示例，覆盖必要的默认、选中、禁用及交互状态；不复制一套演示组件实现。
- 通用组件样式统一维护于 `src/styles/components.css`，复用现有视觉 Token；Gallery 仅使用演示数据和本地交互，不调用真实文件写入、删除、扫描或终端能力。

## 旧数据兼容

- 目前开发阶段为MVP版本开发，尚未发布，没有版本兼容的顾虑，不要为了兼容旧数据增加不必要的复杂度
- 本阶段开发不用考虑旧数据兼容问题， 影响到实际功能的旧数据，提醒用户清空旧数据，重新生成即可
