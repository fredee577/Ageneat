<p align="center">
  <img src="./asset/readme/logo.webp" alt="Ageneat Logo" width="96" height="96">
</p>
<h1 align="center">Ageneat</h1>
<br>
<p align="center">
  <img src="./asset/readme/0.webp" alt="Ageneat — Project-specific resource configuration" width="960">
</p>
<p align="center">A visual tool for managing and configuring user-level and project-level resources.</p>
<p align="center">Reduce global loading. Give every project its own independent capability set.</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.2.1-blue" alt="Version 0.2.1">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="Platform: macOS and Windows">
  <img src="https://img.shields.io/badge/built_with-Tauri_2-orange" alt="Built with Tauri 2">
  <img src="https://img.shields.io/badge/status-MVP-yellow" alt="Status: MVP">
</p>

<p align="center"><strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a></p>
<p align="center">
  <a href="https://github.com/fredee577/Ageneat/releases">Download</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#supported-agents">Supported Agents</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="https://github.com/fredee577/Ageneat/issues">Feedback</a>
</p>
<br><br>

<p align="center">
  <img src="./asset/readme/hero-3d-v4.webp" alt="Ageneat — Project-specific resource configuration" width="960">
</p>

Ageneat is a desktop app for simple, visual configuration at two levels:

<dl>
  <dd>
    <p><strong>User-level:</strong> Loaded globally · Applies to all sessions.</p>
    <p><strong>Project-level:</strong> Loaded only for tasks launched within the project path.</p>
  </dd>
</dl><br>

**How it works:**

<dl>
  <dd>
    <p>Initial scanning and organization help you simplify user-level configuration and keep only broadly useful settings.</p>
    <p>Give each project only the capabilities its tasks need. Leaner prompts can improve model focus and reduce token use and unnecessary reasoning.</p>
  </dd>
</dl><br>

I built Ageneat to help keep Agent setups lean as models improve. Workflows from just a few months ago can already feel bloated or outdated.

Models can now handle many tasks without extra Skills or plugins. Skills should evolve with them: focus on custom workflows and essential guidance, and refine that guidance as models improve.

**Ageneat** helps you streamline Agent setups, refine resources, and manage versions, so Agents can work with clear, focused instructions.

<br><br>

## Screenshots

### 1 - Initial Setup & Organization↓↓↓

| Resource | Original location changes | Saved to Library |
| --- | --- | --- |
| Instructions | Clear original file contents | Save as reusable instruction modules |
| Skills | Move or copy Skill files; remove or rebuild symbolic links | Store complete Skill files |
| MCP | Disable at user scope | Save complete MCP configuration |
| Plugins | Disable at user scope | Save plugin information only; no installation or uninstallation |

Streamlines user-level configurations and centralizes resources into the Ageneat Library.

The organization process automatically generates presets:<br>
· [ Previous setup · Claude ]<br>
· [ Previous setup · Codex ]<br>
Use these Presets to quickly reapply your previous configuration, or apply it to an existing project to retain its familiar setup.

<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/1.webp"><img src="./asset/readme/1.webp" alt="Screenshot 1" width="480"></a><br>
      <strong># Initial Scan</strong><br>Scans local agent root directories. Click to view scan details.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/2.webp"><img src="./asset/readme/2.webp" alt="Screenshot 2" width="480"></a><br>
      <strong># Organize Preview</strong><br>Preview the plan before proceeding. <br>Current configurations are automatically saved for quick recovery.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/3.webp"><img src="./asset/readme/3.webp" alt="Screenshot 3" width="480"></a><br>
      <strong># New Prompts</strong><br>Create general-purpose instructions and customize them. You can skip this step.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/4.webp"><img src="./asset/readme/4.webp" alt="Screenshot 4" width="480"></a><br>
      <strong># Start Ageneat</strong><br>Summary of the initial organization results.
    </td>
  </tr>
</table>
<br><br><br>

### 2 - Agent Configuration Interface↓↓↓

<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/5.webp"><img src="./asset/readme/5.webp" alt="Screenshot 5" width="480"></a><br>
      <strong># Agent Management</strong><br>Overview of user-level agent configurations.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/6.webp"><img src="./asset/readme/6.webp" alt="Screenshot 6" width="480"></a><br>
      <strong># Edit Agent Config</strong><br>Edit user-level agent configurations.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/7.webp"><img src="./asset/readme/7.webp" alt="Screenshot 7" width="480"></a><br>
      <strong># API Key Config</strong><br>Select an API key from the Library and apply it to an agent in one click. No complex parameter selection required.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/8.webp"><img src="./asset/readme/8.webp" alt="Screenshot 8" width="480"></a><br>
      <strong># Shared Skills Directory</strong><br>Directories read by multiple agents simultaneously. Placing skills here is not recommended as it causes unnecessary loading.
    </td>
  </tr>
</table>
<br><br><br>

### 3 - Project-Level Configuration↓↓↓

<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/9.webp"><img src="./asset/readme/9.webp" alt="Screenshot 9" width="480"></a><br>
      <strong># Project List</strong><br>Browse projects, review their resources, and resume previous sessions.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/10.webp"><img src="./asset/readme/10.webp" alt="Screenshot 10" width="480"></a><br>
      <strong># Edit Project Configuration</strong><br>Choose Library resources and arrange instruction modules for the project.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/11.webp"><img src="./asset/readme/11.webp" alt="Screenshot 11" width="480"></a><br>
      <strong># Resource Preview - Preset</strong><br>Hover over the title to quickly preview core resource information to determine project suitability.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/12.webp"><img src="./asset/readme/12.webp" alt="Screenshot 12" width="480"></a><br>
      <strong># Resource Preview - Skill</strong><br>Hover to quickly preview the skill's core description document. Supports Markdown preview.
    </td>
  </tr>
</table><br><br><br>

### 4 - Library Management Interface↓↓↓
Understand what each resource contains and how it is used.<br>
Visualize content composition and promptly remove outdated, inefficient, or bloated resources.<br>
· **Archive** to temporarily hide infrequently used resources.<br>
· Click any path to quickly locate the original file.
<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/13.webp"><img src="./asset/readme/13.webp" alt="Screenshot 13" width="480"></a><br>
      <strong># Prompt Management</strong><br>Quickly categorize via notes and tags. Edit and modify directly in the Library.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/14.webp"><img src="./asset/readme/14.webp" alt="Screenshot 14" width="480"></a><br>
      <strong># Skill Management</strong><br>View skill size and internal file structure.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/15.webp"><img src="./asset/readme/15.webp" alt="Screenshot 15" width="480"></a><br>
      <strong># MCP Tool List</strong><br>This example MCP exposes 138 tools, with an estimated total of nearly 80,000 tokens for their definitions.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/16.webp"><img src="./asset/readme/16.webp" alt="Screenshot 16" width="480"></a><br>
      <strong># Model Capabilities</strong><br>Fetch models to view available input/output types and context limits.
    </td>
  </tr>
</table>
*Available model details vary by provider.*
<br><br><br>

### 5 - Create & Import Resources↓↓↓
**Create:** Presets | Prompt Modules | MCPs<br>
**Import:** Skills | Plugin Info | API Keys
<table border="1" cellspacing="0" cellpadding="8">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/17.webp"><img src="./asset/readme/17.webp" alt="Screenshot 17" width="480"></a><br>
      <strong># Import Skills</strong><br>Batch import via local selection, drag-and-drop, GitHub download, or npx download.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/18.webp"><img src="./asset/readme/18.webp" alt="Screenshot 18" width="480"></a><br>
      <strong># Create a Preset</strong><br>Combine instruction modules, Skills, plugins, and MCPs into a reusable setup.
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/19.webp"><img src="./asset/readme/19.webp" alt="Screenshot 19" width="480"></a><br>
      <strong># Plugin Scan</strong><br>Scan and identify new, uninstalled, or erroneous plugin information.
    </td>
    <td width="50%" align="center" valign="top">
      <a href="./asset/readme/20.webp"><img src="./asset/readme/20.webp" alt="Screenshot 20" width="480"></a><br>
      <strong># Import API Keys</strong><br>Import an API key once and apply it to various agents as needed. No manual matching required.
    </td>
  </tr>
</table>
<br><br><br>

## Installation

Check [Releases](https://github.com/fredee577/Ageneat/releases) for available installers and release notes.

| Platform | Architecture | Installer |
| --- | --- | --- |
| macOS | Apple Silicon | `.dmg` |
| macOS | Intel | `.dmg` |
| Windows | x64 | NSIS `.exe` |

- **macOS**: Open the corresponding `.dmg` and drag Ageneat to "Applications".
- **Windows**: Run the installer. Current Windows builds are not code-signed, which may trigger security warnings.
- If an installer is unavailable, you can [run from source](#local-development).

## Quick Start

1. Select an Agent and scan existing resources.
2. Review results and select resources to organize. The first run will back up user-level files scheduled for modification.
3. Select a project and configure the required resources, then apply.
4. Save common combinations as Presets for reuse in new projects.

Selected user-level skills may be moved to the Library, and MCPs/plugins may be globally disabled. Please review the scope of changes before organizing.

## Supported Agents

### Currently Supported Agents

- **Claude Code**: CLI
- **Codex**: CLI, Desktop App

### Feature Support

| Agent | Prompts | Skills | MCP | Plugins | Project-specific API Key |
| --- | --- | --- | --- | --- | --- |
| Claude | ✓ | ✓ | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ | ✓ | ✕ |

- Skills support **Copy** or **Link**: Copy is for independent project editing; Link points to the original skill in the Library.
- Plugin configuration only toggles the enabled state of installed plugins; it does not handle installation.
- Available APIs and models depend on the Agent. Successful configuration does not guarantee model permissions, account balance, or connectivity.
- Some native resources are protected. See [Read-only Protection](./docs/en/storage-and-safety.md#read-only-protection) for details.

### API Key Providers

Currently supports **Kimi, DeepSeek, OpenAI, Anthropic, Google Gemini, xAI, MiniMax, Qwen, Zhipu / Z.ai**.

Only **direct connection mode** is supported: using official API keys to connect to official endpoints. Aggregator platforms or third-party proxies are not supported. Applicable providers and models depend on the Agent's interface compatibility.

## Data & File Changes

Ageneat stores resources and records locally. Agents still load files from their native configuration directories.

| Data | Path |
| --- | --- |
| Library | `~/.ageneat/library/` |
| User-level Agent Records | `~/.ageneat/agents/<agentId>/agent-lock.json` |
| Shared Skills Record | `~/.ageneat/agents/sharedskill/shared-skills-lock.json` |
| Project-level Agent Records | `<project>/.ageneat/<agentId>/project-lock.json` |
| API Key Registry | `~/.ageneat/secrets/api-registry.json` |
| Initial Organization Backups | `~/.ageneat/backups/` |

`<agentId>` is the Agent identifier, such as `claude` or `codex`.

- **File Changes**: Organizing and configuring may move skills, write prompts and MCP configs, and toggle plugin states. The impact of subsequent skill edits depends on whether it is a copy or a link.
- **API Keys**: The registry file is stored in plain text; applying a key also writes it to the Agent's native config. UI masking does not equal file encryption. The registry, native configs, and backup files should not be uploaded to public feedback or version control.
- **Recovery Scope**: The first-time organization keeps a backup. Other operations use their respective scope's recovery records; there is no universal undo history. There is no "undo last config" option after an API is successfully configured.
- **Network Access**: Features like update checks, model list fetching, MCP testing, and online import may access external services. These operations use the credentials of the respective service.

## Documentation

- [Documentation Index](./docs/en/README.md)
- [Configuration & Presets](./docs/en/configuration.md)
- [Agent Adapter Development Guide](./docs/en/agent-adapters.md)
- [API Providers, Models & Agent Rules](./docs/en/api-providers-and-models.md)
- [Build, Release & Update](./docs/en/release.md)

## Local Development

Requirements: Node.js `>=20.19.0` (20.x) or `>=22.12.0`; Rust; and Tauri 2 native build dependencies for your platform.

```bash
git clone https://github.com/fredee577/Ageneat.git
cd Ageneat
npm ci
npm run tauri dev
```

Validation commands:

```bash
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
```

Run `npm run tauri build` to generate desktop installers. See the [Release Workflow](./.github/workflows/release.yml) for targets and signing configs. Local builds do not represent officially signed installers.

## Feedback & Contributing

Report bugs, suggest features, or provide feedback on resource recognition via [GitHub Issues](https://github.com/fredee577/Ageneat/issues). Please include the app version, OS, Agent, and reproduction steps. Remove sensitive info like API keys before sharing logs or files.

For code contributions, please follow the [Development Guidelines](./AGENTS.md) and include validation results.

## License

Ageneat is licensed under the [MIT License](./LICENSE).

Third-party dependencies and assets retain their respective licenses, including [Inter](./public/fonts/inter/license.txt) and [Provider Logos](./asset/provider-logo/LICENSE).

Model metadata is sourced from [Models.dev](https://models.dev) under the MIT License. See [Third-party Notices](./THIRD_PARTY_NOTICES.md) for attribution, usage, and licenses.
