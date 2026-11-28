# Instruction 文件类型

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

## 当前声明

| Agent | id | 用户级路径 | 项目级路径 | kind |
| --- | --- | --- | --- | --- |
| Claude | main | `.claude/CLAUDE.md` | `.claude/CLAUDE.md` | file |
| Claude | rule | `.claude/rules` | `.claude/rules` | directory |
| Codex | main | `.codex/AGENTS.md` | `AGENTS.md` | file |

Claude `rule` 的 `extension` 为 `.md`，`allowSubdirectories` 为 `true`。

## 编辑草稿

Project 与 Agent 共用 `instructionFiles` 数组，每个文件包含：

| 字段 | 含义 |
| --- | --- |
| `path` | 预计写入的相对路径 |
| `expectedHash` | 读取时的哈希；新文件为 `null` |
| `removed` | Apply 时删除该文件 |
| `blocks` | 按写入顺序排列的内容块 |

内容块有两种：`existing` 保存原文件的 `path`、`expectedHash`；`resource` 保存 Library 的 `resourceId`。原正文不自动拆分为历史模块。

改名用“移除旧路径 + 创建新路径”表达，原正文块仍引用旧路径。Rust 独立验证路径、哈希和拼接内容，复用现有执行与恢复流程。拖动和改名只更新草稿，Apply 才写入。

现有单文件 `instruction` 仍用于其他调用入口；Edit 提供 `instructionFiles` 时按多文件草稿生成计划。Preset 仍保存模块引用，不保存文件分组。
