# Initialize Step-1 发现规则

本轮仅支持默认配置目录。CLI/Desktop 安装情况独立于配置目录，用户只可修正安装状态。

## 维护位置

- `src/adapters/agent-discovery.json`：按 Agent 集中维护默认目录、命令名、CLI 候选路径、桌面应用名、Bundle ID、桌面包内 CLI 相对路径及 Windows 桌面候选路径。TS Adapter 引用该声明；Rust 同时加载它并独立核对请求，防止任意程序执行。
- `src/adapters/<agent>/discovery.ts`：该 Agent 的版本输出解析。名称、路径变化只改 JSON，版本格式变化只改对应解析函数。
- `src-tauri/src/platform/discovery.rs`：有时间和输出限制的探测，以及平台应用查询。macOS 使用标准应用目录、Spotlight、LaunchServices，最终核对 Bundle ID；Windows 使用声明的候选程序位置和文件版本信息。
- `src/application/find-installed-agents.ts`：请求组装、结果解释、手动修正和保存。展示形态由 `src/app/agent-config.json` 的 `info.editions` 控制。

检测失败会继续其他方法，不覆盖已确认安装的结果；版本读取失败仅产生 `null`。配置目录读取错误和设置保存错误通过现有 Modal 反馈。

## 本机结果

点击 START SCAN 后，将 `agentInstallations` 合并保存到 `~/.ageneat/setting.json`，保留其他设置和未参与本次发现的 Agent。

```json
{
  "agentInstallations": {
    "codex": {
      "configRoot": "/Users/example/.codex",
      "editions": {
        "cli": { "installed": true, "version": "0.155.0-alpha.16.4", "source": "auto" },
        "desktop": { "installed": false, "version": null, "source": "manual" }
      }
    }
  }
}
```

- `configRoot` 未找到时为 `null`；界面仍展示 Adapter 的目标目录。
- `source` 记录每种 edition 的来源：`auto` 为本次自动发现，`manual` 为本次用户实际更改选项。
- 手动修改会清除该 edition 的旧版本；不会更改另一 edition。
- 不支持的 edition 不保存。Finding 中的 `–` 是临时展示，不落盘。
- 默认目录存在时，沿用资源扫描，即使两种 edition 都未安装。
- 无默认目录但任一 edition 已安装时，仅展示 `config root missing`，不调用资源扫描、不参与整理；两者均没有则不扫描、不展示。
- 结果全部为缺目录提示行时，用户点击「完成初始化」后保存完成状态并进入日常页面；保存失败用 Modal 提示并留在当前页。
- 尚未实现后续重扫时保留手动覆盖；本轮只负责首次初始化发现及保存。
