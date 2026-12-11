# SlayZone

You and I are developing SlayZone, a desktop task management app with integrated AI coding assistants (Claude Code, Codex, Gemini, and more).

You (this instance) is actually running inside SlayZone now. We are dogfooding SlayZone, i.e. using SlayZone to develop SlayZone.

You are able to interact with the running SlayZone application via the CLI. But **you MUST load the** **`slay`** **skill before running any** **`slay`** **CLI command.** Do not guess subcommands or flags — the skill has the full reference.

You can omit the task-id unless you want to target another task — commands auto-resolve to your current task via `$SLAYZONE_TASK_ID` (always set in a task terminal). Trust the resolution: just run the command, don't check or echo the env vars, and pass an explicit task-id only when you deliberately target a different task.

## Engineering Mindset

Assume near-infinite dev capability. Always pick most sustainable, robust long-term solution — never the quick hack. But **never drop existing functionality** to get there. Migrate, refactor, preserve behavior.

## Stack

* **Runtime**: Electron 44

* **Frontend**: React 19, TailwindCSS 4, Radix UI

* **Database**: SQLite (better-sqlite3)

* **Backend**: Convex (cloud), Express (local API)

* **Terminal**: node-pty, xterm.js

* **AI**: Claude Code, Codex, Gemini, Cursor, OpenCode, Copilot, Qwen + custom modes

* **Protocols**: MCP (Model Context Protocol)

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system architecture and [PHILOSOPHY.md](./PHILOSOPHY.md) for structural principles.

## Commands

| Command          | Purpose                        |
| ---------------- | ------------------------------ |
| `pnpm dev`       | Start dev server               |
| `pnpm build`     | Build for production           |
| `pnpm build:mac` | Build macOS .app               |
| `pnpm typecheck` | Typecheck all packages via Turborepo: per-package cache, re-runs only changed packages + dependents (`--force` = no cache) |
| `pnpm test:e2e`  | Run E2E tests (requires build) — full suite = every group except `perf`, split into 14 duration-balanced deterministic shards (`e2e/shard-plan.mjs`, weights in `e2e/spec-durations.json`) run by a load-gated pool (`e2e/shard-pool.mjs`): a shard starts only while CPU + RAM have room, max 7 at once (`E2E_PROCESSES` cap, `E2E_SHARDS`, `E2E_ADAPTIVE=0` = fixed); load changes only how many run together, never which specs share a shard; passing args (`pnpm test:e2e e2e/core/64-x.spec.ts`) forwards them straight to Playwright |
| `pnpm test:e2e:perf` | Run the `perf` group alone (wall-clock budgets — needs a quiet box; not part of `test:e2e`) |
| `pnpm lint`      | Lint all packages              |

**Machine-wide CI lock.** `pnpm test:e2e` (+ `:perf`, `:chat`) and `pnpm test:unit` (+ `:fast`) first take a FIFO lock shared with other repos' local gates (`scripts/ci-lock.mjs`; same `/tmp/ci-local.{queue,lock}` files as madacademy `ci/lock.sh`) and print who holds it while waiting. Skipped when `CI` is set; `SLZ_NO_CI_LOCK=1` opts out. Local iOS builds take it too, at `taskpolicy -c utility` (`scripts/ios-build.mjs`): `pnpm --filter @slayzone/mobile ios [expo run:ios args]` locks only the build (prebuild, pods, xcodebuild), never Metro (started first on a free port, the app opens on it); `pnpm --filter @slayzone/mobile ios:exec <cmd>` locks any other build command (`xcodebuild archive`, `pod install`). Never run bare `expo run:ios` / `xcodebuild` / `pod install`.

A vitest run started directly (`npx vitest run …` anywhere) keeps at most half the cores busy: every directory with tests has a `vitest.config.ts` applying `localMaxWorkers` (`packages/shared/test-utils/vitest-workers.ts`); `SLZ_UNIT_WORKERS=<n>|all` overrides.

**Installs: never `--ignore-scripts` in the main checkout.** A plain `pnpm install` is safe while the dev app runs. Skipping scripts leaves node-pty's `spawn-helper` at mode 644, so every agent in the dev app fails with "The computer couldn't start the agent." (`posix_spawnp failed.`). If an install did skip them (`node_modules/.modules.yaml` `pendingBuilds` not empty), run `pnpm rebuild --pending && node scripts/postinstall.js` at the repo root (`rebuild --pending` alone left `spawn-helper` at 644 under pnpm 12).

## Dev Env Flags

Opt-in env vars for `pnpm dev`. Set inline: `FLAG=1 pnpm dev`.

| Flag                               | Default | Effect                                                                                                                                                                                                                                      |
| ---------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SLAYZONE_REACT_DEV=1`             | off     | Use React's **development** build instead of the prod-aliased dev default. Re-enables StrictMode + warnings.                                                                                                                                |
| `SLAYZONE_PROFILE=1`               | off     | Swap to React's profiling builds so `<Profiler>` fires `onRender`. Required by `e2e/perf/scenarios.spec.ts`.                                                                                                                                |
| `SLAYZONE_DEBUG_BOOT=1`            | off     | Verbose main-process boot logging.                                                                                                                                                                                                          |
| `SLAYZONE_REGISTER_DEV_PROTOCOL=1` | off     | Register the `slayzone://` custom protocol in dev. Needed when testing OAuth deep-link callbacks.                                                                                                                                           |
| `SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR=<abs dir>` | unset | Executables in this dir win over PATH for every process the computer spawns (chat agents, ptys). Used by the e2e chat group to swap `claude` for the scripted fake (`packages/shared/test-utils/fake-claude/README.md`); works with `pnpm dev` too. A dir merely prepended to PATH loses to the login-shell PATH the computer adopts at boot. |
| `SLAYZONE_DEV_PROVISIONING_PROFILE_PATH=<path>` | unset | macOS. Also read from the repo root's `.env.local` / `.env` (only this key; `~/` ok). Passkeys (Touch ID) in the dev browser panel: `pnpm dev` signs the dev Electron with this Developer ID profile (normally the committed `packages/apps/app/build/embedded.provisionprofile`, App ID `zone.slay.app`; releases keep `com.slayzone.app` and no profile until the bundle-id mover ships), its Developer ID identity and `build/entitlements.mac.passkeys.plist` (`scripts/sign-dev-electron.js`). Unset → next `pnpm dev` restores the ad-hoc signature + original bundle id. Dev shares `zone.slay.app` prefs/notification settings with an installed SlayZone. |
| `SLAYZONE_SIDECAR_HOT_RESTART=1`   | off     | Dev-only. Supervisor hot-restarts the sidecar when its on-disk build changes (server-src watcher rebuilds `bin.cjs`). Off = staleness only shown in Diagnostics tab, no auto-restart. `pnpm dev` always runs the server watcher regardless. |

**React transform**: Babel + `babel-plugin-react-compiler` in all modes (dev + prod). The compiler SILENTLY skips any component/hook it can't compile (`try/finally`, a ref read or written during render, manual memo deps it can't preserve, an `eslint-disable` of a hooks rule) — the build stays green and that function ships unmemoized. `pnpm lint:react-compiler` (in `pnpm lint`) fails on any skip not in `scripts/react-compiler-baseline.json`, and on baseline entries that now compile (`--update` rewrites it; it only shrinks). Patterns that compile: `useStableCallback` (`@slayzone/ui`) for handlers that read refs or fast-changing state, `promise.catch()` instead of `try/finally`, refs written in effects or handlers only.

**React prod in dev**: `pnpm dev` runs React's production build via a single lever — `optimizeDeps.esbuildOptions.define` sets `NODE_ENV=production` so the pre-bundled `react`/`react-dom` chunks resolve to `cjs/*.production`. Source + every pre-bundled dep share that one optimized React instance. Paired with `esbuild.jsxDev:false` (emit `jsx`, not `jsxDEV`, since the prod define stubs `jsx-dev-runtime`). **Do NOT** alias `react/*` to on-disk cjs files (serves source a 2nd React copy → dual dispatcher → `useMemo` null in ConvexAuthProvider) and **do NOT** add a top-level `define: process.env.NODE_ENV` (stubs the react-refresh runtime). `import.meta.env.DEV`/`__DEV__` stay `true`. `SLAYZONE_REACT_DEV=1` opts out; `SLAYZONE_PROFILE=1` overrides.

**HMR in dev**: channel kept enabled. Under prod React, react-refresh is an inert no-op (prod react-dom omits `scheduleRefresh` → no targeted hot-reload, never throws), but the channel is required for Vite's full-reload on dep re-optimize — without it, a runtime re-optimize leaves mixed dep-hash modules → multiple React copies. File changes trigger full page reload.

## Env Var Naming

1. Prefix `SLAYZONE_`. One exception: the shared IdP-role contract's `IDP_ROLES_ENABLED` (`true|false`), `IDP_ROLE_CLAIM`, `IDP_ROLE_MAPPING`, `IDP_RECHECK_INTERVAL_SECONDS` — same names in every service of the contract (docs/hub-sso-roles.md). Hub-only, in `NON_PREFIXED_INFRA` (stripped from terminals). Nothing else may follow it.
2. Name by what the value IS, not who reads it. App-specific → include the app (`SLAYZONE_HUB_ADDRESS`). Universal → don't (`SLAYZONE_ROOT`, `SLAYZONE_TASK_ID`).
3. Same concept → same suffix: `_ADDRESS` `_TOKEN` `_DIR` `_PATH` `_ID`. Same *subsystem* → same prefix: `SLAYZONE_AGENT_HOOK_URL` (where to post) + `SLAYZONE_AGENT_HOOK_CONTEXT` (who is posting).
4. One name, one meaning. "Where the hub listens" and "the hub to connect to" are two concepts, so two vars: the hub reads `SLAYZONE_HUB_LISTEN_ADDRESS` (and refuses to boot if it still sees the old `SLAYZONE_HUB_ADDRESS`), the computer/CLI dial `SLAYZONE_HUB_ADDRESS`. One concept used by several roles keeps ONE var. `sanitizeSpawnEnv` strips non-`global` vars at every terminal-spawn boundary.
5. Carry authority (`host[:port]`), never a full URL — the scheme derives from the host (`hubUrlFromAddr`: loopback → `ws`/`http`, any other host → `wss`/`https`), so a scheme/reader mismatch is unrepresentable. There is no mode flag; the hub never does TLS itself, a front end does.
6. `_URL` (full URL incl. path) allowed ONLY when the target is loopback-only AND the scheme is therefore invariant `http` — no host-derived scheme exists to get wrong, so rule 5 has nothing to protect. Today the sole case is `SLAYZONE_AGENT_HOOK_URL`: local = sidecar loopback, remote = the computer's OWN loopback (the computer relays to the hub over its authed ws), so the agent env is byte-identical local vs remote and carries no bearer. It stays `_URL` because its only reader is the deliberately logic-free shared `notify.sh` — an `_ADDRESS` form would push scheme+path assembly into that file, which is the exact rot the v3 benign-forwarder rewrite removed. `env-manifest.test.ts` asserts it is the only `_URL` key, so a new one fails loudly.
7. Renaming a var read by the shared `~/.slayzone/hooks/notify.sh` requires a FALLBACK read of the old name (`${NEW:-$OLD}`) plus a `SLAYZONE_NOTIFY_VERSION` bump. That file is ONE copy shared by every release channel, newest-wins — so an older channel's app keeps spawning agents with the old name against the newer script. No fallback = empty ctx = no task resolution = no spinner, no unread dot. Drop the fallback only once every channel ships the new name. Retired names stay OUT of `ENV_MANIFEST` (unmanifested = stripped, fail closed).
8. Per-hub switches are `SLAYZONE_HUB_REQUIRE_*` / `SLAYZONE_HUB_ENABLE_*`, values exactly `0` or `1` (anything else refuses boot), each also a boolean key in `<ROOT>/hub.config.json` (env wins). Defaults are the desktop app's hub. Secrets (`SLAYZONE_HUB_AUTH_SECRET`) and the Entra certificate/key paths (`SLAYZONE_HUB_SSO_CERT_PATH`, `_KEY_PATH`) are env only; there is no SSO client secret (B7 refuses `SLAYZONE_HUB_SSO_CLIENT_SECRET`). Boot rules live in `apps/hub/src/boot-rules.ts`.

## Theming

All colors must reference theme tokens. Never use raw Tailwind palette classes (`bg-neutral-*`, `text-zinc-*`, `border-gray-*`) or arbitrary hex (`bg-[#1a1a1a]`) — they bypass the theme and break under custom themes.

Token map:

* Surfaces: `bg-background`, `bg-surface-0/1/2/3`, `bg-card`, `bg-popover`, `bg-sidebar`

* Controls: `bg-accent`, `bg-muted`, `bg-primary`, `bg-secondary`, `bg-destructive`

* Active tab: `bg-tab-active`

* Text: `text-foreground`, `text-muted-foreground`, `text-*-foreground` (paired)

* Borders: `border-border`, `border-input`, `border-ring`

* Inputs: `bg-input` (alpha overlay, context-aware)

Form surfaces (`SelectTrigger`, `Input`, `Button variant="outline"`) use `dark:bg-input/30` alpha overlay — auto-tints parent. Don't override with solid colors.

`pnpm lint:theme` enforces — runs in `pnpm lint`. Tutorial scenes + project-color palette are excluded.

## Commit Messages

[Conventional Commits](https://www.conventionalcommits.org/):

| Prefix      | Use for                                 |
| ----------- | --------------------------------------- |
| `feat:`     | New features                            |
| `fix:`      | Bug fixes                               |
| `chore:`    | Deps, CI, build, config                 |
| `refactor:` | Code restructuring (no behavior change) |
| `docs:`     | Documentation                           |
| `test:`     | Tests                                   |
| `release:`  | Version bumps (auto-generated)          |

Scope optional: `feat(terminal): ...`

## E2E Testing Rules

* **TDD**: Always run tests FIRST to see them fail, then fix code. Never write tests alongside code and assume they pass.

* **Never add `--workers=N` to the full suite**: measured on 10 cores, `--workers=12` gives 13 failures + dozens skipped in the SAME wall clock as the 6-group default's 1. Every extra failure is a starved timeout that passes in isolation and rotates identity per run, so it reads as a dozen product bugs. The box is saturated at 6.

* **"Target page, context or browser has been closed" ≠ the app died**: it is usually Playwright dismantling a test that already blew its own timeout, so the real failure is the hang above it. A genuine window/process loss is reported by `_mainWindowGuard` with the culprit spec named, in `main-window-lost.json`.

* **useRef + useEffect for DOM measurement**: If a component has early returns (loading/null guards) before the measured element, `useEffect([], [])` runs when the ref is still null. Use a **callback ref** instead.

* **Hook lifecycle across tabs**: Hooks' `useEffect` only runs on mount. Tabs stay mounted with `display: none` — seeding settings and navigating doesn't re-trigger effects. Test by opening a NEW task (fresh hook mount).
