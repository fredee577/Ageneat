<h1 align="center">Ageneat</h1>

<p align="center">Manage resources and configurations for local AI Agents.</p>
<p align="center"><strong>Less global loading, more project-specific setups.</strong></p>

<p align="center">
  <img src="./asset/readme/hero.png" alt="Ageneat — resources configured for each project" width="960">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.1.2-blue" alt="Version 0.1.2">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="Platforms: macOS and Windows">
  <img src="https://img.shields.io/badge/built_with-Tauri_2-orange" alt="Built with Tauri 2">
  <img src="https://img.shields.io/badge/status-MVP-yellow" alt="Status: MVP">
</p>

<p align="center"><strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a></p>
<p align="center">
  <a href="https://github.com/fredee577/Ageneat/releases">Download</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#supported-agents">Supported Agents</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="https://github.com/fredee577/Ageneat/issues">Feedback</a>
</p>

Ageneat is a desktop app for organizing prompts, Skills, MCP servers, plugins, API keys, and Presets across Agents and projects. Keep shared configuration minimal and choose resources for each project’s tasks.

The project is in MVP development. Current release notes describe test builds; review each release’s limits before installing.

## Different projects, different setups

<table>
  <tr>
    <th>Project A · Development</th>
    <th>Project B · Copywriting</th>
    <th>Project C · Reading notes</th>
  </tr>
  <tr>
    <td valign="top">
      <strong>API</strong><br>Claude API<br><br>
      <strong>Skills</strong><br>Code review · Test writing<br><br>
      <strong>MCP</strong><br>GitHub<br><br>
      <strong>Preset</strong><br>Development
    </td>
    <td valign="top">
      <strong>API</strong><br>DeepSeek API<br><br>
      <strong>Prompts module</strong><br>Brand writing guidelines<br><br>
      <strong>Skill</strong><br>Copy editing<br><br>
      <strong>Preset</strong><br>Brand writing
    </td>
    <td valign="top">
      <strong>API</strong><br>Kimi API<br><br>
      <strong>Prompts module</strong><br>Reading notes guidelines<br><br>
      <strong>Plugins</strong><br>Web clipper · Citation manager
    </td>
  </tr>
</table>

Example configurations; resource names are illustrative. Project-specific API keys currently support Claude. Codex inherits user-level API settings.

## Core features

- **Resource Organization:** Scan and organize resources across Agents to reduce global loading.
- **Visual Configuration:** Review and adjust user and project settings via an intuitive UI.
- **Independent Setups:** Load only the Skills and resources each project needs.
- **Centralized Library:** Manage reusable prompts, Skills, MCP servers, plugins, and API keys in one place.
- **Preset Application:** Save common combinations as Presets and apply them instantly to new projects.

## Screenshots

Project Settings, Library, and Agent Settings screenshots will be added here.

<!-- 截图统一放入 asset/readme/，文件就绪后再添加图片引用，避免断图。 -->
<!-- 预留：asset/readme/project-settings.png、asset/readme/library.png、asset/readme/agent-settings.png。 -->

## Installation

Find available installers and release notes in [Releases](https://github.com/fredee577/Ageneat/releases).

| Platform | Architecture | Installer |
| --- | --- | --- |
| macOS | Apple Silicon | `.dmg` |
| macOS | Intel | `.dmg` |
| Windows | x64 | NSIS `.exe` |

- **macOS:** Open the matching `.dmg` and copy Ageneat to Applications.
- **Windows:** Run the installer. Current Windows builds have no OS code-signing certificate and may show a security warning.
- If a matching installer is unavailable, [run from source](#local-development).

## Quick start

1. Select an Agent and scan its existing resources.
2. Review the results and choose which resources to organize. Initial organization backs up the user-level files it will change.
3. Select a project, choose the resources its tasks need, and apply the configuration.
4. Save a common combination as a Preset to reuse in new projects.

Selected user-level Skills may be moved into Library; selected MCP servers and plugins may be disabled globally. Review the changes before starting organization.

## Supported Agents

| Agent | Prompts | Skills | MCP | Plugins | Project-specific API key |
| --- | --- | --- | --- | --- | --- |
| Claude | ✓ | ✓ | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ | ✓ | ✕ |

- Skills support **copy** for independent project edits or **link** to the Library original.
- Plugin configuration only enables or disables installed plugins. It does not install plugins.
- Supported API services and models depend on the Agent. A successful configuration write does not verify model access, account balance, or connectivity.
- Some native resources are protected. See [read-only resources](./docs/cn/readonly-resources.md) for the current list.

## Data and file changes

Ageneat stores resources and records locally. Agents continue to load files from their native configuration directories.

| Data | Location |
| --- | --- |
| Library | `~/.ageneat/library/` |
| User-level Agent records | `~/.ageneat/agents/<agentId>/agent-lock.json` |
| Shared Skills record | `~/.ageneat/agents/sharedskill/shared-skills-lock.json` |
| Project-level Agent records | `<project>/.ageneat/<agentId>/project-lock.json` |
| API key registry | `~/.ageneat/secrets/api-registry.json` |
| Initial organization backups | `~/.ageneat/backups/` |

`<agentId>` identifies an Agent, such as `claude` or `codex`.

- **File changes:** Organization and configuration can move Skills, write prompts and MCP settings, and change plugin enablement. Copy and link modes have different effects on later Skill edits.
- **API keys:** The registry stores keys in plaintext. Applying a key also writes it to the Agent’s native configuration. UI masking does not encrypt stored files. Keep the registry, native configuration, and recovery files out of public reports and version control.
- **Recovery:** Initial organization retains backups. Other operations use recovery records within their own scope; these do not provide a general undo history. Successful API configuration has no “undo last change” action.
- **Network access:** Features such as update checks, model-list requests, MCP tests, and online imports can contact external services. Credentials are used by the corresponding service operations.

## Documentation

Detailed documentation is currently in Chinese; the English README covers installation, basic use, and key limits.

- [Agent configuration and Skill copy/link modes](./docs/cn/agent-configuration.md)
- [Resource discovery](./docs/cn/resource-discovery.md)
- [Shared Skills](./docs/cn/shared-skills.md)
- [Preset scopes](./docs/cn/preset-scope.md)
- [API configuration](./docs/cn/api-configuration.md)
- [Read-only resources](./docs/cn/readonly-resources.md)
- [MCP connectivity and tool discovery](./docs/cn/mcp-connectivity-test.md)
- [Library archive](./docs/cn/library-archive.md)
- [Application updates](./docs/cn/app-updates.md)

## Local development

Requirements: Node.js `>=20.19.0` on the 20.x line, or `>=22.12.0`; Rust; and the native build dependencies required by Tauri 2 for your platform.

```bash
git clone https://github.com/fredee577/Ageneat.git
cd Ageneat
npm ci
npm run tauri dev
```

Validation:

```bash
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
```

Create a desktop bundle with `npm run tauri build`. Release targets and signing configuration are maintained in [the release workflow](./.github/workflows/release.yml); building from source does not imply a signed release installer.

## Feedback and contributions

Report bugs, request features, or flag resource-detection errors through [GitHub Issues](https://github.com/fredee577/Ageneat/issues). Include the app version, OS, Agent, and reproduction steps. Remove API keys and sensitive configuration before sharing files or logs.

For code contributions, follow [the development conventions](./AGENTS.md), describe the change, and include validation results.

## License

Ageneat is licensed under the [MIT License](./LICENSE).

Third-party dependencies and assets retain their respective licenses, including [Inter](./public/fonts/inter/license.txt) and [Provider logos](./asset/provider-logo/LICENSE).
