# Architecture and configuration

English | [简体中文](../cn/architecture.md)

Ageneat stores reusable resources in Library and applies them to Agents or projects as needed. Library, native configuration, and management records remain separate.

## Core concepts

| Concept | Meaning |
| --- | --- |
| Library | Reusable resources. Importing does not apply them |
| Native configuration | Files and entries the Agent reads |
| Lock | Managed references, output ownership, and comparison baselines |
| Preset | A reusable configuration, not a file backup |
| Adapter | Parses native formats, declares capabilities, and plans changes |

## Responsibilities

| Layer | Responsibility | Boundary |
| --- | --- | --- |
| React / UI | Display, interaction, drafts, and UI state | Does not run scan, organization, or recovery workflows |
| application | Prechecks, plans, conflicts, and workflows | Depends on interfaces; testable without React |
| Adapter | Native paths, formats, fields, and enable/disable rules | No UI dependency or user keys |
| app | Wires Adapters, services, and Tauri interfaces | Does not duplicate business rules |
| Rust | Restricted reads, storage, execution, and recovery | Independently validates paths, links, hashes, and permissions |
| platform | System paths, processes, permissions, and links | No Agent-specific business branches |

Reuse bounded execution requests. Do not build a general engine for hypothetical needs.
See [AGENTS.md](../../AGENTS.md) for naming and code conventions.

## Configuration files

| Location | Purpose |
| --- | --- |
| [resource-policy.json](../../src/app/resource-policy.json) | Scan, import, and management permissions. `globalRules` match resource types; `agentRules` add `agentId`; `topRules` match `agentId + kind + resourceId`. `scan` and `import` control discovery and import. `access` is `managed` or `readOnly` |
| [agent-config.json](../../src/app/agent-config.json) | Agent information, user/project resource scopes, plugin child capabilities, API configuration scopes and UI exceptions. Native semantics remain in adapters |
| [agent-discovery.json](../../src/adapters/agent-discovery.json) | Default directories, CLI candidates, Desktop names/Bundle IDs, bundled CLI paths, and launch commands. `cliPaths` accepts a single-level `*`. `launch.versionPattern` extracts a semantic version through the named group `version` |
| [agent-boundaries.json](../../src/adapters/agent-boundaries.json) | Native scan roots, Instruction/Skill paths, session locations, and launch arguments. Changes must match Adapter and Rust validation; this is not an arbitrary path allowlist |
| `~/.ageneat/setting.json` | Local preferences and runtime state. `resourcePolicy.rules` overrides scan/import policy; `agentInstallations` stores discovery results. Window, project filter, and initialization fields have their own owners. Do not treat detection results as system policy |
| `~/.ageneat/library/presets/*.json` | Reusable resource configurations, read from the directory. Prefer editing in the app. Manual edits must follow the [Preset contract](../../src/contracts/preset.ts) |

Resource kinds include `instruction`, `skill`, `plugin`, and `mcp`. Built-in rule changes ship with a new build. JSON embedded in Rust requires rebuilding the native app. Disk settings and Presets take effect when their feature reloads them; live refresh is not guaranteed.

## Scan policy example

Add this to `agentRules` in `resource-policy.json`:

```json
{ "agentId": "codex", "kind": "plugin", "scan": true, "import": false }
```

This allows Codex Plugin scanning, but excludes organization, import, and initial agent-lock registration. For a local override, use `setting.json.resourcePolicy.rules`.

- Resolve `scan` and `import` separately: **user rules → topRules → agentRules → globalRules → allow by default**.
- User rules match `agentId + kind`.
- More specific matches take precedence within a level.
- `topRules` takes precedence only among built-in rules. User rules can still override scan/import switches.
- Any matching `readOnly` rule keeps the resource protected. Users cannot remove built-in read-only protection.

## Defaults maintained in code

| Location | Content |
| --- | --- |
| [neat-mode-selection.ts](../../src/application/neat-mode-selection.ts) | Neat Mode defaults, resource selection, and the rule to exclude Instructions below 1500 tokens |
| [new-instruction-preset.ts](../../src/domain/new-instruction-preset.ts) | New Instruction text, groups, and languages |
| [preferences.ts](../../src/contracts/preferences.ts) | Preference fields and defaults; Settings owns the UI |
| [Claude Adapter](../../src/adapters/claude) / [Codex Adapter](../../src/adapters/codex) | Native parsing, resource identity, sessions, and write rules not expressed in JSON |

- There is no separate `config-policy.json`, `scan-organize-policy.json`, or Mode JSON.
- `secrets/api-registry.json` stores API keys.
- `project-lock.json` and `agent-lock.json` track applied configurations; neither is a global policy file.
- Library does not use `registry.json`.

## Agent identity

`claude` and `codex` are stable identities. CLI and Desktop are editions.
Keep native directory names, filenames, and third-party identifiers unchanged. See the [Adapter guide](agent-adapters.md).

## Maintaining rules

- Keep native behavior in Adapters and cross-scope workflows in application.
- Rust also validates permissions, paths, and write scope.
- Give each rule one authoritative section. Link to it from other topics.
- Describe current behavior. Keep release history in `../releases/`, not development notes.

## Agent capability declarations

`agent-config.json` is the single source for managed resource and API scopes. `resources.user/project` drives Overview sections, picker candidates and automatic discovery. Omitted categories are not managed. API integrations retain protocol and service mappings without duplicating scope declarations.

Registration validates required implementations and binds API scopes. Application entry points check resource scope before configuration and plugin operations. Rust independently validates paths, hashes and writes, and reads the same bundled API scope declarations.

`plugin.children` enables expansion; `toggle: false` is view-only. Adapters return package state, saved selections and editability. An empty discovery `skillRoot` skips skill scanning; nonempty paths retain native boundary validation. Hermes remains draft-only and is not registered.
