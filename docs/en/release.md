# Build, release, and updates

English | [简体中文](../cn/release.md)

## Update scope

Use private GitHub Releases as the single source. Support macOS Apple Silicon, macOS Intel, and Windows x64 NSIS.
After download and signature verification, install and restart automatically. Show release notes on the new version's first start; dismissing them prevents repeat display.
Updating locks the UI and shows progress, fallback download links, and release notes.
Users can exit during download, but not after installation starts. Cancellation or failure unlocks the UI.
Before updating, pause new writes and wait for operations holding the shared write lock. Stop the update if this exceeds 30 seconds.
Unsaved drafts are not protected. There is no install-later option, startup auto-install, or persistent download queue.
Development mode can check versions but cannot install updates or replace the development process.

## File responsibilities

| File | Responsibility |
| --- | --- |
| `src/application/updates/app-updater.ts` | State, order, duplicate prevention, and failure recovery through testable interfaces |
| `src/app/app-updater.ts` | Tauri wiring and delayed startup checks |
| `src/ui/features/updates/app-update-ui.tsx` | Version card, update overlay, and notes using Modal and Button |
| `src-tauri/src/commands/app_update.rs` | Private Release lookup, authentication, download, signature verification, install, logging, and restart |
| `src-tauri/tauri.conf.json` | Verification public key, update artifacts, and Windows install mode |
| `.github/workflows/release.yml` | Cross-platform builds, signing, and draft Release assembly |
| `scripts/update-release.mjs` | Collect update packages and generate the manifest from GitHub asset IDs |

## Downloads and credentials

Rust's `REPOSITORY` constant defines the repository, currently `fredee577/Ageneat`.
Query the latest published stable Release, then its `latest.json`. Exclude drafts and prereleases.
Use GitHub API asset URLs, not private-repository browser download URLs.
Accept only assets from the same repository and Release. Do not forward credentials to other servers.
Never return credentials to React, log them, or bundle them.

Credential priority:

1. Process environment variable `AGENEAT_UPDATE_TOKEN`.
2. Plaintext file `~/.ageneat/secrets/update-token` for the current user.

For testing, use a fine-grained PAT limited to Contents read access on this repository.
On macOS, use file mode `600` and parent mode `700`. On Windows, use a private current-user directory with restricted file access.
Desktop launch may not inherit terminal variables; prefer the local credential file for installed-build tests.
Do not commit credentials or put tokens in URLs.

## Release notes

After signature verification and before install, write the target version and notes to `pending-update.json` in Tauri's local app data directory.
Show notes only when the running version matches the target. A failed install or old running version must not imply success.
Closing removes the record. Notes do not require network access after restart.
The Windows installer exits the old app and launches the new one. On macOS, the backend restarts after installation.

## Release preparation

Updater signing and Apple application signing are separate.
The local updater private key is at `~/.ageneat-release/updater.key`, outside the repository. Back it up separately.
The public key is in Tauri configuration. Losing the private key affects future updates for installed clients; do not regenerate it casually.

GitHub Actions Secrets:

- `TAURI_SIGNING_PRIVATE_KEY`: required private-key contents.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: set if the key has a password. The current local key has none and relies on file permissions.
- `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`: macOS application signing.
- `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`: Apple notarization credentials.

Without an Apple certificate, ad hoc signing is for internal tests only and does not satisfy distribution requirements.
Windows code signing is not integrated; test installers may trigger OS warnings.

## Release sequence

1. Align versions in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and lockfiles.
2. Prepare `docs/releases/<version>.md`, English first, then Chinese. Commit and push a `v<version>` tag, or run the workflow manually.
3. CI validation runs first. Build all three architectures and check signatures; create/update the draft Release only after success.
4. Upload update packages before generating and uploading `latest.json`. Do not overwrite a published Release.
5. Check draft notes and artifacts. Test before publishing manually.
6. If Release text changes, also update `latest.json.notes`. Clients display the manifest notes.

## Acceptance checks

Upgrade between two actual installed versions; development mode cannot substitute.
Verify both macOS architectures and Windows. Build success does not prove platform acceptance.
Check missing/unauthorized tokens, missing Releases/assets, download failure, signature failure, installation failure, and restart.
Confirm Library, Agent configuration, and Locks remain unchanged. Show notes only after a successful upgrade.
R2, delta updates, automatic rollback, and a data migration framework are outside scope.

If release assembly fails, run the workflow manually with `artifactsRunId`. Reuse successful artifacts from the same version and retry upload/manifest generation only.
