# Library

English | [简体中文](../cn/library.md)

Library stores reusable resources. Importing does not apply them to an Agent or project.
See [configuration editing](configuration.md) for configuration and Presets, and [automation](automation.md) for background processing.

Quick links: [Discovery](#resource-discovery) · [Import](#skill-import) · [MCP catalogs](#mcp-connections-and-tool-catalogs) · [Archive](#archiving) · [Deletion](#deletion-scope)

## Resource discovery

| Type | Identity source |
| --- | --- |
| Skill | `resource-meta.json` and readable `SKILL.md` |
| MCP / Plugin | `resource-meta.json` |
| Instruction | `resourceId` in the Markdown header |
| Preset | `presets/*.json` |
| API Key | Private Registry |

Build an in-memory catalog on each load; do not use `library/registry.json`.
Search, filtering, and UI rerenders do not rescan. External changes appear on the next load.
Exclude all duplicate IDs; never treat them as new resources to overwrite. Report invalid resources as unavailable.
Validate independently before writing and publish only complete staging content. Publish MCP/Plugin metadata last.
`.defaults-installed` only marks default Instructions as installed. Deleted default modules are not automatically restored.

## Details and editing

| Type | Editable content | Boundaries |
| --- | --- | --- |
| Instruction | Name, Note, tags, and content | Does not automatically rewrite applied native files |
| Skill | Tags and creating copies | Tags do not change content or content hashes |
| MCP | Name, Note, tags, connection configuration entry, and tools | Probe does not change native configuration |
| Plugin | Library information, tags, and installation file tree | Tree comes from the current native installation |
| Preset | Name, Note, resource selection, and Skill modes | See configuration documentation |
| API Key | Name, Note, key preview, and copying | Masking is not encryption |

Instruction / Preset use `note`. MCP source `description` is stored separately from user `note`.
Leave unknown descriptions empty; do not substitute notes. Never infer identity or type from display names.

### Instructions

Save content and tags independently without overwriting each other's drafts. Confirm unsaved content before switching pages or resources.
Hide management headers in the editor while preserving identity and metadata on write.
Rust checks the full file hash. Reject external changes and keep the draft.
Estimate content tokens as UTF-8 bytes divided by 4, rounded up.

### Skills

Tags come from `resource-meta.json.tags`. An explicit empty array means no tags; an absent field falls back to `SKILL.md` tags.
Read name, description, and Preload from native `SKILL.md`. Missing descriptions do not fall back to old metadata.
Reopening details refreshes native descriptions and content statistics; package size and attachment counts still use cached metrics.
Only single-line descriptions are parsed. Multiline YAML markers are not description text.

### Creating Skill copies

- `Create new copy` opens a naming Modal. Default to the original name plus `-02`, incrementing for catalog name conflicts. Use lowercase kebab-case, up to 128 characters.
- Copy all content, changing only `name` in the `SKILL.md` header. Generate the new directory, resource ID, and import metadata together; recalculate checksums and size. Keep content, scripts, attachments, and the original unchanged. Create no Lock or project assignment.
- Application starts copying. Under the write lock, Rust independently validates type, protection rules, paths, and target conflicts. Publish after staging is complete. On failure, clean temporary content and show the reason in the Modal.
- Materialize internal symlinks as independent content. Reject out-of-bounds links and cycles. Limits per copy: 64 MB, 10,000 entries, and 64 directory levels. Recheck source content before publication; abort on changes and never overwrite an existing target.

### Plugin installation directories

Plugins display the actual Agent installation path, name, description, tags, and file tree, without Skill metrics. On opening details, read the Library Plugin identifier and reuse the Adapter's scanning and interpretation to resolve the current installation directory. Do not use the old import path. If not installed, ambiguous, or unreadable, show directory unavailable with Retry; do not fall back to a Library tree.

Names, descriptions, and tags come from Library. Saving tags does not modify the Agent. Rust validates real paths against Adapter-declared Plugin boundaries and limits traversal depth and count. List symlinks without traversing them. The path button reveals the actual installation directory.

## Tags, pins, and usage

Tags classify resources without moving files. Available tags come from the current Library.
Pins update only `uiState.library.pinnedResourceIds`, not resources or Lock.
Filter first, then put matching pins first, preserving order within each group.
Choose Resource shares pin settings. Canceling configuration does not undo saved pins.
Temporary read failures do not unpin resources. Successful deletion clears their pin records.

### Usage counts

`application/resource-usage.ts` returns a `byResourceId` index keyed by `resourceId`.

| Type | Count source | Does not imply |
| --- | --- | --- |
| Skill / MCP | User, project, and Shared Lock references | Files exist or contents match |
| Plugin | Explicit native user entries and registered project entries | Enabled, inherited, installed, or actually loaded |
| Instruction / Preset | No usage counts | Uncounted resources are unused |

- Skill modes and targets come from Lock. Auto-imported but unmanaged resources are not counted.
- Match Plugins by Agent and full identifier, including disabled and unknown-state entries.
- Projects come from `projects/<id>/project.json`; Lock is not required. Do not search unregistered projects or read sessions.
- Read failures, parsing errors, or unknown modes return `issues` and `incomplete` while retaining available results.
- Deduplicate by scope, Agent, and root path without modifying Lock.
- Read once on entering Library and reuse across resource switches. Reload or reentry refreshes it; no disk index is stored.

## Skill import

Local folders / ZIP, GitHub, and npx share candidate selection and publication.
Choose source → stage and discover → select, name, and tag → Import → per-item results.
Canceling file selection does not lock the source mode. Only Import writes to Library.

- Deduplicate identical content from the same source. Mark identical content from different sources as duplicates.
- Do not automatically overwrite same-name, different-content resources. Offer rename or explicit Replace.
- Batch-only name conflicts cannot use Replace. Recheck Library and source snapshots before publishing.
- Select a single ready candidate by default; leave multiple candidates unselected. Partial failures retain successes; retry only importable items.
- Do not modify original inputs, Agent/Project/Shared configuration, or Lock. Import does not depend on the auto-import setting.

### Files and staging boundaries

- Staging path: `~/.ageneat/tmp/skill-import/<UUID>/`.
- A root `SKILL.md` identifies a Skill. Once found, do not classify internal attachments as separate Skills.
- Exclude `.git`, `node_modules`, `__MACOSX`, and `.DS_Store`. A standalone `SKILL.md` cannot be imported.
- Per Skill snapshot / ZIP extraction: 64 MiB and 10,000 entries. Discovery depth: 32 levels. Per task: 200 Skills and 256 MiB of staged Skill content. Per selection: 100 input paths.
- Do not trust ZIP paths or declared sizes. Reject traversal and duplicate entries. Do not extract links or special entries; block only affected Skills. Preserve ordinary executable bits.
- Materialize Skill-internal symlinks. Reject external links, cycles, and special files, including symlink discovery roots.
- Build complete staged packages and metadata in Library, then publish with an atomic move that does not overwrite targets. Replace verifies the old scan-time hash, stages the old directory as a backup, restores it if publication fails, and deletes it on success. Retain backups if restoration fails. Clean current publication staging on failure; always preserve original source files.
- Cancel tells native tasks to stop further discovery/execution, waits for the current bounded file operation, then removes task staging. Keep imported resources; failed cleanup can be retried.

### GitHub sources

- Accept public repository roots `https://github.com/<owner>/<repo>`, optionally ending in `.git`, and fetch the latest default branch. Private repositories and branch/subdirectory URLs are unsupported. Do not fetch LFS content or submodules; mark dependent Skills as failed individually.
- Add locks GitHub mode. Prefer a shallow, single-branch, no-tags clone of the repository. Read the actual commit SHA from local `.git/HEAD` and refs/packed-refs, without REST commit, tree, or Blob APIs.
- If Git is unavailable, download fails, or times out, remove the incomplete clone and fall back to `codeload.github.com/<owner>/<repo>/zip/HEAD`. Retry ZIP once for network interruption, timeout, or server 5xx. Stop immediately for 403/429 or 404. Cancellation, disk errors, size limits, and content validation failures do not switch transport.
- Git uses `--depth 1 --single-branch --no-tags`, with interaction, hooks, and automatic LFS downloads disabled. Use ZIP automatically when Git is absent. Cancel or timeout terminates Git, including its process group on Unix.
- Each download/clone is limited to 180 seconds. If Git produces no output and directory size stays unchanged for 20 seconds, terminate it and switch to ZIP. Compressed and extracted ZIP content are each limited to 64 MiB, with 10,000 entries. Git download directories also have a 64 MiB limit. Task Skill-count and staged-content limits still apply.
- Temporary root: `~/.ageneat/tmp/skill-import/<task UUID>/github-<UUID>/`. ZIP and Git use separate files/subdirectories. Keep candidate snapshots after scanning and remove raw downloads. Selecting other candidates does not download again.
- Repository progress shows a Spinner and `Downloading 0.8 / 3.2 MB…`. Without a server total, show downloaded bytes only. Parse actual Git received bytes; do not turn object counts into byte totals. Switching to Git resets counters. Show Extracting and Scanning afterward.
- Show real Skill names, tags, and conflicts only after scanning. The list has no Download button. Select one ready Skill by default, but not multiple Skills. Only Import writes to Library.
- Component Gallery demonstrates the same component with fake progress and candidates. URLs containing `single` show one Skill; others show multiple. No network or file access.

### Provenance and npx

- `source` keeps existing scan fields and adds optional `method` (local/github/npx), `archivePath`, `sourceUrl`, `skillName`, and `repository`. Repository fields include provider, url, path, known ref, known commitSha, and verification. Omit fields without reliable evidence.
- Local inputs record original directories or ZIP paths, not extraction directories. ZIP uses archivePath. Read valid `.git/config`, HEAD, and refs/packed-refs without writing. Accept only credential-free GitHub URLs. A working tree may be modified, so mark it detected only.
- GitHub shallow clones read local commit SHAs and use verified when confirmed. ZIP fallback omits SHA and uses detected; never substitute a later query for the actual downloaded version. npx lock supplies repository and Skill paths but no commit SHA, so use detected and omit SHA. Non-GitHub npx sources record sourceUrl and skillName.
- Native tasks own provenance; the frontend cannot inject it through commit requests. Write meta only after successful import. Replace fully replaces old provenance. Editing and tagging preserve it without network enrichment.
- Skill details show known provenance, URL, repository path, and short SHA. Keep the full SHA in meta and distinguish verified/detected beside the version. Resources without provenance still display normally.
- Initial npx support accepts `npx skills add <source> [--skill name ...]` or a source address. Support public GitHub repositories, including owner/repo, and open.feishu.cn HTTPS entry points. Reject global installs, Agent-target overrides, other flags, credential URLs, and shell operators.
- Pin `skills@1.7.4`. Build an argument array, without a shell. Select the CLI's amp shared-directory target and copy mode. Isolate cwd, HOME, XDG configuration, temporary directories, and npm cache. Node/npx must be installed. Disable telemetry and npm lifecycle scripts; never execute Skill content.
- CLI downloads go into a task-local npx-UUID directory. Collect only its `.agents/skills`, repeating path, link, size, and content validation. Reuse the common candidate flow after scanning. Multiple Skills remain unselected; only explicit Import writes to Library.
- npx has no reliable byte total. Show a Spinner and Downloading via npx, then Scanning, without invented percentages. Support cancellation, a 300-second timeout, 512 MiB/50,000 staging entries, and 4 MiB logs. Failure logs live in task-local npx-error.log and are removed when the task is cleared.

GitHub/npx connect only after the user submits a source, not when opening the Modal. Git and ZIP show an approximately 3-second moving-average speed from actual byte increments, refreshed every 500ms. Show zero only after 3 seconds with no new bytes, and no speed before the first bytes arrive. Reset measurements when switching transport. npx shows no invented speed.

### Candidate isolation and retry

- Closing file selection releases selection state immediately. Clear/Close can cancel later scanning.
- Discovery read errors and external links become per-item errors while other candidates continue. Check LFS and submodules within Skill boundaries; unrelated directories must not block the repository. ZIP traversal, corruption, or overall resource limits still stop the archive.
- Re-adding failed candidates from the same source uses fresh snapshots and preserves tags. A restricted UUID cleanup command releases staging and provenance for deduplicated, already-imported, invalid, or replaced candidates, without affecting importable candidates.

`application/skill-import.ts` orchestrates the flow; `app/skill-import-services.ts` assembles services.
Rust performs restricted discovery, downloads, snapshots, and atomic publication, never Skill execution.

## Plugin scanning

Scan only selected Agents with Plugin support. Do not modify installation directories, enablement, configuration, or Lock.
Deduplicate by full resource ID and recheck Library and native identity before import.

| State | Handling |
| --- | --- |
| New | Selected by default; can be imported |
| In library / Archived / Imported | Do not reimport or unarchive |
| Import failed | Keep selected; allow retry |
| Unavailable | No valid installation confirmed; may be selected for removal, but not proof of uninstall |

Initialization and scanning share the Plugin import module. Import writes only to Library; it does not change native enablement.
After import, initialization separately disables user-level entries according to the plan. Scanning and import-only calls do not change enablement.
New resources receive an Adapter ID tag, merged and deduplicated with selected tags in one save.
Updates preserve existing tags, notes, and creation time. Removed source tags are not restored automatically.
Scanning still skips existing and archived resources; initialization updates definitions as planned. The shared module distinguishes added, updated, unchanged, and failed results.
Read-only items can be scanned and imported with source tags, but user tag editing remains disabled.
Plugin auto-import is not enabled yet. It can later reuse the import-only API without invoking organization or enablement changes.
One Agent or item failure does not block others.
If tasks or pending results remain when closing, confirm, stop subsequent items, and wait for the current call to finish safely.

### Availability checks

- Opening Plugin details reuses the current installation scan. Offer Keep in Library / Remove only when installation records do not match, the source directory is confirmed missing, no other version exists in the package cache, and native configuration has no such identifier. Prompt at most once per Plugin per app run.
- Failed scans, parse errors, skipped reads, permission errors, or ambiguous identity do not trigger cleanup prompts. Readonly items do not trigger missing-item prompts; users may remove them from details.
- Remove uses existing deletion lists and transactions. Recheck absence after confirmation. If installation returns or checks cannot finish, close the cleanup prompt and reload details without deleting.
- Plugin scan compares Library Plugins for selected Agents with confirmed installations. Unmatched records show Unavailable, are unselected by default, cannot be imported, and can be selected for batch removal. This means no valid installation was confirmed in this scan, not necessarily uninstalled. An unavailable scan root or skipped reads must not imply absence.

### Batch removal

- Unavailable shows `No valid installation was found.` on hover. Readonly items cannot be selected for removal.
- New/import-failed and Unavailable selections are mutually exclusive. Selecting one group disables the other until cleared. Select all applies to the current group. With no selection, prefer New; otherwise select removable Unavailable items.
- Show Import or red Remove according to the selected group, never execute both. Remove first reuses one scan per Agent to recheck absence and skips inconclusive items.
- The Modal shows existing deletion scope and three-column lists per Plugin. Keep in Library writes nothing; Remove executes only after confirmation. Execution scans again per Agent.
- Reuse ResourceDeleteServices per item. Earlier deletions may change shared Presets, so prepare fresh checksums for later items. If newly affected items exceed the confirmed list, skip and retain the Plugin.
- Remove successes from the list and retain failures. One failure does not block later confirmed items.

## Adding API Keys

Home and Library share Add API key. Show plan and region even when each has only one value.
Switching services clears the key and models to prevent credential mixing.

Fetch is optional and independent. Failed or empty results do not block saving. Ignore stale results after closing or changing inputs.
Lists are temporary previews, not guarantees of access, balance, or all capabilities. Do not persist account model lists.
See [API providers and models](api-providers-and-models.md) for storage, Services, and Agent configuration.
Edit Name and Note independently and retain input on failure. Edits do not change the record ID, key, or Service.

## MCP connections and tool catalogs

Probe performs only a handshake and catalog reads. It never invokes tools, reads Prompt content, or reads Resource bodies.
Library Get tools fetches tools only. Do not save partial results after incomplete pagination or failure.

### Connection rules

- `type: stdio`: use `command`, `args`, and `env`. Inherit the app process environment and override supplied variables. Never concatenate a shell command.
- `type: http`, or no type with `url`: prefer Streamable HTTP. Fall back to legacy HTTP/SSE at the same URL only for HTTP 404/405/415 or unsupported response media types.
- `type: streamableHttp`: modern HTTP only, without fallback.
- `type: sse`: connect directly to legacy HTTP/SSE.
- No type with only `command` uses stdio. Both command and URL, or type/field conflicts, return `invalidConfig`.
- HTTP supports only http/https, with authentication in `headers`. Do not start OAuth, follow redirects, or forward authentication headers across origins. Legacy SSE message endpoints must share the connection origin.
- HTTP 401/403 returns authentication failure directly, without fallback or automatic retries.
- Library Get tools uses `run(config, ['tools'], true)` for anonymous catalog reads. Only for HTTP/SSE, temporarily omit `Authorization`, `X-API-Key`, or `API-Key` headers (case-insensitive) that reference missing environment variables. Keep the original configuration unchanged; complete credentials add no requests. URL, other headers, and stdio arguments still require strict validation. Default Probe does not enable this policy.
- Anonymous success proves only catalog access, not authentication or tool execution. Save successful catalogs through the existing `catalog.json` flow.
- Handshake requests use protocol `2025-03-26`. Accept negotiated versions `2024-11-05`, `2025-03-26`, `2025-06-18`, and `2025-11-25`; otherwise return `unsupportedProtocol`.
- Streamable HTTP supports JSON and SSE responses, preserves session IDs, and sends the negotiated protocol version. Attempt DELETE on close; lack of DELETE support does not invalidate the check.

### Catalog results

| Type | MCP method | Capability |
| --- | --- | --- |
| tools | tools/list | capabilities.tools |
| prompts | prompts/list | capabilities.prompts |
| resources | resources/list | capabilities.resources |
| resourceTemplates | resources/templates/list | capabilities.resources |

Preserve raw server entry fields, including descriptions, input schemas, and URIs, rather than reducing them to names. Each catalog records status, entries, duration, and safe error codes separately.

- `success`: completed, including an empty list.
- `unsupported`: capability absent or method not found.
- `failed`: read failed before any entries were obtained.
- `incomplete`: some entries obtained, but a later page failed, a cursor repeated, or a limit was reached.

Handshake once per run and deduplicate requested catalog types. One catalog failure does not block others. If closing communication fails, retain results and add `cleanupError`.

### Limits and cleanup

- Connection timeout: 10 seconds. Handshake, including initialization and notification: 30 seconds total. Each page: 20 seconds. Each catalog: 30 seconds, 20 pages, 10,000 entries, and 8 MiB of JSON entries.
- Each stdio/HTTP JSON message or SSE data buffer is limited to 4 MiB.
- Unclosed sessions become eligible for automatic cleanup 180 seconds after creation. Wait for an active bounded read to finish. Normal callers should close explicitly in `finally`.
- stdio starts a separate Unix process group; closing terminates the group and reaps children. Windows currently closes the directly launched child process.
- Do not invoke Tools or read Prompt/Resource content. Respond only to server ping; reject other server requests as unsupported.
- Never log commands, keys, environment variables, authentication headers, stderr, or raw errors. Return known codes and optional HTTP status only.
- Starting stdio actually executes the configured program. It may download dependencies or have other effects; this module must not claim the check is entirely side-effect-free.
- No automatic reconnection, background capability subscriptions, sampling, OAuth, or verification of actual Agent use.

### Catalog storage

- Show Components above Configuration. Before fetching, offer Get tools. After success, show `tools × N`, including `tools × 0` for a successful empty list.
- `createMcpLibraryServices.fetchTools` reads tools using Probe's anonymous catalog policy. It neither invokes tools nor reads other catalogs. Do not save partial or failed pagination.
- `save_library_mcp_tools` independently validates resource paths and metadata checksums, then atomically writes resource-local `catalog.json`. Keep the top-level `tools` array, storing names and descriptions; add `fetchedAt` and `connectionChecksum`, preserving other catalog fields.
- Old empty arrays without `fetchedAt` do not count as successful fetches. Hide stale counts if the connection fingerprint differs. Editing notes or tags does not invalidate the catalog.
- Readonly MCPs may maintain this Library probe record without changing native configuration.
- For 401, ask users to check credentials; for 403, permissions. Distinguish timeout, connection/process-start failures, other errors, and save failures. Never return raw sensitive server errors.

### Environment variables

- Rust expands `${NAME}` in command, args, env values, URL, and header values using the current Ageneat process environment.
- Missing variables return `missingEnvironmentVariable`, without sending literal placeholders or connecting.
- Expansion is nonrecursive, runs no shell, and does not automatically read `.env` or shell configuration.
- Desktop-launched processes may not inherit variables set temporarily in a terminal.
- Expanded credentials never enter the catalog or replace original resource configuration.

### Tool tokens

- Get tools calculates `sizeBytes` from compact JSON UTF-8 bytes of each complete tool object, including inputSchema, and stores it with name and description in `catalog.json`.
- The tool Modal uses `estimateTokensFromBytes`: full-definition bytes divided by 4, rounded up, displayed as `≈ N tokens`.
- This is a generic estimate, not a model-specific tokenizer count or a description-only count.
- Refetch old catalogs missing this field; do not estimate their old data size.

Entry points: `application/mcp-probe.ts` and `runtime/mcp_probe.rs`.
`run` completes and cleans up in one call; separate `connect/list/close` callers must close in finally.
Single-service `mcpServers` / `servers` wrappers are accepted. Reject multiple services and mixed representations.

## Archiving

All resource types, including read-only resources, support archiving. Store records in `library/archive.json` without changing files or Lock.
Normal Library views, Choose Resource, and quick Presets hide archived items. Existing configurations, reference resolution, and automation still use the full catalog.

Archive groups by type, newest archived first within each group. Restore removes only the archive record.
Confirm before archiving; restore directly. Confirm unsaved edits first.
Save Don't ask again only when selected and archiving succeeds. It does not affect deletion confirmation.

## Deletion scope

List Scope / Item / Path before deletion and recheck before execution. Stop if references or files change.
Instruction deletion first handles unsaved content and lists affected Presets. Keep Presets even if empty.
Instruction deletion transactions resume on the next Library read or Preset operation.
Modified does not automatically protect changed copies from deletion. The confirmed list defines scope.

| Type | Deleted | Preserved |
| --- | --- | --- |
| Instruction | Library file and Preset module references; reorder remaining modules | Applied native Instructions and Presets themselves |
| Skill | Library files, Preset references, Lock-managed Copies/Links, and records | Unmanaged same-name resources and external link targets |
| MCP | Library record, Preset references, and native entries explicitly in Lock | Unmanaged entries, other fields, and configuration files |
| Plugin | Library record, Preset references, same-Agent native entries in registered projects, and Lock references | Installation directories, user configuration, and enablement |
| Read-only MCP / Plugin | Library, archive, and pin records only | Native resources, Preset references, and Lock |
| API Key | Registry record and archive information | Keys already written to native files |

For Plugins, inspect registered project configuration by full native identifier even without a project Lock.
Keep empty MCP configuration files after deleting their last entry.
On success, clear matching archive/pin records and invalidate related discovery caches.

Skill / MCP / Plugin deletion uses recoverable transactions: roll back uncommitted operations and finish cleanup for committed ones. No undo is offered after successful deletion.
Instructions use their own persistent journal to finish deletion. Stop recovery on external changes rather than blindly overwriting.

## Auto-import exclusions

- Skill, MCP, and Plugin deletion dialogs offer `Skip future auto-imports` at bottom left. It is selected by default only for Readonly MCP/Plugin; all others default off. Users can change it.
- Store exact Library resource IDs in the `autoImportIgnoredResources` string array in `~/.ageneat/setting.json`. Skills use `skill/<name>` and MCPs use `mcp/<normalized-name>`. Adapters generate Plugin IDs; for example, Codex uses full identifiers and Claude uses plugin names within Agent-specific IDs.
- Confirming deletion with the option selected adds the ID; confirming without it clears the same ID. Cancel and archive do not change exclusions. Settings and deletion share a transaction and recovery journal.
- Auto import filters before import; Rust checks again at the write entry. This covers existing Project, Agent, and Shared auto-import scopes without affecting lightweight discovery, Overview, or native use.
- Plugins currently have no daily auto-import flow. Store the preference without adding one. Manual Plugin scan still shows New and permits import.
- Successful manual Skill Import, Add MCP, and Library-only imports clear the matching exclusion. Initial organization is not daily Auto import and ignores these exclusions.

## Write validation

Application uses Adapters to generate bounded configuration changes. Rust validates paths, identities, read-only scopes, snapshots, and reference sets.
Shared configuration may change only targeted entries. Link deletion removes nodes only.
See [Storage and safety](storage-and-safety.md) for full rules.
