# Editing and applying configuration

English | [简体中文](../cn/configuration.md)

Project, Agent, and Shared use the same resource picker, drafts, prechecks, and execution flow. Each has its own paths, Lock, and refresh scope.

## Scopes

| Scope | Target | Differences |
| --- | --- | --- |
| Project | Project directory | Project resources, Git ignore rules, and the first session |
| Agent | Adapter user directory | User-level resources and Agent settings shortcuts |
| Shared | `~/.agents/skills/` | Skills only; checks related links before removal |

Home and aliases resolving to Home use user-level configuration only. Project history remains visible, but project configuration actions are hidden.
Ordinary subdirectories of Home can be projects. Native execution validates this again and rejects project writes to Home.

## From editing to applying

Choose resources → edit draft → Apply precheck → resolve conflicts → confirm plan → execute → refresh.

- Add, remove, restore, reorder, and rename affect only the draft. Cancel writes nothing.
- Preserve unmanaged native resources. A failed configuration read is not an empty configuration.
- Recheck sources, targets, and Library before writing. Reject stale plans.
- Update Lock only after file operations succeed. See [Storage and safety](storage-and-safety.md) for recovery.
- Overview follows Lock order, then appends discovered items. Edit shows unmanaged items before selected items.
- Existing items pending removal keep their position when restored. New items follow selection order.
- Skip unmanaged ordinary directories without `SKILL.md`. Permission errors, broken links, and damaged managed resources must not be treated as ordinary directories.

Entry points: `configuration-resources.ts`, `project-write.ts`, `agent-configuration.ts`, and `shared-skills.ts`.
Adapters produce native rules; Rust validates them independently.

## Instruction files and modules

Use the main file by default. Add files when the Adapter supports other types; rename them when custom names are supported.
New modules go into the selected file. Modules can be reordered or moved between files only within the Instruction group.
See [Instruction file types](agent-adapters.md#instruction-file-types) for type and path contracts.

- Treat the original file as one Existing block. Do not split it into historical modules.
- Keeping the original block and adding modules appends content. Removing it and adding modules replaces content.
- Removing a file deletes it on Apply. Keeping the file with no blocks writes an empty file.
- Blocks in a removed file cannot be edited. Restoring the file retains its draft.
- Renaming preserves the original content reference; it must not create an empty draft file pending removal.
- Instructions are not recorded in Lock or automatically deleted when management records are cleared.

### Draft contract

Project and Agent share the `instructionFiles` array. Each file contains:

| Field | Meaning |
| --- | --- |
| `path` | Relative output path |
| `expectedHash` | Hash at read time; `null` for a new file |
| `removed` | Delete this file on Apply |
| `blocks` | Content blocks in write order |

There are two block types: `existing` stores the original file's `path` and `expectedHash`; `resource` stores a Library `resourceId`. Original content is not automatically split into historical modules.

A rename is represented as removing the old path and creating the new path. The original content block still references the old path. Rust independently checks paths, hashes, and assembled content, using the existing execution and recovery flow. Dragging and renaming update drafts only; Apply writes files.

The single-file `instruction` remains available to other callers. Edit supplies `instructionFiles` to build a multi-file plan. Presets still store module references, not file groups.

## Skill write modes

User and project scopes share per-Skill Copy / Symlink selection. New selections use the mode set in Settings. See [Presets](#presets) for saving these choices.

- Copy: an independent copy, with content hashes and Modified protection.
- Symlink: a directory link to the Library Skill. Library updates appear immediately; edits through the link also change the source. Compare only the link target. Library content updates do not mark it Modified.
- Edit reads modes from Lock. Keep existing preserves the current resource and mode, including Modified protection. Switching modes uses Skill staging and interrupted-operation recovery. Removing a link deletes only the link node.
- Skill outputs in Lock use `mode: "copy" | "symlink"`. Copy retains `hash`; Symlink stores a Home-relative `target`, without a content hash. Output `path` keeps its scope-specific meaning.
- Request `skillModes` maps resource IDs to modes. Rust resolves new link targets from Library and rejects out-of-bounds or symbolic-link paths. Parent directories must not be links. Invalid links use existing error feedback; they are not repaired automatically.

## Native resources and states

| State | Meaning |
| --- | --- |
| Existing | An unmanaged native resource; content comparison depends on resource type |
| Modified | Content differs from Lock or the editor's comparison baseline |
| Not in Library | A native resource not yet imported to Library |
| New | Added in this draft, not yet written |

Healthy managed resources do not show Existing. Plugins do not use content or version comparisons for Modified.
Archived resources still resolve existing references. Archived does not mean missing.

### Skills and MCPs

- Compare Skill package contents, excluding root Ageneat metadata. Validate both link nodes and targets.
- Compare MCP configuration semantically, ignoring key order and formatting. A read failure is not Modified.
- Name conflicts offer Keep existing / Replace, with neither selected by default.
- Keep existing preserves content and write mode. If a baseline is needed, update only Lock.
- Modified resources keep their native version by default and do not overwrite Library. Use Library version explicitly replaces them.
- When Apply preserves a resource not yet in Library, import it before recording Lock. Do not automatically overwrite same-name Library content.
- External Skill links can point to Library after matching or import. Keep the external source directory.
- If import succeeds but configuration later fails, retain the published Library copy and recover the configuration separately.

### Plugins

| Scope | Source and actions |
| --- | --- |
| User | Native entries; Edit stages enable/disable changes, Apply writes them together |
| Project | Native project entries; keep, add, or remove them without loading inherited user entries |

Match the full native identifier. Do not derive identity from the display name.
Retained project entries enter Lock only if they match Library. Unmatched entries can still be kept or removed.
Preserve existing project values; enable new entries by default. Removing an entry does not uninstall the plugin.
When MCPs and Plugins share a file, merge their changes into one write and preserve unrelated fields.

User-level Plugins are not managed in Lock. Overview toggles only existing enable fields.
A full refresh validates installation and configuration. Toggling checks the configuration baseline, then rereads only configuration after saving.
Disable toggles when validation fails or state is unknown. See [Plugin availability validation](agent-adapters.md#plugin-availability-validation).

### Missing Claude Plugin entries

Only plugins with confirmed valid installations and explicitly missing native configuration entries are candidates for completion.
Unknown state, read failures, and configuration errors must not trigger automatic completion.

- Don't show again: save a local preference without changing native configuration.
- Later: suppress the same candidates for this application session.
- Add: revalidate, then add `false` only for entries still missing. Preserve values added externally.

Completion is a separate write confirmed by the user. Validation itself never writes files.

## Presets

A Preset without Plugin references is universal and saved as `agentId: "all"`, including an empty Preset. A Preset with Plugins must specify a real Agent, and Plugin identities must match it. Missing Plugins do not make a Preset universal.

`all` belongs only to Preset data, not the Agent or Adapter registry. Reading an older file computes its scope from references without rewriting the file. Saving writes the normalized value.

Library, the project Preset picker, and the current Preset display use the All SVG. Universal Presets use the target Agent's Adapter to prepare resources and writes; user scope always uses the current Agent. Using a Preset across Agents does not change its content or mark it Modified. Adding or removing the last Plugin changes its saved scope.

Check all references before applying. Missing, incompatible, or unreadable references produce errors. Handle read-only references as below. Writes still follow the target Agent's path, baseline, and permission checks.

### Read-only references

- Filter read-only references using current Library markers when applying a Preset.
- Keep the original Preset; selection differences still show Modified in Edit.
- Offer Keep in preset / Remove from preset.
- Keep writes nothing. Remove deletes only current read-only references, using file validation, transactions, and recovery. Preserve the name, note, other references, and order.
- If all references are read-only, retain the current selection.
- Missing, incompatible, and unreadable references still produce errors.
- Save as All agents if cleanup leaves no Plugins.
- Initialization and Choose Resource continue to exclude readonly resources.

### Saving and applying

Library's New Preset and detail editor reuse Edit's picker, preview components, and layout. Preset mode injects only Preset services; it does not mount project scanning, writes, or lock updates. Hide the Preset category on the left and paths, Git options, and project states on the right. The Adapter determines Plugin scope; without Plugins, use All agents.

Save updates the original ID; name and Note can change together. Save as creates a unique ID and selects the new Preset, leaving the original unchanged. Both reread Library to validate references; updates retain file checksum checks. Read-only references are excluded from candidates. Existing references may be kept or removed in the draft; new and Save as Presets cannot include them. Show missing references explicitly and block saving until the user removes them.

`skillModes` stores `copy` / `symlink` by resource ID, allowing only Skills in the reference list. Unspecified entries use the current write preference; applying a Preset loads specified modes. Removing a Skill and its Preset references also removes its mode.

Plugin references do not constrain versions. Still check existence, Agent matching, duplicate references, and Instruction order.
Applying a user-level Preset enables only matching valid native Plugins. Leave unmatched draft entries unchanged; do not create missing entries.
Saving a user-level Preset records only enabled Plugins that match Library.

## Shared Skills

The entry always displays `~/.agents/skills/`. Agent information in the middle panel does not indicate installation or enablement.
The page can be opened without the directory. The first Apply creates resource directories.

During initialization, a missing directory gets no Lock; an empty directory can get an empty Lock. Preserve an existing Lock.
Record only copies identical to Library and links pointing directly to the matching Library resource. Do not automatically manage external links or different content.
Report read failures; do not treat them as an empty directory or completed initialization.

### Removing related links

The editor reuses shared Cancel / Apply controls, prechecks, conflicts, and no-change, error, and success feedback. Before final execution confirmation, check Adapter-declared native user Skill directories only when the plan removes shared Skills. Exclude compatibility directories, projects, and undeclared paths.

- If an entry has the same name, is a symlink, and its normalized relative target points directly to the shared entry being removed, show a separate Modal listing paths by Skill name: `Removing <name> will break the following links. They will also be removed.` Buttons: Cancel / OK.
- Cancel stops the entire Apply and keeps the draft.
- Links to the same Library resource that bypass the shared entry do not match.
- Indirect link chains do not expand cleanup scope.

- After confirmation, rescan the list and verify original Agent Locks.
- Abort if targets change, reads fail, or a related Agent has pending recovery.
- Record confirmed links and original Locks in the shared execution log. First stage the shared resource and link information in `~/.ageneat/tmp/shared-removal-<hash>/`; then remove links and corresponding Agent Lock references; finally handle the shared resource and Shared Lock.
- Recovery uses the confirmed list and never expands deletion scope.
- Delete only link nodes, not resources stored elsewhere.

## Overview and native editing

Instructions read actual files and rule directories declared by the Adapter, without expanding external references in their content.
Hide the section when there are no files; show empty for empty content. Estimate tokens as UTF-8 bytes divided by 4, rounded up.
Updating a Library module does not automatically rewrite applied Instructions.

### Instruction editing

- User and project Overview can edit Instructions in a Modal using Library's `InstructionEditor`.
- Show the target file and its full, revealable path at the top. Remove the Modal body’s left indent.
- Rename custom-named directory files inline when supported by the Adapter. Omit `.md` while editing; append it on confirmation. Main filenames stay fixed.
- Renaming takes effect immediately and preserves unsaved text. Later saves use the new path. The backend checks the original hash and rejects duplicate names, out-of-scope paths, and symlinks.
- Close, Escape, or backdrop click exits immediately if unchanged. Otherwise offer continue editing, discard, or save.
- Keep the draft after a failed save. Refresh resource statistics after success.
- Switching Library resources or leaving the page also supports saving before continuing.

- `application/native-instruction` calls restricted read/write interfaces. UI does not construct native Agent paths.
- Rust rechecks targets against existing Instruction boundaries and rejects non-Instruction files and symlinks.
- Under the global write lock, validate the read-time hash, text size, and pending recovery.
- Use verified backups and atomic replacement. Stage copies in `~/.ageneat/tmp/instruction-edit/` and clean up after success.
- Modify only the target file. Do not add Library entries or Lock references.

### Agent settings

The Agents middle detail panel shows Adapter-provided settings shortcuts below the shared backup entry. Only Claude currently declares these capabilities. UI and application do not add Agent-specific business branches.

- Skip permission prompts by default: write `permissions.defaultMode` and `skipDangerousModePermissionPrompt` in user `.claude/settings.json`. When on, new terminal sessions skip permission prompts. When off, restore `default` mode and prompts.
- Update channel: save `autoUpdatesChannel`, accepting only `stable` or `latest`. If absent, show Claude's default, `latest`. Homebrew installations select the channel through the package name.

The display reflects the user configuration file. External terminal environments, project configuration, or organization policies may override it. Reread on page focus and save changes immediately. On read or save failure, keep the previous state and show the error.

- The Adapter interprets fields and produces bounded changes.
- `agent-boundaries.json` declares writable files, field paths, and enum values.
- Under the global write lock, Rust independently validates declarations, current hashes, pending recovery, and symlink boundaries. Merge only permitted fields, using existing atomic configuration writes and backup validation.
- Stage original bytes in `~/.ageneat/tmp/agent-settings/` before writing; clean up after success.
- Do not change Lock or unrelated configuration.

### Resource previews

`EditResourcePreviewCard` provides the base card; Overview adds Status.
Both use `createResourcePreviewLoader` and `resourcePreviewInformation`.

- Open after 400ms of hover or focus; close 200ms after leaving. Card contents can be selected and scrolled.
- Close on outside click, Escape, outside scrolling, or page change. Show only one card at a time.
- Prefer matching Library metadata. Read actual paths and states from the current environment.
- Read native content from actual configuration, not a Library copy. Do not infer Instruction module identity from file names.
- Refresh metadata on open. Reuse content by resource and version; show at most 8,000 characters.
- Show read errors inside the card without scanning, importing, or writing. MCP content is not redacted.

## Project entry and cleanup

### New projects

Create in New Project first builds a plan and shows confirmation; no configuration is written before confirmation. Check the current directory against the current Agent's history. If it has no sessions, show an auto-start option selected by default. Hide it when sessions exist. On a failed or incomplete check, ask to retry; do not assume there are no sessions.

Deselecting still saves configuration but does not start a session. The project appears in history only after a session is created manually. When selected, recheck history after configuration is saved and send `sayhello` only if there are still no sessions. User-level editing and editing existing projects do not automatically start sessions.

### Missing project paths

After reading history, use existing native directory validation to check paths. Missing directories indicate possible deletion, relocation, or renaming. Root directories such as `/`, non-directories, and disallowed paths show invalid project path. Keep permission and other read errors visible; do not classify them as missing projects.

`Hide missing projects` is on by default and hides missing or invalid paths. When off, show the reason. Persist it with project filters. Recheck on refresh so restored directories can reappear. Never delete or modify Agent session history.

### Removing projects

- Project Overview's removal dialog defaults to removing only Ageneat management records: delete the current Agent's project Lock and keep written resources.
- The other option removes Lock-managed Skills and Plugin/MCP entries before removing management records.
- Keep unrelated shared configuration, other Agents' Locks, and Library originals.
- Remove the current Agent's empty metadata directory. After the last Lock is removed, remove the project registration and empty `.ageneat` directory.

For full cleanup, application obtains a snapshot, the Adapter produces configuration changes, and Rust independently validates Lock/file hashes and entry ownership before execution. Keep Lock after resource cleanup fails so the operation can be retried. Unmanaged resources such as Instructions are unaffected. Removing records only does not parse resource configuration, so damaged configuration can still be unmanaged.

## API configuration

Overview API slots are separate from resource drafts. See [API providers and models](api-providers-and-models.md) for supported scopes, model rules, and writes.
