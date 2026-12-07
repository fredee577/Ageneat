# Automation

English | [简体中文](../cn/automation.md)

Overview discovery runs independently. The three automation switches are independent; Edit still performs full checks.

## Order and scope

Discover → optionally import → optionally relink → optionally manage → optionally check Modified → display.

| Action | Default | Project | Agent user scope | Shared |
| --- | --- | --- | --- | --- |
| Auto-import to Library | On | Skill, MCP | Skill, MCP | Skill |
| Auto-link to Library | Off | Skill links | Skill links | Skill links |
| Auto-manage Resources | Off | Skill, MCP, Plugin | Skill, MCP | Skill |
| Overview Modified checks | Off | Compare baselines | Compare baselines | Editor checks remain independent |

Defaults are defined in [preferences.ts](../../src/contracts/preferences.ts).
See [Read-only protection](storage-and-safety.md#read-only-protection) for user-scope rules.

## Discovery and caching

- Check direct Skill children, directories, and `SKILL.md`. Do not read bodies or traverse attachments.
- Search Adapter primary roots before compatible roots. Deduplicate real roots and Skills while preserving logical paths.
- Parse native MCP entries without comparing content during discovery.
- Exclude broken, cyclic, unreadable, or out-of-scope links from lightweight results.
- Instruction and Plugin use their own native readers.
- Run on the first Overview visit in each discovery cycle. Returning reuses results; refresh starts a new cycle.
- Coalesce in-flight requests for the same scope. In-app saves invalidate related caches. Do not watch files.
- Cache failures until the next cycle to avoid repeated work. Turning a switch off does not undo completed writes.
- Card preloading and list loading do not directly trigger management. External additions appear in the next cycle.

## Auto-import to Library

- The application owns import tasks and progress. Navigating between Agent and Project pages only unsubscribes the view; it does not cancel or reset imports. Returning to Overview restores the running or completed snapshot without duplicate imports.
- Manual refresh and relevant configuration changes may still invalidate caches. Disabling auto-import stops subsequent entries while already-started writes finish. Tasks are not guaranteed to continue after the application exits.

- Match Library identity. In library does not imply identical contents.
- Leave native configuration, links, enablement, and Lock unchanged.
- Do not overwrite same-name resources. Keep failure reasons and check again next cycle.
- Exclude managed items early. Do not recreate their missing Library resources automatically.
- Treat normally absent directories or empty configuration as zero resources. Read and parse failures are not empty data.
- Deduplicate the same resource across projects. One failure does not block other items.
- Check deletion ignore preferences before import; Rust validates them again. See [Auto-import exclusions](library.md#auto-import-exclusions) for manual import rules.

### Agent user-scope plugins

- Reuse configuration and lightweight installation information already read by Overview without another full Plugin scan. Only configured plugins are eligible, including disabled entries.
- Use Adapter Library identities to exclude existing, archived, ignored and read-only entries. Deep-read only New sources through the manual import resolver and Rust safety checks.
- Application-owned queues continue across navigation and restore progress on return. Per-item failures do not block the batch. Unchanged failures retry after explicit refresh, not navigation.
- Do not change native configuration, enablement or installation directories, or upgrade existing versions. Project plugins and manual scan/import retain their existing behavior.

## Auto-link to Library

Only process writable individual Skill links whose package contents match Library.

- Skip hashing links already pointing directly to the matching Library resource.
- Exclude real directories, whole skills-root links, broken links, and paths under linked parents.
- Do not change source or Library contents. Matching names do not justify replacing different versions.
- Agent → Shared → Library may become Agent → Library.
- Do not create Lock for unmanaged items. Update matching managed link targets without converting Copy records to Link.
- Cache hashes by real directory within the batch. Revalidate independently before execution; cached results do not authorize writes.
- Success updates the current link cache. Failure invalidates it. See [Interrupted operations](storage-and-safety.md#interrupted-operations).

## Auto-manage Resources

Add management records when identity matches, the resource exists in Library, and it is unmanaged and writable.
Regular Skills and MCP entries with different content may also be managed. Use Library as the baseline, preserve native content, and show Modified when applicable.

| Type | Match and record |
| --- | --- |
| Regular Skill | Match resource ID; record Library content hash without overwriting files |
| Link Skill | Require matching contents and the corresponding Library target; skip external links |
| MCP | Match native name and resource ID; record the Library entry baseline |
| Plugin | Match Agent and full identifier uniquely; record project ownership |

Only manage the primary native Skill directory. Do not move compatible-directory resources to manage them.
Leave resources, enablement, links, and `.gitignore` unchanged. Do not create an empty Lock when nothing matches.
Preserve existing references, baselines, and project fields. Shared does not add Agent ownership records.

Stage the existing Lock under `~/.ageneat/tmp/project-auto-manage/`, validate, replace atomically, then clean up.
Pending recovery blocks management. Failure preserves Overview and manual editing; retry in the next cycle.

### Early exclusions

Read Lock before processing unmanaged candidates. Exclude managed Skills before reading bodies or hashing.
MCP still requires reading the shared configuration; exclude entries, not the whole file.
Exclude owned Plugins by full identifier. Recheck Library, sources, links, and Lock before execution.

## Modified and display metrics

The Modified switch affects Overview only. Edit and write-safety checks are unchanged.
When enabled, compare against Lock/Library baselines. When disabled, still show discovered resources and management state.
Cache comparisons per scope and cycle; invalidate after save or refresh.

Metrics are independent of discovery and Modified:

- Copy: read native name, description, and package size without content hashes.
- Link: read the target `SKILL.md` for Preload; skip attachments and show `—` for Size.
- Estimate Preload from name/description UTF-8 bytes, not a model tokenizer.
- Keep placeholders for individual failures without blocking the table. Same-name Library metrics cannot replace native metrics.

## Implementation

- `application/resource-discovery.ts`: discovery cache and link updates.
- `application/project-resource-maintenance.ts`: order, request coalescing, and cycles.
- `application/project-auto-import.ts`: imports.
- `application/auto-relink.ts`: relinking.
- `application/project-auto-manage.ts`: management workflow.

Rust independently validates sources and write boundaries before commit. Discovery results do not authorize writes.
