# 会话恢复与删除

会话卡片通过 `SessionActions` 获得恢复目标和删除权限。恢复目标仅支持现有两类：终端命令与 App 深链接。Adapter 提供来源解释和操作策略，application 将项目会话集合与扫描完整性传入策略；UI 不按 Agent 名称判断行为。

## Codex

- `Codex Desktop` 的 `vscode`、`exec` 及 `codex_work_desktop` 的 `vscode` 来源视为 Desktop。
- `codex-tui` 的 `cli` 来源明确视为 CLI；其他来源保留未知。子代理不作为项目主会话。
- 项目只要含 Desktop 主会话，所有会话卡片都使用 `codex://threads/<sessionId>`，包括混合项目中的 CLI 会话；删除入口隐藏。每张卡片打开自身的 ID，不替换为其他会话。
- 纯 CLI 项目保留终端恢复和单文件删除。扫描不完整或包含未知来源时不开放删除；明确的 CLI 会话仍可通过终端恢复。
- 深链接由原生系统打开，不启动终端；当前 macOS 复制入口提供 `open "codex://threads/<sessionId>"`。恢复不可用时禁止复制恢复命令。

来源及深链接边界声明在 Adapter 的 `agent-boundaries.json`。原生层只按该声明执行独立校验：使用受限历史读取重新核对同项目主会话，拒绝 Desktop、未知或不完整项目的删除；校验深链接必须与会话文件 ID 完全一致。文件删除继续校验路径、符号链接和内容哈希，不信任界面携带的权限。

本功能不接入原生 archive/delete 命令，不修改会话元数据。Claude 沿用原有终端恢复及会话主文件删除；不执行项目 purge。测试只使用临时目录与模拟数据。

## Windows 终端启动

- 平台层读取 PowerShell profile 环境，再按 PATH/PATHEXT 解析 CLI，通过 Rust 参数列表直接创建 CLI 控制台进程。不得将用户参数拼接到 PowerShell 或 `cmd /c` 脚本。
- `.exe`、`.cmd` 和 `.bat` 使用 Rust 标准库对应的参数编码，保留空参数、引号、中文、空格及命令元字符。命令不存在或系统拒绝参数时返回错误；原有会话来源、参数和目录校验不变。
- CLI 在独立控制台运行，退出后结束该控制台，不再保留额外的 `PowerShell -NoExit` 提示符。macOS 的 Terminal/AppleScript 分支不变。
- 回归使用临时原生程序和批处理转发脚本核对实际收到的参数、工作目录和环境，不启动真实 Agent 会话。
