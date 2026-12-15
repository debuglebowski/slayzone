# Desktop App

Electron shell that composes domains into a runnable application. No business logic.

## Responsibilities

- Window management (frameless, close handling)
- Main process initialization (db, IPC handlers)
- Renderer entry point (providers, routing)
- Shell components (sidebar, tabs, search)

## Composition

```
main/index.ts
├── Creates BrowserWindow
├── Initializes SQLite database
└── Registers domain handlers (injected ipcMain + db)

renderer/main.tsx
├── PtyProvider (terminal state)
├── ThemeProvider (theme state)
└── App.tsx (sidebar, tabs, dialogs)
```

## Key Files

| File | Purpose |
|------|---------|
| `src/main/index.ts` | Electron entry, handler registration |
| `src/main/db/` | SQLite setup, migrations |
| `src/preload/index.ts` | IPC bridge (window.api) |
| `src/renderer/src/App.tsx` | Main React component |
| `src/renderer/src/components/sidebar/` | Project navigation |
| `src/renderer/src/components/tabs/` | Task tab management |

## Domain Dependencies

All domains injected via IPC:
- `@slayzone/terminal/main` - PTY handlers
- `@slayzone/task/main` - Task CRUD, AI handlers
- `@slayzone/projects/main` - Project handlers
- `@slayzone/tags/main` - Tag handlers
- `@slayzone/settings/main` - Settings, theme handlers

## Private browser sessions

Set `SLAYZONE_DEV_1PASSWORD=1` in the repository’s `.env.local` or launch with `SLAYZONE_DEV_1PASSWORD=1 pnpm dev` to test the macOS task Browser panel flow with the automatic Chromium debugging port closed.

Packaged macOS builds offer **Open with 1Password** in the task Browser panel menu. The current HTTPS page opens inside that panel with 1Password controls in its toolbar. **Close private sign-in** returns to the original task page. The private browser uses `persist:launch-browser` with its own extension store, and verifies the Chrome Web Store package on install, update and restore. Credential entry, vendor popups and signed-in pages share that private session. 1Password requires a process without Chromium remote debugging or Playwright. The signed preview uses the pilot's `persist:human-sign-in` test vault.

These sessions stay outside task tabs, relay registration and app browser snapshots. Main checks the actual `WebContents` session for relay and direct browser operations, including capture and DevTools. In-flight work stays bound to its original tab registration and discards results if that registration ends. Local file previews deny the reserved session storage paths and their symlink aliases. Existing task tabs keep their current browser access.

This boundary covers SlayZone browser APIs. Same-user shell and filesystem access, OS screen capture, and process debugging can cross the boundary.

## Decision Log

**2025-01: Monorepo migration**
Moved from single-package to pnpm workspaces with domain packages.

**2025-01: Dependency injection for handlers**
Handlers receive `ipcMain` and `db` as params instead of importing globals.
