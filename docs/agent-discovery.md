# Initialize Step-1 发现规则

本轮仅支持默认配置目录。CLI/Desktop 安装情况独立于配置目录，用户只可修正安装状态。

## 维护位置

- `src/adapters/agent-discovery.json`：按 Agent 集中维护默认目录、命令名、CLI 候选路径、桌面应用名、Bundle ID、桌面包内 CLI 相对路径及 Windows 桌面候选路径。TS Adapter 引用该声明；Rust 同时加载它并独立核对请求，防止任意程序执行。
- `src/adapters/<agent>/discovery.ts`：该 Agent 的版本输出解析。名称、路径变化只改 JSON；版本格式变化同时检查解析函数和 JSON 中的 `launch.versionPattern`。
- `src-tauri/src/platform/discovery.rs`：有时间和输出限制的探测，以及平台应用查询。macOS 只使用标准应用目录与 Spotlight 索引，最终核对 Bundle ID；不使用可能启动应用的 AppleScript 应用解析。Windows 使用声明的候选程序位置和文件版本信息。
- `src/application/find-installed-agents.ts`：请求组装、结果解释、手动修正和保存。展示形态由 `src/app/agent-config.json` 的 `info.editions` 控制。

默认命令失败会继续检查备用本体；备用 CLI 版本验证失败会排除该候选，Desktop 版本读取失败仍可保留已确认的安装状态。配置目录读取错误和设置保存错误通过现有 Modal 反馈。

## 本机结果

Finding 全部完成后自动将 `agentInstallations` 合并保存到 `~/.ageneat/setting.json`，保留其他设置和未参与本次发现的 Agent。点击 START SCAN 时再次保存用户修正。

```json
{
  "agentInstallations": {
    "codex": {
      "configRoot": "/Users/example/.codex",
      "editions": {
        "cli": {
          "installed": true,
          "version": "0.158.0-alpha.2.1",
          "manualAdjust": false,
          "executablePath": "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
          "launch": {
            "command": "codex",
            "status": "commandNotFound",
            "commandPath": null,
            "checkedAt": "2026-10-02T08:00:00Z"
          }
        },
        "desktop": { "installed": false, "version": null, "manualAdjust": true }
      }
    }
  }
}
```

- `configRoot` 未找到时为 `null`；界面仍展示 Adapter 的目标目录。
- `manualAdjust` 表示该 edition 安装状态是否经用户修正：自动发现为 `false`，实际更改选项后为 `true`。
- 手动修改会清除该 edition 的旧版本，保留 `executablePath` 和 `launch` 检测证据；不会更改另一 edition。
- 不支持的 edition 不保存。Finding 中的 `–` 是临时展示，不落盘。
- 默认目录存在时，沿用资源扫描，即使两种 edition 都未安装。
- 无默认目录但任一 edition 已安装时，仅展示 `config root missing`，不调用资源扫描、不参与整理；两者均没有则不扫描、不展示。
- 结果全部为缺目录提示行时，用户点击「完成初始化」后保存完成状态并进入日常页面；保存失败用 Modal 提示并留在当前页。
- 重新检测保留已保存的手动安装结论，更新自动检测证据和默认配置目录；手动标记未安装时不保留版本。

## 默认启动命令

- 所有默认配置目录检查完成后，在每个 Agent 的安装形态探测前检查默认启动命令；单项失败或超时不阻断后续发现。
- Adapter JSON 的 `launch` 声明官方命令、无交互版本参数和版本输出匹配规则。通用执行位于 `platform/cli_launch.rs`，不包含 Agent 分支。
- macOS 后台登录交互式 Shell 在独立会话中运行、脱离控制终端，避免被终端作业控制暂停；加载用户启动配置，移除应用注入的 PATH；Windows 后台 PowerShell 使用系统及用户持久化 PATH。无终端窗口，不创建会话。
- 检查有 8 秒超时、64 KiB 输出上限。`available` 仅表示默认命令可执行并返回符合规则的版本，不保证登录、联网或创建会话成功。
- `launch.status`：`available`、`commandNotFound`、`executionFailed`、`timeout`；`commandPath` 未解析到绝对路径时为 `null`，`checkedAt` 使用 UTC 时间。未检测时不写 `launch`。
- `executablePath` 是独立发现的 CLI 本体绝对路径，未知为 `null`；Desktop 不写 CLI 字段。`manualAdjust` 仅描述安装状态是否经用户修正，命令检测始终自动完成。

## CLI 命令优先与备用本体

- 默认命令检测成功：直接采用这次返回的版本和命令解析路径，不重复扫描或运行其他 CLI 本体；命令成功但路径不可解析时仍确认安装，路径为 `null`。
- 默认命令失败：检查 Adapter 的 CLI 候选、已确认身份的 Desktop 包内 CLI，以及声明的原生版本目录和默认 nvm 目录。`cliPaths` 支持单个目录层级的 `*`，不递归遍历磁盘；自定义 npm prefix/nvm 根目录不额外搜索。
- 备用候选先按真实路径去重，仅接受可执行且 `--version` 输出符合 Adapter `launch.versionPattern` 的程序。该规则通过命名捕获组 `version` 提取语义版本。
- 选取语义版本较新的有效备用本体；同版本保持候选顺序，预发布按语义版本规则比较。不以文件名或目录名推断版本。无有效本体时不确认 CLI 安装。
- 备用本体不会将默认命令失败状态改为成功；Config Root、Desktop 继续独立检测。持久化结构及后续资源流程不变。

## MVP 检测边界

- Claude 仅支持 CLI；不查询、展示可编辑状态或保存 Desktop 安装记录。Codex 支持 CLI 和 Desktop。
- Config Root 仅使用当前用户的默认 `.claude` / `.codex`，不支持自定义目录。配置目录存在即可进入资源扫描，不依赖安装状态。
- CLI 优先使用用户 Shell/PATH，覆盖正常配置的 npm、nvm、fnm、Volta；备用检查仅限原生、Homebrew、默认 nvm、Windows npm/WinGet 入口。不遍历包管理器、不递归扫描磁盘、不检查 WSL/远程环境。
- Codex Desktop 查询 macOS Applications 与 Spotlight，Windows 常规目录与 Adapter 声明的 Appx 包登记；不启动桌面应用。
- 安装状态统一为 `Installed` / `Uninstalled` 两种，手动修正长期保留。初始化不弹出 CLI 启动诊断，实际启动能力由使用启动功能时检查。
