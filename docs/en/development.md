# Development and UI conventions

English | [简体中文](../cn/development.md)

## Run locally

Install Node.js, Rust, and the Tauri build dependencies for your platform.
Use the Node version range in [package.json](../../package.json).

```sh
npm ci
npm start
```

`npm run dev` starts Vite only. Use the Tauri development app for native file operations.

## Validation commands

```sh
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Run checks relevant to the change. Add regressions when workflows, Adapters, or execution contracts change.
Validate desktop interaction, installation, and upgrades separately. A successful build is not device acceptance.
Do not record one-off test counts or timings in these docs.

## devtool

Enabled by default in development and always disabled in production. Set `VITE_DEVTOOL=false` and restart to hide it initially. In development, press `Command + Shift + T` to toggle visibility.
Entry: [devtool.tsx](../../src/app/devtool.tsx). The panel loads on demand.

- Call existing services through explicit callbacks; do not duplicate workflows.
- Load the panel and Gallery on first display. Hiding unmounts the panel while keeping the development shortcut listener.
- Window persistence, normal recovery, and error diagnostics remain independent.
- API Key cleanup requires confirmation and deletes only Registry, not native configuration. Production rejects the native command.
- When removing devtool, keep normal workflows used by its callbacks. Gallery can remain independently.

## Shared components

[Component Gallery](../../src/ui/features/debug/component-gallery.tsx) is the only component preview and interaction reference.
Use actual components with local data. Cover default, selected, disabled, and required interactive states without real writes.
Keep shared styles in [components.css](../../src/styles/components.css) and reuse visual tokens.

### Modal layers

- `.modal`: content container, title, body, and actions inside the overlay.
- `.modal--standard`: regular layout and the `ActionDialog` default.
- `.modal--notice`: compact notice layout for recovery confirmations and operation errors.
- `.modal-delete`: set on `ActionDialog.className`; shares deletion title color, spacing, and default width.
- `.modal-<feature>`: feature-specific dimensions and content layout only.

Keep base styles in `components.css`. Page CSS must not redefine shared modal fonts, button sizes, or spacing.
`ActionDialog.className` belongs to the outer layer; `modalClassName` belongs to the inner `.modal`. Do not interchange them.

### Modal reuse

- Use `Button variant="danger"` for deletion and `secondary` for cancel.
- Project, Library, Plugin scan, and API slot removal share `.modal-delete`.
- `.modal-api-form` is shared by Add API key and API key config.
- `.modal-import-*` covers import/scan controls; `.resource-delete-*` covers deletion lists.
- Do not use the old `.modal-preset` for regular modals or borrow initialization styles for errors.
- Preview and verify interactions in Gallery without real deletion.

Use Modal for structure. Use ActionDialog for confirmation, focus management, and Escape handling.
All closing paths call the business callback. Block closing while busy; the caller handles unsaved drafts.

## Connecting UI rules

1. Register the page and stable control ID in [agentUiControls](../../src/contracts/agent-config.ts).
2. Configure `agents.<agentId>.ui.<page>.<controlId>` in `agent-config.json`.
3. Call `useAgentUI(agentId, page, installation).get(controlId)`. Use `visible`, `disabled`, and `reason` for rendering, availability, and explanation.

`when: "desktopInstalled"` checks the supplied `installation.desktop === true`, not the product's supported editions. The hook does not locate controls by DOM ID or CSS class.

**JSON alone does not control the UI.** Controls must opt in. User/project resource pickers already use `resourcePicker.<kind>.load`, defaulting to `true`. `false` filters candidates only; it does not change Overview, Lock, Preset application, or write permissions. UI state never replaces business or native safety checks.

See [agent-config.jsonc](agent-config.jsonc) for fields and [Initialization](initialization.md) for discovery.

## Settings

Sections are General, UI, and Automation. Save changes immediately; on failure, retain the old value and report the error.
Language uses top-level `locale`; other preferences use `preferences`.
See [preferences.ts](../../src/contracts/preferences.ts) for fields and defaults.

## Page restoration

The daily UI remembers the last top-level page: Home, Projects, Agents, Library, or Settings. Restarting on the same local calendar day restores it; starting on another day opens Home. Crossing midnight while running does not redirect the current page. WebView local storage holds the record, without drafts or temporary dialogs. Missing, invalid, or unavailable storage falls back to Home.

## Platform behavior

- Store Library link targets with forward slashes, supporting normalized Windows prefixes.
- Use platform link deletion for organization, deletion, and recovery. Preserve directory-link type when copying broken links.
- MCP resolves commands using the child process PATH/PATHEXT. Preserve explicit command paths.
- Discovery, MCP, and Git/npx imports share background process setup and cancellation cleanup.
- Project history supports UNC paths. Windows deduplication normalizes separators and drive letters, preserving directory case.
- Skill imports and copies reject Windows reserved names.
- When symlink permission is denied, suggest Developer Mode or Copy. Do not change the selected mode automatically.
- `npm start` launches Tauri directly on Windows and keeps the macOS launcher script.

## Validation boundaries

Mac tests can cover shared rules, workflows, and Rust regressions, but do not validate Windows system calls. Windows checks must cover `.cmd` arguments, directory/broken links, processes and file locks after cancellation, UNC paths, normal permissions, and Developer Mode.

Create Windows private files with a protected current-user-only DACL; preserve it on atomic replacement. Private directories use inheritable current-user permissions. Unix retains `0600` / `0700`. Permission guidance follows an actual link-creation failure, not a separate startup probe.

## Paths and backups

- Validate user scope against the normalized real directory. Accept regular and `\\?\` paths; reject other roots.
- Native previews and Instruction editing share relative-path conversion. Handle Windows drives and UNC prefixes in the platform layer without bypassing link or traversal checks.
- API journals, configuration backups, and Shared removal backups use `sha256-<digest>` filenames. Content checksums remain `sha256:<digest>`.
- Do not migrate old names during development. Complete pending recovery before removing journals. Do not clear native Agent configuration or the entire Library.

## Link failures

- During Skill staging, preserve link-permission, access, and read-only-filesystem errors and return before journaling. Other errors already eligible for partial skipping remain skippable. Record retained managed Skills so old outputs pass execution/recovery checks.
- Windows `read_link` may strip `\\?\`, causing node hashes to differ. Normalize the prefix before hashing the link target. Do not resolve the target or collapse relative links; still detect retargeting. Unix hashing is unchanged.

## Platform responsibilities

- `src/domain/project-path.ts` centralizes path recognition, trailing separators, identity, and reveal-path joining. Preserve backslashes in POSIX names. Treat ordinary/extended Windows drive and UNC forms as equivalent identities without folding directory case, resolving links, or collapsing `..`.
- Claude project discovery, Claude/Codex sessions, and preview reveal actions share these rules. Identity is for matching; native reveal still receives the original absolute path and validates it independently. UI `formatPath` is display-only.
- `src-tauri/src/platform/filesystem.rs` owns staging creation, private permissions, file/directory links, link types, permission copying, and parent sync. Windows uses ACLs/link types; Unix retains modes/sync semantics. Platform returns I/O errors. Runtime owns authorization, transactions, backups, recovery, and business error mapping.
