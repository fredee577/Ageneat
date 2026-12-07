<p align="center">
  <img src="./asset/readme/logo.webp" alt="Ageneat Logo" width="96" height="96">
</p>
<h1 align="center">Ageneat</h1>
<br>
<p align="center">
  <img src="./asset/readme/0.webp" alt="Ageneat — 按项目配置资源" width="960">
</p>
<p align="center">可视化【用户级】【项目级】资源配置、管理工具</p>
<p align="center">减少全局加载，让每个项目配置独立的能力组合</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.2.1-blue" alt="版本 0.2.1">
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
<br><br>

<p align="center">
  <img src="./asset/readme/hero-3d-v4.webp" alt="Ageneat — 按项目配置资源" width="960">
</p>


Ageneat 是一款桌面应用，为用户提供极致简单、直观、便捷配置体验，用户只需记住以下两个层级：

<dl>
  <dd>
    <p><strong>用户级配置</strong>： 全局加载 · 所有会话窗口</p>
    <p><strong>项目级配置</strong>： 仅在项目路径下启动的任务会加载</p>
  </dd>
</dl><br>

如何实现？

<dl>
  <dd>
    <p>通过初始化扫描整理，对用户级配置，进行精简、关闭，仅保留通用型配置；</p>
    <p>为每个项目配置仅完成当前任务的必要能力，精简提示词，提升大模型专注度和表现，同时减少token消耗与大模型的过度思考。</p>
  </dd>
</dl><br>

我制作这个项目很大的一个原因， 不只是要整理资源。
随着大模型的超快速发展， 很多几个月前的工作流，都已经已经显得过于臃肿过时。

很多skill、插件包即便不适用，大模型本身就已经完成得很出色。

未来的skill也是需要调整的，他不是完整的能力说明书，而是定制的工作流程和要点 ，需要会随着模型能力的提升，不停进行优化调整。
<br><br>
<strong>Ageneat</strong> 帮你快速完成agent 瘦身， 助你完成各类资源的迭代优化，做好资源版本管理，让你的agent在一个干净少干扰的提示词环境下对应对完成各种工作。

<br><br>



## 界面截图
### 1-首次初始化整理↓↓↓

| 资源 | 原位置处理 | 入库方式 |
| --- | --- | --- |
| 提示词 | 清空原内容 | 保存为可复用提示词模块 |
| Skill | 物理删除 | 备份到 Ageneat 资源库 |
| MCP | 用户级禁用 | 收录基础信息到资源库 |
| Plugin | 用户级禁用 | 收录基础信息到资源库，不管理安装与卸载 |

精简用户级配置，资源统一收录到 Ageneat 资源库。


整理过程会自动生成：<br>
· [ Previous setup · Claude ]<br>
· [ Previous setup · Codex ]<br>
如果需要你可以随时通过对应preset一键找回原本配置，或者把原本配置还原到某个正在进行中的项目里，从而保证老项目的稳定运行

<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/1.webp"><img src="./asset/readme/1.webp" alt="截图 1" width="480"></a><br>
      <strong># 初始化扫描</strong><br>扫描本地agent根目录资源，点击可以查看扫描结果详情
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/2.webp"><img src="./asset/readme/2.webp" alt="截图 2" width="480"></a><br>
      <strong># 初始化整理</strong><br>整理计划预览，确认后开始。 <br>会自动保存你当前配置，可快速找回应用
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/3.webp"><img src="./asset/readme/3.webp" alt="截图 3" width="480"></a><br>
      <strong># 新的提示词</strong><br>可快速搭建通用版提示词，支持自定义修改<br>可跳过
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/4.webp"><img src="./asset/readme/4.webp" alt="截图 4" width="480"></a><br>
      <strong># 开始Agenaet</strong><br>初始化整理结果汇总
    </td>
  </tr>
</table>
<br><br><br>

### 2-Agent配置界面↓↓↓

<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/5.webp"><img src="./asset/readme/5.webp" alt="截图 5" width="480"></a><br>
      <strong># Agent管理</strong><br>agent 用户级配置概览界面
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/6.webp"><img src="./asset/readme/6.webp" alt="截图 6" width="480"></a><br>
      <strong># Agent配置编辑</strong><br>Agent 用户级配置编辑界面
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/7.webp"><img src="./asset/readme/7.webp" alt="截图 7" width="480"></a><br>
      <strong># APIkey配置</strong><br>选择资源库中的APIkey，一键适配到agent，不需要复杂的参数选择
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/8.webp"><img src="./asset/readme/8.webp" alt="截图 8" width="480"></a><br>
      <strong># 共享技能目录管理</strong><br>通用目录会同时被多个Agent读取，不建议在这里放skill，会增加很多不必要的加载
    </td>
  </tr>
</table>
<br><br><br>

### 3-项目级配置↓↓↓

<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/9.webp"><img src="./asset/readme/9.webp" alt="截图 9" width="480"></a><br>
      <strong># 项目清单</strong><br>从本地文件或 GitHub 导入 Skill。
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/10.webp"><img src="./asset/readme/10.webp" alt="截图 10" width="480"></a><br>
      <strong># API key</strong><br>添加模型服务凭证，获取可用模型。
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/11.webp"><img src="./asset/readme/11.webp" alt="截图 11" width="480"></a><br>
      <strong># 资源预览卡片-预设</strong><br>鼠标悬浮标题，可快速预览资源核心信息，帮助你判断是否合适于项目
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/12.webp"><img src="./asset/readme/12.webp" alt="截图 12" width="480"></a><br>
      <strong># 资源预览卡片- skill</strong><br>悬浮卡片，快速预览skill的核心描述文档，支持md预览
    </td>
  </tr>
</table><br><br><br>

### 4-资源库管理界面↓↓↓
不只是管理资源，更帮你了解资源<br>
直观看到内容构成，及时剔除过时且低效臃肿的资源<br>
· 通过归档可以，临时隐藏不常用的资源<br>
· 所有路径点击都可以快速定位到原文件位置
<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/13.webp"><img src="./asset/readme/13.webp" alt="截图 13" width="480"></a><br>
      <strong># 提示词管理</strong><br>通过备注、tag快速分类，可以在资源库中实时编辑修改
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/14.webp"><img src="./asset/readme/14.webp" alt="截图 14" width="480"></a><br>
      <strong># skill管理</strong><br>查看skill大小，内部文件结构
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/15.webp"><img src="./asset/readme/15.webp" alt="截图 15" width="480"></a><br>
      <strong># 挖掘MCP工具清单</strong><br>这个MCP内部包含了138个tool，全部加载需要进8万token，
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/16.webp"><img src="./asset/readme/16.webp" alt="截图 16" width="480"></a><br>
      <strong># 模型能力清单</strong><br>fetch model后可以查看模型基础信息，了解输入、输出类型和上下文参数
    </td>
  </tr>
</table>
*模型信息还在努力完善中
<br><br><br>

### 5-资源新建&导入↓↓↓
支持新建：preset ｜ 提示词模块 ｜ MCP<br>
支持导入：skill ｜ plugin信息录入 ｜ APIkey
<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/17.webp"><img src="./asset/readme/17.webp" alt="截图 17" width="480"></a><br>
      <strong># skill 导入</strong><br>支持本地选择、拖拽、github下载、npx下载 ，多种方式批量导入
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/18.webp"><img src="./asset/readme/18.webp" alt="截图 18" width="480"></a><br>
      <strong># 截图 18 标题</strong><br>截图 18 的说明文字
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/19.webp"><img src="./asset/readme/19.webp" alt="截图 19" width="480"></a><br>
      <strong># 插件扫描</strong><br>扫描识别新增、卸载、错误的plugin信息
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/20.webp"><img src="./asset/readme/20.webp" alt="截图 20" width="480"></a><br>
      <strong># APIkey导入</strong><br>只需一次导入APIkey ，需要时智能化配置到各agent，需不要手动适配
    </td>
  </tr>
</table>
<br><br><br>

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

### 目前支持的Agent

- **Claude Code**：CLI
- **Codex**：CLI、Desktop App（桌面应用）

### 能力支持

| Agent | 提示词 | 技能 | MCP | 插件 | 项目独立 API Key |
| --- | --- | --- | --- | --- | --- |
| Claude | ✓ | ✓ | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ | ✓ | ✕ |

- 技能支持**复制**或**链接**：复制用于项目独立编辑，链接指向资源库中的技能本体。
- 插件配置仅切换已安装插件的启用状态，不负责安装插件。
- API 可用服务与模型取决于 Agent。配置写入成功不代表模型权限、账户余额或连通性已验证。
- 部分原生资源受保护，保护范围见[只读资源](./docs/cn/storage-and-safety.md#只读保护)。

### API Key Provider

目前支持 **Kimi、DeepSeek、OpenAI、Anthropic、Google Gemini、xAI、MiniMax、Qwen、智谱 / Z.ai**。

仅支持**直连模式**：使用 Provider 官方 API Key 连接官方接口，不支持聚合平台或第三方中转。可应用的 Provider 与模型取决于 Agent 的接口兼容性。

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

- [文档索引](./docs/cn/README.md)
- [配置编辑与 Preset](./docs/cn/configuration.md)
- [Agent Adapter 开发指南](./docs/cn/agent-adapters.md)
- [API 服务、模型与 Agent 配置规则](./docs/cn/api-providers-and-models.md)
- [构建、发布与更新](./docs/cn/release.md)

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

模型资料来自 [Models.dev](https://models.dev)，采用 MIT 许可证。数据来源、使用方式与许可证见[第三方开源声明](./THIRD_PARTY_NOTICES.md)。
