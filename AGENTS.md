# AGENTS.md

## Project Overview

Mx. Voice — Electron desktop app for managing and playing audio tracks (live events, shows).
Vanilla JS + Bootstrap 5 renderer, no bundler. Native ES modules loaded via `<script type="module">`.

## Project Structure

- `src/main/` — Main process: app lifecycle, IPC handlers, database, file operations, auto-update
- `src/renderer/` — Renderer process: ~30 ES modules in `modules/`, loaded by bootstrap system
- `src/preload/` — Context-isolated IPC bridge. Bundled via esbuild (`npm run build:preload` required before start/test)
- `src/stylesheets/` — `index.css` (structural), `colors.css` (light/dark theme colors), `fonts.css`

## Architecture Gotchas

- **No bundler** — bare npm specifiers (`'package-name'`) don't resolve in renderer. Use relative paths to `.mjs`/`.js` files in `node_modules/dist/`, or load via `<script>` tag as a global.
- **npm packages as globals** — Howler, WaveSurfer, Mousetrap, DOMPurify are loaded via `<script>` tags in `index.html`, accessed as `window.Howl`, `window.WaveSurfer`, etc.
- **JSON can't be ES-imported** — Electron enforces strict MIME type checking. Use `.js` files with `export default` instead.
- **IPC responses are wrapped** — all `secureElectronAPI` calls return `{ success, data }` or `{ success, value }` objects, not raw values. Always unwrap before use.
- **Module registry requires `export default`** — the bootstrap loader (`app-bootstrap/index.js`) checks `module.default` to register modules in `window.moduleRegistry`.
- **Context isolation is ON** — `contextIsolation: true`, `nodeIntegration: false`. All main↔renderer communication goes through `secureElectronAPI` exposed via contextBridge in the preload.

## Database

- **SQLite via WASM** (`node-sqlite3-wasm`) — not a Node.js native binding. Tables: `categories`, `mrvoice` (songs). `mrvoice` uses `AUTOINCREMENT`, so song ids are never reused (shows store song ids); older tables are rebuilt once on startup.
- **Raw SQL via IPC** — renderer calls `secureDatabase.query(sql, params)` / `secureDatabase.execute()` which invoke main-process handlers. No ORM.
- **Schema auto-migration** — `CREATE TABLE IF NOT EXISTS` + idempotent `ALTER TABLE ADD COLUMN` for new columns. No migration framework.

## Profile System

- **Directory structure** — `userData/profiles/<SanitizedName>/` contains `preferences.json`, `shows.json` (saved shows + active show; `shows.json.prev` is the last good copy), `state.json` (frozen), `hotkeys/` subdirectory.
- **Profile name sanitization is critical** — `sanitizeProfileName()` removes special chars. A profile's `shows.json` lives in its sanitized directory, and its recovery record (`userData/recovery/<sanitized name, lowercased>.json`) is keyed by the same sanitized name; sanitize inconsistently and shows or recovery load from the wrong place.
- **"Default User"** — auto-created on first run. Cannot be deleted. Switched via launcher UI or `--profile=` CLI arg.
- **Shows** — a show is a saved hotkey + holding-tank layout. Only Shows menu commands (Save/Save As/Revert/Rename/Delete/Import) change a saved show; Rename and Delete act on the active show only; opening a profile can also create `shows.json` (migration) or repair it from `.prev`. Switching shows and Import Show ask to save unsaved changes first; quit, closing the window, profile switch and Log Out never ask and discard the live layout.
- **Tab files** — a single hotkey tab (`.mrv`: `f1::<id>`…`f12::<id>`, optional `tab_name::<name_with_underscores>`) or holding-tank tab (`.hld`: one id per line) saves to and loads from a file via the tab's ⋯ menu (`src/renderer/modules/ui/tab-files.js`). Main shows the dialogs, writes, reads and validates (`file:save-hotkey-tab`, `file:load-hotkey-tab`, … in `file-operations.js`); keep the formats unchanged so files work with older versions. Loading changes the live session only.
- **Show colors** — self-contained: a show's optional `color` (palette key or null, Shows → Color, saved at once) is mirrored by `shows/show-color.js` as `<html data-show-color>`, and every rule in `src/stylesheets/show-colors.css` is scoped under that attribute. The color paints only the window background behind the panels (`.container-fluid`), never `--panel-color`, so panels and dialogs stay neutral. Remove the link or the attribute and the window is uncolored.
- **Played counts** — per-song play counts for the night (`shows/played-counts.js`, pills in `shows/played-pills.js` + `played-counts.css`), counted once at playback start in `audio-manager.js`; persisted by the main show session to `userData/recovery/<key>.played.json` for crash restore, not part of any show and never affecting `dirty`.
- **Crash recovery** — live-session snapshots go to `userData/recovery/<key>.json`, outside the profile dir. After a crash the next open offers to restore it (default: restore the show in progress; Return takes it). `saveProfileState()` writes only there, behind the restoration lock. A Windows session end (shutdown, restart, log off) retires the records synchronously in the `session-end` handler (`showSession.endForShutdown()`): Windows does not wait for a promise.
- **Exit marker** — `userData/last-session.json` (`exit-marker.js`) is `running` from launch, `clean` at `will-quit`, `session-end` on a Windows session end. The next launch reports what it found as `previous_exit` on `app_launched` (`unclean` = the process never finished quitting). `app.exit()` skips `will-quit`, so a path that uses it must call `markCleanExit` first. A dead renderer or child process is reported as `renderer_process_gone` / `child_process_gone` (`process-gone-analytics.js`).
- **`state.json` is frozen** — a migration source only, never written. First open of a profile (or a restored pre-shows backup) turns it into a show named "Default Show".

## Dark/Light Theming

- The main window uses `body.theme-light` / `body.theme-dark`, applied by `theme-management`. `data-bs-theme` on `<html>` is used only by the launcher window. System preference detected via `matchMedia`.
- User preference stored per-profile as `screen_mode` (auto/light/dark).
- Structural styles in `index.css`, color-dependent styles in `colors.css` (separate light/dark sections).

## Reskin (4.4)

- **Two revertible stylesheets** — `src/stylesheets/reskin.css` (tier 1: type, song rows, F-key badges, flat surfaces) and `reskin-tier2.css` (player bar, search table) load last in `index.html`. Remove either `<link>` to drop that tier; remove both and the app looks as it did. To remove everything, `git revert -m 1` the reskin merge.
- **Song labels** — hotkey slots and holding-tank rows are filled by `setSongLabel` (`src/renderer/modules/ui/song-label.js`): title, artist and time pieces, with hidden " by " / "( )" separators so the row's text still reads "Title by Artist (0:21)". Style the pieces, never `.hotkeys span` (index.css scopes its rules to `li > span.song`). One time format everywhere: `formatDuration`.
- **macOS title bar is structural** — the main window uses `titleBarStyle: 'hiddenInset'` on macOS only (`main-window-factory.js`); `index.css` draws the 30px drag strip under `body.platform-mac` (set synchronously in `renderer.js`), and full screen hides it. Windows and Linux keep the native title bar and menu bar.

## State Management

- **Shared state** — `window.sharedState` (singleton Map) holds runtime state: currentSong, hotkeys, holding-tank data, animation frame IDs.
- **Show session status** — the main-process show session is `idle` / `loading` / `ready` / `failed` / `unreadable` (`idle` before the first open and after it ends). Save, Save As, Revert, Rename and Delete need `ready`, and Revert to Saved also needs `dirty`; recovery writes are refused until then. The Shows menu is rebuilt from the session, including whenever the visible `dirty` flag flips.
- **Unsaved-changes dot** — the session's `dirty` flag (in `state()` and in each `saveRecovery` result) is set when a recovery save writes and cleared when it retires as equal, and by open, switch, revert, import, deleting the active show, Save, Save As and startEmpty; restoring a recovery record sets it. `profile-state` passes each result's `dirty` to the header through the `show-dirty-changed` window event, which shows `#show-dirty`.
- **Cross-module events** — modules communicate via `window.addEventListener('custom-event')` for search, categories, audio control.

## Auto-Update

- **electron-updater + GitHub releases** — release notes fetched and sanitized via DOMPurify before display.
- **Three kinds of check** — at launch (release-notes modal), every 12 hours in the background (quiet toolbar indicator, `update-scheduler.js`), and **Check for Updates…** in the macOS app menu / Help menu (`manual-update-check.js`). The manual check opens the modal for a found update and a message box for everything else (up to date, failed, downloading, downloaded, not an installed build); a background check never starts while it runs.
- **Prerelease builds** — controlled by `EP_PRE_RELEASE` env var and per-profile `prerelease_updates` preference. The updater reads the global store's copy (it is set up before any profile opens), so `prerelease-preference.js` copies the profile's value there whenever a profile opens, at launch and on a switch. 4.3.2 only copied it on a Preferences save, from whichever profile saved last.
- **Version prereleases as `X.Y.Z-beta.N`, never `-pre.N`** — installs with prereleases enabled are pinned to electron-updater's `beta` channel (`src/main/modules/update-channel.js`), which offers the newest stable *or* beta release. Any other prerelease id (e.g. `pre`) is a custom channel that only sees its own releases, which stranded `-pre` installs away from stable releases.

## Analytics

- **Anonymous, consent-gated** — `src/main/modules/analytics.js` (PostHog) is the one sink; `trackEvent` enforces consent and opt-out for main and renderer callers, and is off in dev/test unless `ANALYTICS_ENABLED=1`. The renderer sends through `secureElectronAPI.analytics.trackEvent`.
- **Counts and fixed labels only** — never a song title, search text, file name or path, profile, show or tab name, song id, or raw error message. Reduce an error to a label first (`describeUpdateError`, `describeSoundError`).
- **Tracking never changes behaviour** — a tracker that throws must not break the feature; modules created before analytics exists take a `track` callback (`trackEvent` in `index-modular.js`).
- **Problem signals** — `song_play_failed`, `library_open_failed`, `shows_file_problem`, `recovery_record_unreadable`, `backup_failed`, `backup_restored`, `update_failed`, `update_not_installed`, plus `previous_exit` on `app_launched` and the process-gone events (see Exit marker). **Usage** — `playback_control`, `show_layout_stats` (also carries `missing_songs`), `tour_shown` / `tour_closed`, and `songs_played` / `unsaved_changes` on `app_closed`.

## Adding New Modules

1. Create module in `src/renderer/modules/<name>/index.js` with `export default`
2. Register in `src/renderer/modules/app-bootstrap/module-config.js`
3. For menu-triggered features: add IPC handler in `src/preload/modules/secure-api-exposer.cjs`, menu item in `src/main/modules/app-setup.js` (both macOS and Windows/Linux sections), listener in `src/renderer.js`. Shows menu items live in `src/main/modules/show-menu.js`.

## What's New Tour

When adding user-facing features, add tour steps to `src/renderer/modules/whats-new/tours.js` keyed by release version. Register helper functions in `src/renderer/modules/whats-new/index.js` via `tourManager.registerHelper()` for steps that need to open modals or set up UI. Before release, update the version key in `tours.js` to match `package.json`.

## Commands

- `npm run build:preload` — bundle preload script (required before start/test/build)
- `npm start` — build preload + launch app in dev mode
- `npm run test:unit` / `npx vitest run` — run unit tests
- `npm run test:unit:coverage` — run unit tests and enforce required coverage thresholds
- `npm run test:no-skips` — reject skipped or fixme tests anywhere under `tests/`
- `env -u ELECTRON_RUN_AS_NODE E2E_BACKGROUND=1 npm test` — run E2E tests in parallel (4 local workers by default). On macOS, ALWAYS set `E2E_BACKGROUND=1` (or use `npm run test:background`) so app windows stay hidden and never steal focus from the developer. On macOS/Linux, Electron cannot launch its GUI if `ELECTRON_RUN_AS_NODE` is inherited from an IDE
- `env -u ELECTRON_RUN_AS_NODE PWWORKERS=<n> npm test` — override local E2E parallelism; use `PWWORKERS=1` only when diagnosing timing-sensitive behavior
- `npx eslint src/` — lint source files (not in CI)
- `npm run build` — package app via electron-builder
- `npm run release:mac` / `release:win` / `release:linux` — signed production builds

## Testing Patterns

- **Required local policy check** — before handing off test-affecting changes, run `npm run build:preload`, `npm run test:no-skips`, and `npm run test:unit:coverage`. Run relevant Playwright suites for Electron lifecycle, IPC, filesystem, audio-control, or DOM behavior.
- **No skipped tests** — `test.skip`, `test.fixme`, `it.skip`, `describe.skip`, and equivalent directives are prohibited. Make the scenario deterministic or replace it with a lower-level contract test. For environment-specific capabilities, keep state/UI assertions active and condition only the hardware-specific measurement.
- **Coverage floors** — thresholds in `vitest.config.js` are required CI gates. Raise them when coverage rises. Do not lower them without explicit justification from the user or in the pull request.
- **Two independent gates** — Vitest coverage does not replace Playwright. Unit coverage protects deterministic logic and failure paths; macOS/Windows E2E protects the real Electron/process/DOM boundary.
- **Unit tests** (Vitest): `tests/unit/renderer/` and `tests/unit/main/`. Mock `window.secureElectronAPI` and `window.debugLog` in test setup.
- **E2E tests** (Playwright): `tests/e2e/seeded/` for tests with pre-populated data. Use `launchSeededApp(electron, 'suite-name')` and `waitForAppReady(page, app)` from `tests/utils/seeded-launch.js`.
- **Local E2E invocation** — on macOS/Linux, run `env -u ELECTRON_RUN_AS_NODE E2E_BACKGROUND=1 npm test`. On macOS, background mode is the default way to run locally: it hides the Dock icon and keeps all app windows hidden so the run never steals focus (Electron has no true headless mode; offscreen positioning does not work because macOS constrains shown windows back onscreen). Drop `E2E_BACKGROUND=1` only when visually debugging a failure — background-mode failure screenshots/videos may be blank. The default four-worker run is parallel-safe because every suite receives an isolated user-data directory. If the execution environment restricts GUI processes, run the command outside that restricted sandbox; sandboxed Electron launches can abort with `SIGABRT`/`kill EPERM` before tests execute.
- **Test isolation** — main process checks `APP_TEST_MODE=1` or `E2E_USER_DATA_DIR` env var and overrides `userData` path before Store creation.
- Test files in `tests/` are eslint-ignored by config — this is expected.

## Build & Packaging

- **electron-builder** — DMG+ZIP (macOS), NSIS (Windows), AppImage+deb (Linux). Config in `package.json`.
- **Code signing** — macOS: hardened runtime + notarization. Windows: YubiKey smart card via `build/signAllWindows.cjs`.
- **ASAR enabled** with embedded integrity validation. WASM files unpacked explicitly.

## CI/CD

- **GitHub Actions** — the Ubuntu unit job builds preload, enforces the no-skips rule, runs Vitest with coverage thresholds, and retains the HTML report. The independent E2E job runs Playwright on macOS and Windows. macOS runs with `E2E_BACKGROUND=1`, since its 1024×768 runner screen would shrink shown windows below the sizes layout tests set. Windows runs with shown windows: a never-shown window there is throttled and doubles the run. Windows shrinks a new window to fit the screen, so the launch helpers (`launchSeededApp`, `relaunchApp`) resize it back to the app's 1200×800. CodeQL runs separately. All run on PRs and pushes to main.

## Code Style

- Renderer modules use `window.debugLog?.info/warn/error()` for logging with `{ module, function }` context objects
- Bootstrap modals: use `safeShowModal`/`safeHideModal` from `src/renderer/modules/ui/bootstrap-helpers.js`
- Profile preferences: `secureElectronAPI.profile.getPreference(key)` / `setPreference(key, value)` — returns wrapped `{ success, value }`
- F1-F12 keys bound via Mousetrap for hotkey playback; Delete/Backspace to clear
