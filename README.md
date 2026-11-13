<h1 align="center">Ageneat</h1>

<p align="center">
  Manage resources and configurations for your AI coding agents in one place.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.1.0-blue" alt="Version 0.1.0">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="Platforms: macOS and Windows">
  <img src="https://img.shields.io/badge/built_with-Tauri_2-orange" alt="Built with Tauri 2">
  <img src="https://img.shields.io/badge/status-MVP-yellow" alt="Status: MVP">
</p>

<p align="center">
  <strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#preview">Preview</a> ·
  <a href="#local-development">Local development</a> ·
  <a href="#documentation">Documentation</a>
</p>

Ageneat is a desktop application for organizing Instructions, Skills, Plugins, MCP servers, API keys, and Presets across your agents and projects.

The project is currently in MVP development.

## Features

- **Resource Library** — Browse, organize, and archive your resources.
- **Agent and project management** — View configurations and manage resources by scope.
- **Reusable Presets** — Create and edit resource combinations for your workflow.
- **MCP tools** — Discover available tools and inspect their descriptions and estimated token usage.
- **Optional automation** — Configure Auto import, Auto manage, Auto relink, and modified-status checks.

## Preview

Screenshots will be added here.

<!-- 将截图提交到 docs/images/ 后，取消下方注释并替换文件名。 -->
<!--
<p align="center">
  <img src="docs/images/library.png" alt="Ageneat Library" width="960">
</p>
-->

## Local development

Prerequisites: Node.js matching the `engines` field in `package.json`, Rust, and the native build dependencies required by Tauri 2 for your platform.

```bash
git clone https://github.com/fredee577/Ageneat.git
cd Ageneat
npm install
npm run tauri dev
```

## Documentation

The development documentation is currently in Chinese:

- [Configuration guide](docs/cn/configuration-guide.md)
- [Resource discovery](docs/cn/resource-discovery.md)
- [Library archive](docs/cn/library-archive.md)
- [MCP connectivity and tool discovery](docs/cn/mcp-connectivity-test.md)

## Feedback

Report bugs or suggest improvements through [GitHub Issues](https://github.com/fredee577/Ageneat/issues).
