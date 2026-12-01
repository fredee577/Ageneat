<h1 align="center">Ageneat</h1>

<p align="center">管理本地 AI Agent 的资源与配置。</p>
<p align="center"><strong>减少全局加载，按项目配置所需资源。</strong></p>

<p align="center">
  <img src="./asset/readme/hero.png" alt="Ageneat — 按项目配置资源" width="960">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.1.2-blue" alt="版本 0.1.2">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="平台：macOS 和 Windows">
  <img src="https://img.shields.io/badge/built_with-Tauri_2-orange" alt="基于 Tauri 2">
  <img src="https://img.shields.io/badge/status-MVP-yellow" alt="阶段：MVP">
</p>

<p align="center"><a href="./README.md">English</a> | <strong>简体中文</strong></p>
<p align="center">
  <a href="https://github.com/fredee577/Ageneat/releases">下载</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#支持范围">支持范围</a> ·
  <a href="#文档">文档</a> ·
  <a href="https://github.com/fredee577/Ageneat/issues">反馈</a>
</p>

Ageneat 是一款桌面应用，用于整理不同 Agent 和项目中的提示词、技能、MCP、插件、API Key 和 Preset。精简通用配置，按项目任务选择资源。

项目仍处于 MVP 开发阶段。当前发布说明以测试版本为主，安装前请查看对应版本的限制。

## 不同项目，不同配置

<table>
  <tr>
    <th>项目 A · 编程开发</th>
    <th>项目 B · 文案编写</th>
    <th>项目 C · 阅读笔记</th>
  </tr>
  <tr>
    <td valign="top">
      <strong>API</strong><br>Claude API<br><br>
      <strong>技能</strong><br>代码审查 · 测试编写<br><br>
      <strong>MCP</strong><br>GitHub<br><br>
      <strong>Preset</strong><br>开发环境
    </td>
    <td valign="top">
      <strong>API</strong><br>DeepSeek API<br><br>
      <strong>提示词模块</strong><br>品牌写作规范<br><br>
      <strong>技能</strong><br>文案改写<br><br>
      <strong>Preset</strong><br>品牌写作
    </td>
    <td valign="top">
      <strong>API</strong><br>Kimi API<br><br>
      <strong>提示词模块</strong><br>阅读笔记规范<br><br>
      <strong>插件</strong><br>网页摘录 · 引用管理
    </td>
  </tr>
</table>

配置示例，资源名称仅作示意。项目独立 API Key 目前支持 Claude；Codex 继承用户级 API 配置。

## 核心功能

- **整理历史资源**：扫描整理 Agent 积累的资源，减少全局加载。
- **可视化操作**：通过可视化界面，查看并调整用户级、项目级配置。
- **项目独立配置**：每个项目仅加载任务所需的技能与资源。
- **资源集中管理**：在资源库中管理可复用的提示词、技能、MCP、插件和 API Key。
- **预设快速应用**：将常用组合保存为 Preset，快速应用到新项目。

## 界面截图

后续补充项目配置、资源库和 Agent 配置截图。

<!-- 截图统一放入 asset/readme/，文件就绪后再添加图片引用，避免断图。 -->
<!-- 预留：asset/readme/project-settings.png、asset/readme/library.png、asset/readme/agent-settings.png。 -->

## 安装

从 [Releases](https://github.com/fredee577/Ageneat/releases) 查看可用安装包和版本说明。

| 平台 | 架构 | 安装包 |
| --- | --- | --- |
| macOS | Apple Silicon | `.dmg` |
| macOS | Intel | `.dmg` |
| Windows | x64 | NSIS `.exe` |

- **macOS**：打开对应架构的 `.dmg`，将 Ageneat 复制到“应用程序”。
- **Windows**：运行安装程序。当前 Windows 构建未使用系统代码签名证书，可能出现安全提示。
- 暂无对应安装包时，可[从源码运行](#本地开发)。

## 快速开始

1. 选择 Agent，扫描已有资源。
2. 检查结果，选择需要整理的资源。首次整理会备份本次将修改的用户级文件。
3. 选择项目，配置任务所需的资源并应用。
4. 将常用组合保存为 Preset，供新项目复用。

选中的用户级技能可能被移动到资源库，MCP 和插件可能被全局禁用。开始整理前请检查变更范围。

## 支持范围

| Agent | 提示词 | 技能 | MCP | 插件 | 项目独立 API Key |
| --- | --- | --- | --- | --- | --- |
| Claude | ✓ | ✓ | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ | ✓ | ✕ |

- 技能支持**复制**或**链接**：复制用于项目独立编辑，链接指向资源库中的技能本体。
- 插件配置仅切换已安装插件的启用状态，不负责安装插件。
- API 可用服务与模型取决于 Agent。配置写入成功不代表模型权限、账户余额或连通性已验证。
- 部分原生资源受保护，当前清单见[只读资源](./docs/cn/readonly-resources.md)。

## 数据与文件变更

Ageneat 在本地保存资源与记录。Agent 仍从其原生配置目录加载文件。

| 数据 | 路径 |
| --- | --- |
| 资源库 | `~/.ageneat/library/` |
| 用户级 Agent 配置记录 | `~/.ageneat/agents/<agentId>/agent-lock.json` |
| 共享技能配置记录 | `~/.ageneat/agents/sharedskill/shared-skills-lock.json` |
| 项目级 Agent 配置记录 | `<project>/.ageneat/<agentId>/project-lock.json` |
| API Key 登记 | `~/.ageneat/secrets/api-registry.json` |
| 首次整理备份 | `~/.ageneat/backups/` |

`<agentId>` 为 Agent 标识，如 `claude`、`codex`。

- **文件变更**：整理与配置可能移动技能、写入提示词和 MCP 配置、调整插件启用状态。技能后续编辑的影响取决于复制或链接方式。
- **API Key**：登记文件采用明文存储；应用密钥时也会写入 Agent 原生配置。界面脱敏不等于文件加密。登记文件、原生配置和恢复文件不应上传到公开反馈或版本控制中。
- **恢复范围**：首次整理保留备份。其他操作使用各自范围内的恢复记录，不提供通用撤销历史。API 配置成功后没有“撤销上次配置”入口。
- **网络访问**：更新检查、模型列表获取、MCP 测试和在线导入等功能可能访问外部服务，相关操作会使用对应服务的凭据。

## 文档

详细文档目前使用中文；英文 README 覆盖安装、基本使用和主要限制。

- [Agent 配置与技能复制／链接](./docs/cn/agent-configuration.md)
- [资源发现](./docs/cn/resource-discovery.md)
- [共享技能](./docs/cn/shared-skills.md)
- [Preset 作用域](./docs/cn/preset-scope.md)
- [API 配置](./docs/cn/api-configuration.md)
- [只读资源](./docs/cn/readonly-resources.md)
- [MCP 连通性与工具获取](./docs/cn/mcp-connectivity-test.md)
- [资源归档](./docs/cn/library-archive.md)
- [软件更新](./docs/cn/app-updates.md)

## 本地开发

环境要求：Node.js 20.x 须为 `>=20.19.0`，或使用 `>=22.12.0`；Rust；以及当前平台所需的 Tauri 2 原生构建依赖。

```bash
git clone https://github.com/fredee577/Ageneat.git
cd Ageneat
npm ci
npm run tauri dev
```

验证命令：

```bash
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
```

执行 `npm run tauri build` 生成桌面安装包。发布目标与签名配置见[发布工作流](./.github/workflows/release.yml)；本地构建不代表已生成正式签名安装包。

## 反馈与贡献

通过 [GitHub Issues](https://github.com/fredee577/Ageneat/issues) 报告错误、提出建议或反馈资源识别问题。请附应用版本、系统、Agent 和复现步骤，分享文件或日志前移除 API Key 等敏感信息。

代码贡献请遵循[开发规范](./AGENTS.md)，说明变更并附验证结果。

## 许可证

Ageneat 采用 [MIT 开源协议](./LICENSE)。

第三方依赖与素材仍遵循各自的许可证，包括 [Inter](./public/fonts/inter/license.txt) 和 [Provider Logo](./asset/provider-logo/LICENSE)。

## 截图效果对比

### 无阴影

<p align="center">
  <img src="./asset/readme/scan-overview-no-shadow.png" alt="扫描结果概览：无窗口阴影" width="960">
</p>

### 有阴影

<p align="center">
  <img src="./asset/readme/scan-overview-shadow.png" alt="扫描结果概览：保留窗口阴影" width="960">
</p>
