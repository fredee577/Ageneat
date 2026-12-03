# Storage and safety

English | [简体中文](../cn/storage-and-safety.md)

A successful read does not authorize a write. Rust validates requests independently of UI state.

## Storage layout

| Content | Path |
| --- | --- |
| Settings and UI preferences | `~/.ageneat/setting.json` |
| Library | `~/.ageneat/library/` |
| Plaintext API keys | `~/.ageneat/secrets/api-registry.json` |
| User-level Lock | `~/.ageneat/agents/<agentId>/agent-lock.json` |
| Project Lock | `<project>/.ageneat/<agentId>/project-lock.json` |
| Shared Lock | `~/.ageneat/agents/sharedskill/shared-skills-lock.json` |
| Initialization backups | `~/.ageneat/backups/` |
| Operation journals and staging | `~/.ageneat/tmp/` |

## Temporary file lifecycle

- Only initialization backups remain in `~/.ageneat/backups/` long term.
- Settings, Instruction edits, Plugin switches, auto-management, and Shared deletions use `~/.ageneat/tmp/`. Clean up after completion; no deleted-resource recovery is offered.
- Recovery records for Project, Agent, Shared, API configuration, relinking, Preset saves, and Library deletion also use `tmp/`. Keep unfinished records until completion. Preset saves do not retain historical backups.
- Atomic file writes and directory swaps stage near the target so projects on other disks can be replaced safely. Clean up after completion.
- Development builds do not migrate old journals. Finish old-version operations before upgrading. Completed backups left by old versions are not automatically scanned and deleted.

## Organization failure isolation

- Continue independent resources after an item fails or partially completes. List failed and skipped items at the end.
- Keep operations sharing configuration, an entity, or a destination in one group. Do not continue that group's configuration writes after failure.
- Report deferred Skill cleanup failures only when settings actually require cleanup.
- Stop on backup failure, shared storage failure, or failure to save completion. Never bypass validation to continue writing.

## Lock and content baselines

- `resources` stores references; `outputs` stores ownership and required baselines.
- User paths are relative to Home; project paths are relative to the project root.
- Instruction stores neither module references nor output ownership. API uses the separate `apiConfiguration` field.
- Copy Skills record content hashes. Links record targets and do not become Modified when Library content changes.
- Compare MCP entries semantically. Ignore object-key order and formatting; preserve array order.
- Do not track whole-file Modified state for shared MCP/Plugin files. MCP keeps entry baselines; Plugin does not compare content or versions.
- Adapters declare `trackHash: false`; Rust restricts it to eligible shared configuration files.
- Precheck and recovery still use complete file snapshots to protect concurrent changes.
- Commit Lock only after files are written and verified. Failed items cannot be recorded as successful.

`expectedHash` may store the expected Library baseline for Keep existing.
MCP `entries` contains `resourceId`, Adapter-provided `keyPath`, and expected `value`.
`retainedPaths` must not overlap writes.

## Skill hashes

Sort relative paths and hash file contents and directory records. Exclude executable permission bits.
Exclude only the package-root `resource-meta.json`; nested files with that name still count.
Copy and recovery preserve permissions, but permissions do not determine Modified state.

## Restricted reads

Validate the Adapter-declared logical entry before resolving links. The final directory may lie outside Home or the project.
Reject undeclared entries and path traversal. Do not change permissions to work around read failures.
`path_guard.rs` provides:

- `read_only_path`: validates a relative path and preserves the logical path. The caller must first validate Adapter ownership. It can preserve normal missing-file semantics.
- `resolve_read_only_path`: also resolves the final entity. Broken links, cycles, and permission errors fail the read; do not fall back to write interfaces or change permissions.
- `read_only_source_path` / `guarded_read_only_source`: additionally validate native Agent entry scope, returning logical and final paths respectively.

Project/User/Shared Skill reads share these rules. A regular child under a linked root remains a regular directory. A leaf link retains its identity and node hash. Read snapshots retain logical paths while reading real directories. Library, Lock, backups, journals, and temporary directories do not use the relaxed native-read entry.

### Read scope

- Skill root scans, existing-resource checks, read-only configuration checks, previews, and Auto import sources.
- MCP, Instruction, Agent settings, and native Plugin configuration.
- Native source snapshots, Plugin trees, project history roots, and sessions.

History and Plugin traversal retains depth, count, and nested-link limits. Allowing linked roots does not allow unlimited traversal. The old `allowReadOnlySymlinks` snapshot field remains, but read entry points no longer require callers to enable it. It cannot grant write permission.

### Write restrictions

`guard`, `guarded_source`, and `skill_leaf` still protect overwrite, deletion, backup restoration, and native changes. Reject overwrite/deletion under linked parents. Deleting an allowed leaf link removes the node, never its external target.

Import allows relaxed reads only for the source. Validate Library targets and staging strictly. Recheck the source's real path and content before publication; reject changes during copying. Internal package links retain existing hash/copy restrictions.

## Link inspection

Implementation: [link_inspection.rs](../../src-tauri/src/runtime/link_inspection.rs).

| Method | Meaning |
| --- | --- |
| `inspect_node` | Classify file, directory, or link without following the leaf link |
| `raw_target` | Read stored target text, including for broken links |
| `direct_target` | Resolve relative paths without following the target's leaf link |
| `resolved_target` / `resolve_target` | Resolve the final entity |

A linked parent does not make its regular child a link.
Display, Edit relinking, and Auto-link use direct targets. Content comparison and management use final targets.
Agent → Shared → Library may become Agent → Library.
`ProjectFile.directTarget` and discovery `directTargets` store direct targets; `target` keeps the final target.
Auto-link updates the current cache without rescanning directories.

Node inspection and path authorization are separate. Preserve native I/O errors instead of treating all failures as missing.
A discovery pass may reuse results, but execution must recheck. This module does not persist caches, hash content, or authorize business operations.

## Read-only protection

Protection applies only to Agent user-level MCP and Plugin resources. Project, Shared, and Skill do not inherit these user-level rules.

- Agent Overview retains protected entries in gray with Read-only status and viewable details.
- Plugin switches show native enablement but are disabled; unknown state shows Unknown.
- Protected MCP entries do not participate in Auto import or Auto manage and cannot be edited. User-level Plugins are not managed.
- The write layer independently protects user-level entries. Same-name project entries are handled normally.
- Opening Agent Overview removes protected MCP baselines/ownership and user-level Plugin references from old Agent Locks. Preserve other baselines and native configuration. Defer cleanup while recovery is pending.

## Interrupted operations

Recovery semantics differ by operation. There is no universal undo.

| Operation | Recovery |
| --- | --- |
| Project / Agent / Shared Apply | Try silent recovery once before loading. On failure, retain completed writes; restore missing originals only when their backup baseline matches |
| Library deletion | Restore files/metadata before commit; after commit, finish quarantine cleanup |
| API configuration | Try rollback on failure; retain the journal and stop on external changes |
| Auto-link | Roll back unfinished transactions; clean staging for completed ones |
| Skill import replacement | Restore the old directory if publication fails; retain staging if restoration fails |

Abandoning configuration recovery clears staging. If the filesystem refuses cleanup, retain records and report failure.
Unfinished transactions may block new writes; see the relevant feature for scope.
Successful operations keep no general undo history or deleted-resource recovery.

## Credentials and private permissions

API key masking is display-only, not encryption. Registry, native configuration, and recovery journals may contain plaintext credentials.
Use `0700` / `0600` for private Unix directories/files and current-user private ACLs on Windows.
Do not return keys or sensitive server response bodies in errors or logs.
