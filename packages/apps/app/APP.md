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

## 1Password in the Browser panel

On macOS, use **Settings → Panels → Browser → Extensions** to install or manage 1Password. The extension runs in the regular local task browser (`persist:browser-tabs`). The key icon opens its popup for the current tab. Local agents with browser access can interact with signed-in pages. Remote hub sessions and isolated tabs use their own partitions.

The Settings installer verifies the Chrome Web Store package on install, update and restore. Earlier installs reuse the signed archive. The old private profile's sign-in data stays in that profile, so users may need to sign in again. For local development, set `SLAYZONE_DEV_1PASSWORD=1` in the repository’s `.env.local` or run `SLAYZONE_DEV_1PASSWORD=1 pnpm dev` to close the automatic Chromium debugging port and enable the installer.

## Decision Log

**2025-01: Monorepo migration**
Moved from single-package to pnpm workspaces with domain packages.

**2025-01: Dependency injection for handlers**
Handlers receive `ipcMain` and `db` as params instead of importing globals.
