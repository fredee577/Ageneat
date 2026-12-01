# Initial organization

English | [简体中文](../cn/initialization.md)

Initialization organizes user-level global configuration and imports resources into Library. For daily maintenance, see [Automation](automation.md).

## Execution order

Discover installations → scan and select → precheck → resolve conflicts → wait for Start Organize → back up → organize → finalize.

No backup is created before Start Organize. If backup fails, organization does not run.
A `libraryOnly` run skips backup but still waits for the user to start.

## Discovery results

After Finding completes, merge `agentInstallations` into `~/.ageneat/setting.json`. Preserve other settings and Agents outside this run. START SCAN saves user corrections again.

- A missing `configRoot` is `null`; the UI still shows the Adapter's expected directory.
- `manualAdjust` is `false` for automatic results and `true` after the user changes an edition's installation state.
- A manual change clears that edition's old version. It preserves `executablePath` and `launch` evidence and leaves other editions unchanged.
- Unsupported editions are not saved. Finding's `–` is display-only.
- An existing default directory can be scanned even if neither edition is installed.
- If an edition is installed but the default directory is missing, show `config root missing`; do not scan or organize. If both are absent, do not scan or display a row.
- If every result is a missing-directory row, Finish initialization saves the completed state and opens the daily UI. Save failure shows a Modal and keeps the current page.
- Rechecking preserves manual installation conclusions while refreshing automatic evidence and the default directory. A manually uninstalled edition has no version.

## Discovery boundaries

- Claude supports CLI only. Do not query or save Desktop installation state or offer its controls. Codex supports CLI and Desktop.
- Config Root uses the current user's default `.claude` / `.codex` only. Custom roots are unsupported. Scanning requires the directory, not confirmed installation.
- CLI discovery first uses the user's Shell/PATH, including correctly configured npm, nvm, fnm, and Volta. Fallbacks cover native, Homebrew, default nvm, and Windows npm/WinGet entries. Do not enumerate package managers, scan disks recursively, or inspect WSL/remote environments.
- Codex Desktop checks macOS Applications/Spotlight and Windows standard locations/declared Appx registrations. It does not launch the app.
- Installation state is `Installed` or `Uninstalled`. Manual corrections persist. Initialization does not show CLI launch diagnostics; launch capability is checked when used.

## Resource handling

| Type | Original location | Library |
| --- | --- | --- |
| Instruction | Clear contents or remove links as planned | Save as reusable modules |
| Skill | Move/copy files or remove/rebuild links | Store complete Skill files |
| Plugin | Disable at user scope | Save plugin information; leave installation files in place |
| MCP | Disable at user scope | Save complete connection configuration |
| Read-only | Leave native resources unchanged | Collect only when import is allowed |

The confirmed plan determines the action. Resource type alone does not define deletion scope.

## Selection and conflicts

Entry point: [organize-workflow.ts](../../src/application/organize-workflow.ts).

- `prepareOrganize()`: precheck candidates, resolve conflicts, then wait. Start Organize creates the backup before executing the confirmed plan. Backup failure blocks organization. `libraryOnly` skips backup, not user confirmation.
- `startOrganize()`: back up, organize selected resources, run silent `libraryOnly` import, then finalize when completion conditions are met. Finalization registers agent-lock, creates the initial Preset, and continues initialization.

| Term | Behavior |
| --- | --- |
| Unselected Mode category | Leave sources unchanged. Eligible Skill/MCP/Plugin items use `libraryOnly`; Instruction is not imported |
| `userSkip` | Skip an Instruction entirely; copy a Skill; retain MCP/Plugin source configuration while allowing import. Conflict-linked items and symlinks do not offer this option |
| Protected | `access:readOnly`. If scan/import are allowed, use `libraryOnly`. Do not modify sources or register Lock ownership. Show read-only protection in the plan |
| `libraryOnly` | No source changes or backup. Silently skip same-name content conflicts and failures; do not mark failures successful. Recheck Library during execution |

`userSkip` does not shrink or clear the backup. Initialization's `replace / new / remove` import decisions are separate from configuration's `Keep existing / Replace` decisions.

## Library-only import

Scanning is read-only. After Start Organize, organize selected items, then import unselected Skill, Plugin, and MCP resources. Instruction is excluded. `import: false` blocks import. Read-only MCP/Plugin items that allow scan/import use this flow whether their category is selected or not.

- Copy Skills; register other resource types without changing sources.
- Deduplicate against Library after organization. Existing resources, including other versions, are neither overwritten nor prompted.
- A library-only run waits for Start but creates no backup. Individual failures remain silent and stay out of the organization error summary.
- Application: `src/application/library-only.ts`.
- Native contract: `src/contracts/library-only.ts`; Rust: `src-tauri/src/runtime/library_only.rs`.
- The contract carries no `backupId` or source-write instructions. Stage new resources completely before registration.

## Initial management records and Preset

- After organization and library-only import, verify retained resources eligible for management.
- Matching regular Skills and trackable MCP entries can enter user-level Lock.
- Do not register Instruction, user-level Plugin, symlinks, or Shared Skills here.
- Registration must not change native configuration. Skip content mismatches; resolve them later in Edit.
- Preserve existing Locks. An empty Lock may be created when nothing qualifies.
- Continue after an individual Agent failure and report collected errors.
- Create the `Previous setup` Preset to quickly reapply the original configuration.

Entry point: [create-initial-agent-locks.ts](../../src/application/create-initial-agent-locks.ts).
See [Shared Skills](configuration.md#shared-skills) for its initialization rules.

## Completion statistics

- Instruction `EST. TOKENS` is final estimate minus initial scan estimate. After organization or successful New Instruction writes, reread final files through the same Adapter.
- Per Agent, divide deduplicated Instruction UTF-8 bytes by 4 and round up.
- Unorganized, copied, protected, or skipped files still count if they remain in scan scope.
- New Instruction refreshes only Agents confirmed written by the native layer.
- Skipping New Instruction still rereads final state and preserves changes from organization.

Skipping all organization keeps the Agent rows. Show `0` for a known unchanged result and `—` for policy-hidden, failed, or incomplete reads. This is a static estimate of files the Adapter recognizes, not exact model tokenization or actual conditional loading in a session.

The default title is `Initialization complete`. Show `Now, every new session will start lighter!` only when all Instruction deltas are known and non-positive, and at least one Instruction, Skill, Plugin, or MCP count decreased. Keep the title style and other removal/disable counting rules unchanged.

See [Configuration](configuration.md) for user-level paths, Locks, and shared execution rules.

## API key boundary

API keys do not participate in initialization scanning, organization, import-state comparison, or silent import. Add them manually through Add API key. See [API configuration](api-providers-and-models.md).

Adapters may read shared MCP/Plugin files, and backup/recovery covers them. Do not extract or separately collect their keys. Preserve existing credentials when changing other resources. Do not clear native credentials, historical backups, or Registry data. Resetting interrupted initialization also preserves manually added credentials.

## Backup and recovery

Initialization backups remain in `~/.ageneat/backups/`.
Skipping an item does not shrink or clear them. Backups restore files; Presets reapply configurations.
See [Storage and safety](storage-and-safety.md) for temporary files and write protection.
