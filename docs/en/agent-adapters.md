# Agent Adapter development

English | [简体中文](../cn/agent-adapters.md)

Start here when adding an Agent. Adapters interpret native rules; shared flows must not branch on Agent names.

Quick links: [Integration steps](#adding-an-agent) · [Checklist](#integration-checklist) · [Instructions](#instruction-file-types) · [Plugin validation](#plugin-availability-validation) · [Sessions](#projects-and-sessions)

## Responsibilities and files

| Location | Purpose |
| --- | --- |
| `src/adapters/agent-discovery.json` | Installation candidates, CLI commands, Desktop identities, and version detection |
| `src/adapters/agent-boundaries.json` | Native roots, read/write boundaries, Instruction types, sessions, and API fields |
| `src/adapters/<agent-id>/` | JSON / TOML / Markdown parsing, precedence, enable/disable rules, and plans |
| `src/app/agent-config.json` | Names, logos, editions, and UI exceptions |
| `src/domain/providers/integrations/<agent>.json` | API authentication capabilities, protocol priority, and model selection |

`configDirectory` and `scanRoot` must match; tests verify this.
Declare read scopes, default write targets, and compatibility directories separately. Never infer the write target from the first array item.
Rust reads the same boundary declarations but independently validates every request.

## Adding an Agent

1. Confirm identity, installation methods, and default configuration directories. Record official sources and verification dates.
2. Declare user and project resource capabilities. Explicitly omit unsupported capabilities or mark them unsupported.
3. Implement native parsing, identity matching, precedence, and bounded write plans.
4. Connect installation discovery, project/session reads, resource editing, and configuration previews.
5. Test declaration consistency, read failures, conflicts, and out-of-bounds rejection.
6. Validate on target platforms. List an Adapter as supported only after implementation and verification.

Do not copy unknown fields from another Agent. Official platform support does not mean Ageneat has implemented it.

## Integration checklist

### 1. Identity and installation

- [ ] Stable `agentId`, display name, logo, CLI / Desktop editions, and supported operating systems.
- [ ] Official installation links, verification dates, package names, and entry points by channel. Distinguish documentation from observed behavior.
- [ ] Command names, default install paths, PATH lookup, and common version-manager candidates.
- [ ] Side-effect-free version command, product identity pattern, and output samples. Reject unrelated programs with the same name.
- [ ] Desktop app name, Bundle ID / package identity, executable, and bundled CLI path, with samples for each platform.
- [ ] Default configuration root, environment overrides, and whether Ageneat supports them. Do not silently expand directory scope.
- [ ] Ways to distinguish installations, leftover caches, broken symlinks, permission failures, and timeouts.

### 2. Projects and sessions

- [ ] Project sources: configuration registry, session history, or other official data, with exact locations and formats.
- [ ] Fields for project paths, session IDs, and update times; handling of archived, duplicate, and compressed records.
- [ ] User/project scopes, invalid-path filtering, read-count and size limits.
- [ ] Whether CLI and Desktop share configuration and project records; deduplication identity and source ownership.
- [ ] Sources added or removed when installation state changes. Shared projects must survive removal of one source.

### 3. Resource types

For each Instruction, Skill, MCP, Plugin, and API configuration capability:

- [ ] User/project support; native main directory or file, compatibility read paths, and default write target.
- [ ] Native file names and formats such as JSON / JSONL / TOML / Markdown; encoding, parsing, and error handling.
- [ ] Identity, name, description, version, and enabled-state fields and defaults.
- [ ] File and field precedence, replace/merge behavior, name conflicts, references, and symlink rules.
- [ ] Native enable/disable/delete semantics. Use read-only access when safe writes are unavailable.
- [ ] API environment variables, authentication fields, endpoint, model mapping, and scope. Preserve unrelated configuration.
- [ ] Read/write allowlists, backups, hashes, and recovery boundaries. The Adapter interprets native layouts; Rust validates independently.

### 4. Integration validation

- [ ] A valid installation with its default configuration directory enters the active Agent set.
- [ ] Installation alone, leftover configuration alone, an unrelated same-name program, or a broken link does not satisfy full discovery.
- [ ] Timeouts and permission failures are not uninstalls and must not erase the last reliable state.
- [ ] Deduplicate multiple installation channels. Detect CLI/Desktop independently but deduplicate shared sources.
- [ ] Keep Agent registration, discovery rules, and path boundaries consistent. Test scanning and actual write plans.
- [ ] Cover valid/damaged resources, main/compatibility directories, out-of-bounds reads/writes, and recovery failures.
- [ ] Verify that project reads follow changes in the active Agent set. Removing a source never deletes native files or Library content.

## Identity and native targets

Use stable IDs such as `claude` and `codex`, without CLI / Desktop suffixes.
Keep native file names, environment variables, and third-party identifiers unchanged.

| Resource | Claude user scope | Codex user scope |
| --- | --- | --- |
| Main Instruction | `~/.claude/CLAUDE.md` | Default `~/.codex/AGENTS.md`; the Adapter preserves read precedence for existing overrides |
| Skill | `~/.claude/skills/` | `~/.codex/skills/` |
| MCP | `~/.claude.json` → `mcpServers` | `~/.codex/config.toml` → `mcp_servers` |
| Plugin | `~/.claude/settings.json` → `enabledPlugins` | `~/.codex/config.toml` → `plugins` |

Claude's main project Skill directory is `.claude/skills`. Codex uses `.codex/skills` and also reads `.agents/skills` for compatibility.
For duplicate names, prefer the main directory. Write new configuration there without migrating compatibility directories.

## Installation discovery

Initialization can scan Agents whose default configuration directories exist even when installation is unconfirmed.
Daily use requires both a valid installation and the default configuration directory. Keep these criteria separate.

- If the default CLI command succeeds, use its version without scanning fallback executables.
- Otherwise inspect declared fallback entries and bundled CLIs. Deduplicate real paths and validate identity with the version command.
- Choose the valid executable with the newer semantic version. A fallback does not change the failed status of the default command.
- Do not scan arbitrary disk locations, inspect WSL/remote environments, or create configuration directories automatically.
- On macOS, use Applications and Spotlight and verify Bundle IDs without launching Desktop.
- On Windows, use candidate paths, version information, and declared Appx registrations.
- CLI detection is limited to 8 seconds and 64 KiB. `available` does not imply authentication, network access, or session creation capability.
- `launch.status` is available / commandNotFound / executionFailed / timeout. Timestamps use UTC.
- Manual initialization adjustments change installation state, not command detection. Clear the old version while preserving path evidence.
- Background checks update automatic results in daily use. Failures retain the last reliable display rather than implying an uninstall.
- Changes in the active set clear display caches, not native files or Library content.

Launch-command detection gets the user environment through a background Shell / PowerShell. Platform execution is not Agent-specific Adapter business logic.
See [discovery declarations](../../src/adapters/agent-discovery.json) for installation channels and candidates.

## Instruction file types

`AgentAdapter.instructionTypes` is a read-only array. Each item describes a file type:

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

| Field | Meaning |
| --- | --- |
| `id` | Type identifier unique within the Adapter |
| `targets.user` | User target, relative to the user directory |
| `targets.project` | Project target, relative to the project root |
| `kind: file` | Fixed path and file name |
| `kind: directory` | Custom file names within the declared directory |
| `extension` | Allowed file extension |
| `allowSubdirectories` | Whether subdirectories are allowed |

An omitted scope is unsupported. Paths reuse `agent-boundaries.json`; a type declaration does not mean the file exists.

### Current declarations

| Agent | id | User path | Project path | kind |
| --- | --- | --- | --- | --- |
| Claude | main | `.claude/CLAUDE.md` | `.claude/CLAUDE.md` | file |
| Claude | rule | `.claude/rules` | `.claude/rules` | directory |
| Codex | main | `.codex/AGENTS.md` | `AGENTS.md` | file |

Claude `rule` uses `extension: '.md'` and `allowSubdirectories: true`.

Fixed files and custom directory targets can coexist. Omitted scopes are unsupported.
See [configuration editing](configuration.md#instruction-files-and-modules) for drafts.

## Resource plan contract

- `configurationResourcePaths` supplies target paths.
- `configurationModifiedResources` returns differences using shared comparison rules.
- `configuration-conflicts.ts` reuses conflict, retention, and Skill write rules.
- `retainedPaths` declares retention only; it grants no arbitrary file access.
- `inspect_configuration` checks only managed outputs. It may return content needed for MCP entry comparison to the Adapter.
- Match Plugins by full native identifier, never by display name or an inferred Library ID.
- Rust rechecks read-only restrictions, input snapshots, source hashes, and write scopes.

## Plugin availability validation

`validatePluginAvailability` in `application/plugin-validation.ts` returns `PluginValidationResult`.
It validates only user-level installation and configuration. It neither writes nor probes runtime capability.

Callers supply a restricted `NativeScanResult`, configuration root, and `inspectedPaths`.
A directory represents a recursively inspected scope; a file path must match `sourcePath`.
Optional `identifiers` limits targets. Uninspected, skipped, broken-link, or unreadable entries are not proof of absence.

| Field | Meaning |
| --- | --- |
| `installationCheck.passed` | Installation checks passed |
| `configuration.status` | enabled / disabled / unconfigured / readFailed |
| `passed` | Installation passed and configuration is explicitly enabled or disabled |
| `issues` / `incomplete` | The batch contains unfinished or inconclusive checks |

| Agent | Installation checks | Configuration checks |
| --- | --- | --- |
| Claude | Unique user installation record, cache path, actual files, and optional manifest identity | Boolean values in `settings.json.enabledPlugins` |
| Codex | Local package matching the configured identifier, unique actual package, and valid manifest name | Boolean values in `config.toml.plugins.enabled` |

- Claude permits a missing manifest when registration and files are valid. Multiple records must not be used to guess the current version.
- Codex merges aliases such as latest that resolve to one real directory. Multiple actual packages are ambiguous.
- Codex supports root `plugin.json` and `.codex-plugin/plugin.json`. Missing, out-of-bounds, or unreadable manifests fail validation.
- Do not interpret strings true / false / enabled as booleans. Invalid formats return readFailed with a reason.
- Do not check component content completeness, compare registration and manifest versions, or validate MCP connectivity or authentication.
- Passing installation checks does not prove installation-manager registration or successful execution. Cached snapshots are not fresh validation results.

## Projects and sessions

### Claude project sources

Read both session history in `~/.claude/projects` and the `projects` registry in `~/.claude.json`. Declare the latter through `projectHistoryIndex` and use restricted index reads. The Claude Adapter interprets native fields.

Merge by project path. Registered projects without history show 0 sessions; do not infer counts or activity times from `lastSessionId`. Keep directory checks, missing-directory filtering, and user hiding rules unchanged. A missing registry does not block history discovery. On read or parse failure, retain discovered projects and mark discovery incomplete.

### Codex compressed history

Discover projects from both `.jsonl` and `.jsonl.zst` under default `.codex/sessions/YYYY/MM/DD/`, retaining main-session identity checks, archive exclusion, and project filtering. Deduplicate by session ID and prefer uncompressed files when both exist. Rust uses its built-in Zstandard decoder, without terminal commands or extracted files.

Scanning decodes only the first 64 KiB of compressed files and truncates to complete records. Do not decode the entire file to read its end; when truncated, sort by the retained file modification time. Damaged or unreadable files mark scanning incomplete without blocking others. Detail reads limit decoded content to 64 MiB and the decoding window to 128 MiB, retaining native path and content hash checks.

Session cards obtain resume targets and deletion permissions through `SessionActions`. Supported resume targets remain terminal commands and app deep links. The Adapter interprets sources and supplies action policies. Application passes project sessions and scan completeness into those policies; UI does not branch on Agent names.

### Codex session actions

- Treat `vscode` and `exec` sources from `Codex Desktop`, and `vscode` from `codex_work_desktop`, as Desktop.
- Treat `cli` from `codex-tui` as CLI. Other sources remain unknown. Subagents are not project main sessions.
- If a project contains any Desktop main session, all cards use `codex://threads/<sessionId>`, including CLI sessions in mixed projects. Hide deletion. Each card opens its own ID, never another session's ID.
- CLI-only projects retain terminal resume and single-file deletion. Disable deletion for incomplete scans or unknown sources. Confirmed CLI sessions can still resume through the terminal.
- Native system handling opens deep links without a terminal. On macOS, Copy currently supplies `open "codex://threads/<sessionId>"`. Disable copying the resume command when resume is unavailable.

Source and deep-link boundaries are declared in the Adapter's `agent-boundaries.json`. The native layer independently validates against those declarations: reread restricted history to verify main sessions in the same project, reject deletion for Desktop/unknown/incomplete projects, and require the deep-link ID to exactly match the session file ID. Deletion still validates paths, symlinks, and content hashes; UI permissions are not trusted.

This feature does not call native archive/delete commands or modify session metadata. Claude retains terminal resume and main-session-file deletion, without project purge. Tests use only temporary directories and fixtures.

### Windows terminal launch

- The platform layer reads the PowerShell profile environment, resolves CLI through PATH/PATHEXT, and directly creates a CLI console process using Rust argument lists. Never interpolate user arguments into PowerShell or `cmd /c` scripts.
- `.exe`, `.cmd`, and `.bat` use their Rust standard-library argument encoding, preserving empty arguments, quotes, Chinese characters, spaces, and command metacharacters. Return errors for missing commands or system-rejected arguments. Keep session source, argument, and directory validation.
- CLI runs in a separate console that closes when it exits, without an extra `PowerShell -NoExit` prompt. The macOS Terminal/AppleScript branch is unchanged.
- Regression tests use temporary native programs and batch forwarders to verify received arguments, working directory, and environment without starting real Agent sessions.

## Official references

These are retained integration sources, not evidence of current on-device platform verification.

- [Claude Code installation](https://code.claude.com/docs/en/setup)
- [Codex CLI installation](https://learn.chatgpt.com/docs/codex/cli)
- [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-basic)

Discovery declarations define actual npm, Homebrew, WinGet, and other candidates.
Custom installation paths rely on PATH; do not traverse every package-manager directory.
Version caches left by an uninstalled Claude entry are not independent installation evidence.

## Validation requirements

- Declaration consistency: discovery roots, scan roots, default targets, and write allowlists.
- Resource formats: valid, damaged, missing, duplicate identities, and read failures.
- Scope isolation: user, project, compatibility directories, and read-only resources.
- Execution safety: stale snapshots, linked parents, out-of-bounds access, and recovery failures.
- Platform behavior: path aliases, CLI/Desktop sources, and installation detection errors.

For shared resource rules, check Project, Agent, and Shared together. See [development](development.md#validation-commands) for commands.

## Pi Adapter

Based on the official Pi 1.8.0 configuration contract. Uses the default `~/.pi/agent` and `<project>/.pi` directories.

| Resource | User scope | Project scope |
| --- | --- | --- |
| Main Instruction | `~/.pi/agent/AGENTS.md` | `<project>/AGENTS.md` |
| System prompts | `~/.pi/agent/SYSTEM.md`, `APPEND_SYSTEM.md` | `<project>/.pi/SYSTEM.md`, `APPEND_SYSTEM.md` |
| Skill | `~/.pi/agent/skills` | `<project>/.pi/skills`; also reads `.agents/skills` |
| MCP | `~/.pi/agent/mcp.json` → `mcpServers` | `<project>/.pi/mcp.json` → `mcpServers` |
| Package / Extension | `~/.pi/agent/settings.json` | `<project>/.pi/settings.json` |
| Models and API keys | `~/.pi/agent/models.json` → `providers.ageneat` | No project credentials; uses user model definitions |
| Sessions | `~/.pi/agent/sessions/<directory>/*.jsonl` | Matches projects using the session header's `cwd` |

Within each directory, the first available main Instruction wins: `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, then `CLAUDE.MD`. Edits target that active file. `compatiblePaths` declares these fixed aliases.

Packages map to Plugins. Standalone Extensions use the `extension:<source>` identifier. Relative user sources become `~/.pi/agent/...` when added to a project, preserving their location.

- Disabling a Package keeps `source` and sets all four resource filters to `[]`.
- `usercustomsrestore` stores the previous filters in the same entry. Restore preserves the difference between omitted fields and empty arrays.
- Repeated disable operations keep the saved values. External changes or invalid restore data stop that write.
- Explicit Extensions use native `+path` / `-path` entries. Their files remain intact.
- File Packages, `autoload: false`, and wildcard Extensions have no switch. Initialization skips sources it cannot safely manage.

Rust independently reconstructs switch changes through the `resourceFilters` declaration, checking hashes, scope, and content. User and project configuration paths are declared separately.

Model changes write only `models.json`. They do not read or modify `auth.json`, or change the default model in `settings.json`. The dedicated `ageneat` Provider slot preserves other Providers. Select the configured model in Pi.

Current limits: custom configuration roots, custom session directories, local packages outside the supported roots, and auto-discovered Extensions without explicit `settings.json` entries are not managed. Built-in Extensions are excluded. Importing a Package does not install or uninstall it.

Official references: [Configuration](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/configuration.md), [Packages](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/packages.md), [Models](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/models.md), [MCP](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/mcp.md).

Plugin discovery is separate from import validation. The adapter uses `pluginLibraryResourceId` for both list matching and import, without generating full snapshots during discovery. Pi user lists read configuration and package manifests; disabled entries remain visible. Missing or mismatched installations cannot be toggled. Import rereads sources and builds full snapshots, with native path, hash, and Library checks.

### Pi Package resource switches

- Agent and Project Overview share one expandable Package component, grouped by Extensions, Skills, Prompts, and Themes
- Expansion reads names and manifests on demand; dependency trees and script bodies are excluded
- The Adapter interprets manifests and native filters; the UI only renders resources and switches
- Child edits replace filters with exact `-relative/path` exclusions, preserving other current states. Empty lists remove the field. No restore record is created; newly added package resources load by default
- Create `usercustomsrestore` only when explicit resource filters exist before disabling; enabling the Package restores that selection. Default loading needs no restore record. If restoration still enables no children, use package defaults. A default enabled package uses a string; unrelated fields are preserved
- Each change refreshes configuration and inventory; native execution independently checks filter boundaries and hashes, backs up, and verifies writes
- Incomplete inventories remain read-only; Package files and `auth.json` are never modified

Pi standalone extensions follow the settings of the current scope. Relative, absolute, and home-relative references to the same resolved file appear once; an exclusion makes the merged entry disabled. Toggling updates all matching references while preserving their original path spelling. Same-named extensions at different paths, including package resources, remain separate.

## Model presets and native writes

Three layers keep Agent integrations from duplicating recommendations:

| Layer | File | Responsibility |
| --- | --- | --- |
| Shared recommendations | `src/domain/providers/integrations/generic.json` | Ordered models per service, first as the default candidate, up to 5 configuration slots |
| Integration mode | `src/domain/providers/integrations/<agent>.json` | `generic` uses shared recommendations; `roleMapping` defines models for roles |
| Native writes | `src/adapters/agent-boundaries.json` | Paths, field mappings, protocols, and native catalog capabilities |

Real example: `deepseek-payg` recommends `deepseek-flash` and `deepseek-v4-pro`. Codex and Pi read the same recommendations. Claude retains its role mapping, such as Opus to `deepseek-v4-pro`.

Recommendations are not an allowlist. User choices take priority; Fetch only refreshes choices. Catalog requests allow up to 5 unique models and must include the default model. Rust independently validates models, protocols, and filesystem safety.

Codex generates native catalogs from Adapter declarations and shared model metadata. Multi-model writes require complete catalog metadata. Pi writes selected model lists to `models.json`; default-model and reasoning writes remain separate follow-up work, without changing `auth.json`.

Pi reuses AgentSettings in the middle Agent panel for “Trust new projects by default”: enabled writes `defaultProjectTrust: "always"` to `~/.pi/agent/settings.json`; disabled writes `"ask"`. Missing values and `"never"` display as off. Saved `trust.json` decisions are unchanged; the setting applies on the next Pi launch.
