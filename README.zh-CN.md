<h1 align="center">Ageneat</h1>

<p align="center">
  集中管理 AI 编程 Agent 的资源与配置。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.1.0-blue" alt="版本 0.1.0">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="平台：macOS 和 Windows">
  <img src="https://img.shields.io/badge/built_with-Tauri_2-orange" alt="基于 Tauri 2">
  <img src="https://img.shields.io/badge/status-MVP-yellow" alt="阶段：MVP">
</p>

<p align="center">
  <a href="./README.md">English</a> | <strong>简体中文</strong>
</p>

<p align="center">
  <a href="#功能概览">功能概览</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="#文档">文档</a>
</p>

Ageneat 是一款桌面应用，用于整理不同 Agent 和项目中的 Instruction、Skill、Plugin、MCP、API key 和 Preset。

项目目前处于 MVP 开发阶段。

## 功能概览

- **资源库** — 浏览、整理和归档资源。
- **Agent 与项目管理** — 按范围查看配置、管理资源。
- **可复用预设** — 创建和编辑适合不同工作流程的资源组合。
- **MCP 工具** — 获取工具清单，查看说明及预估 token 用量。
- **可选自动化** — 配置自动入库、自动纳管、自动重定向软链接及修改状态检测。

## 界面预览

后续在这里补充界面截图。

<!-- 将截图提交到 docs/images/ 后，取消下方注释并替换文件名。 -->
<!--
<p align="center">
  <img src="docs/images/library.png" alt="Ageneat 资源库" width="960">
</p>
-->

## 本地开发

准备环境：符合 `package.json` 中 `engines` 要求的 Node.js、Rust，以及当前平台所需的 Tauri 2 原生构建依赖。

```bash
git clone https://github.com/fredee577/Ageneat.git
cd Ageneat
npm install
npm run tauri dev
```

## 文档

开发文档目前使用中文：

- [配置说明](docs/cn/configuration-guide.md)
- [资源发现](docs/cn/resource-discovery.md)
- [资源归档](docs/cn/library-archive.md)
- [MCP 连通性与工具获取](docs/cn/mcp-connectivity-test.md)

## 问题反馈

通过 [GitHub Issues](https://github.com/fredee577/Ageneat/issues) 提交问题或改进建议。
