import {
  test as base,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
  type Locator
} from '@playwright/test'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { execSync } from 'child_process'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import { readEscapes, recordEscapes } from './escape-log'
import { pressShortcut } from './shortcuts'
import { E2E_OWNER_ENV } from './stale-processes'
import type { CreateTaskInput, UpdateTaskInput } from '@slayzone/task-contracts'
import { sanitizeSpawnEnv } from '@slayzone/platform/env-manifest'
import { TEST_ISOLATION_ENV } from '@slayzone/test-utils/caller-env'
import { onPrivateDisplay } from './virtual-display'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Codex's own home (`config.toml` with the trust entry it writes for every cwd
 * it starts a thread in, sessions, history, login) — per worker, like the hook
 * paths above: a real `codex` an e2e starts (login-shell PTYs of the terminal
 * codex specs) never writes the developer's ~/.codex. `SLAYZONE_E2E_REAL_CODEX_HOME=1`
 * (opt-in, real-CLI runs only; fake-codex README) keeps the real home — its
 * login is what such a run needs. Read here only.
 */
function codexHomeEnv(userDataDir: string): { CODEX_HOME?: string } {
  if (process.env.SLAYZONE_E2E_REAL_CODEX_HOME === '1') return {}
  const dir = path.join(userDataDir, '.codex')
  fs.mkdirSync(dir, { recursive: true })
  return { CODEX_HOME: dir }
}
const require = createRequire(import.meta.url)
const APP_DIR = path.resolve(__dirname, '..', '..')
const MAIN_JS = path.join(APP_DIR, 'out', 'main', 'index.js')
const RUNTIME_ROOT_DIR = path.join(APP_DIR, '.e2e-runtime')
const LAUNCH_ATTEMPTS = 3
const LAUNCH_BACKOFF_MS = [300, 1000]

// Runtime path set in worker fixture before tests execute.
export let TEST_PROJECT_PATH = path.join(RUNTIME_ROOT_DIR, 'default-test-project')

/**
 * A fresh `.e2e-runtime/<prefix>-<pid>-<ms>` path (not created). The name shape is
 * what lets the global setup prune it once this process is gone
 * (stale-runtime-dirs.ts).
 */
export function newRuntimeDir(prefix: string): string {
  return path.join(RUNTIME_ROOT_DIR, `${prefix}-${process.pid}-${Date.now()}`)
}

// Worker root set during fixture init — used by createIsolatedGitRepo.
let workerRootDir: string | undefined

/**
 * Create an isolated git repo for specs that run git commands during tests.
 * Prevents index.lock races between test git commands and the app's
 * background git IPC handlers operating on TEST_PROJECT_PATH.
 */
export function createIsolatedGitRepo(name: string): string {
  const base = workerRootDir ?? RUNTIME_ROOT_DIR
  const dir = path.join(base, `git-${name}`)
  fs.mkdirSync(dir, { recursive: true })
  ensureGitRepo(dir)
  return dir
}

// Shared state across all tests in the worker
let sharedApp: ElectronApplication | undefined
let sharedPage: Page | undefined
let sharedWorkerArtifactsDir: string | undefined

/**
 * The port THIS worker's app-under-test serves its REST/tRPC surface on, read
 * back from the main process once the sidecar has bound (see {@link cliEnv}).
 *
 * Captured at launch because every `slay` invocation in a spec MUST be pinned to
 * this app and no other. In production the CLI finds the app by probing a fixed
 * per-channel port (`SIDECAR_FIXED_PORT`); under Playwright the sidecar keeps an
 * OS-assigned port instead — `e2e-parallel.sh` runs six concurrent apps, which
 * cannot share one fixed port. So the CLI cannot DERIVE the right target here and
 * has to be told, or it would probe the fixed port and reach the developer's own
 * running SlayZone instead of the sandboxed one — mutating real data from a test
 * run. Pinning the address is the isolation boundary.
 */
let sharedSidecarPort = 0

/**
 * Set when the shared app's OS process exits. Lets the liveness guard below tell
 * a real crash apart from a self-inflicted window close — on macOS
 * `window-all-closed` deliberately does NOT quit, so an app that closed its own
 * last window looks identical to a dead one from Playwright's side (both report
 * "Target page, context or browser has been closed") while the process lives on.
 */
let sharedProcExit: { code: number | null; signal: string | null; at: string } | null = null

/** The first test that lost the main window. Later tests in the worker can only
 *  be its victims, so they are not re-reported. */
let windowLoss: { test: string; at: string } | null = null

export function getWorkerArtifactsDir(): string | undefined {
  return sharedWorkerArtifactsDir
}
let sessionStdoutStream: fs.WriteStream | null = null
let sessionStderrStream: fs.WriteStream | null = null

/**
 * Worker-scoped fixtures. They MUST live in `base.extend`'s second type
 * parameter: Playwright types the first one as test-scoped, so declaring these
 * there makes `{ scope: 'worker' }` unassignable to `{ scope?: 'test' }`.
 */
type ElectronWorkerFixtures = {
  /**
   * Extra env for the worker's shared app launch (merged last, like
   * `launchIsolatedElectron`'s `extraEnv`). Empty by default. A fixture file that
   * overrides it (e.g. `chat.ts`, which points the computer at the fake `claude`)
   * gets its own worker — Playwright never shares a worker across fixture sets.
   */
  appExtraEnv: Record<string, string>
  electronApp: ElectronApplication
  mainWindow: Page
}

type ElectronFixtures = {
  /** Auto fixture — see the `_mainWindowGuard` definition for what it reports. */
  _mainWindowGuard: void
  /** Auto fixture — see the `_failureLogs` definition. */
  _failureLogs: void
}

interface LaunchAttemptRecord {
  attempt: number
  startedAt: string
  endedAt?: string
  durationMs?: number
  userDataDir: string
  workerArtifactsDir: string
  mainJsPath: string
  executablePath: string
  success: boolean
  error?: string
  observedWindowUrls?: string[]
  rootReadyMs?: number
}

function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true })
}

/**
 * Ensure `dirPath` has its OWN git repo, not inheriting from a parent repo.
 * TEST_PROJECT_PATH lives inside the slayzone repo, so `--is-inside-work-tree`
 * would misleadingly succeed against the parent. We check `--show-toplevel` instead.
 */
export function ensureGitRepo(dirPath: string): void {
  let isOwnRepo = false
  try {
    const toplevel = execSync('git rev-parse --show-toplevel', {
      cwd: dirPath,
      stdio: 'pipe'
    })
      .toString()
      .trim()
    isOwnRepo = toplevel === dirPath
  } catch {
    isOwnRepo = false
  }

  if (!isOwnRepo) {
    execSync('git init', { cwd: dirPath, stdio: 'pipe' })
  }

  // ALWAYS assert local config (new OR reused repo) so commits never invoke a
  // GPG/1Password signer. Under load 1Password's signing agent intermittently
  // fails with "1Password: failed to fill whole buffer" → "fatal: failed to write
  // commit object", which fails a setup commit and cascades an entire describe.serial
  // block (one beforeAll throw → many "did not run"). Setting the flags in the test
  // repo's own config covers EVERY call site — including helpers (32/33) that don't
  // pass `-c commit.gpgsign=false` per-command — and survives repo reuse across runs.
  execSync('git config commit.gpgsign false', { cwd: dirPath, stdio: 'pipe' })
  execSync('git config tag.gpgsign false', { cwd: dirPath, stdio: 'pipe' })
  execSync('git config user.name "Test"', { cwd: dirPath, stdio: 'pipe' })
  execSync('git config user.email "test@test.com"', { cwd: dirPath, stdio: 'pipe' })

  if (!isOwnRepo) {
    fs.writeFileSync(path.join(dirPath, 'README.md'), '# test\n')
    execSync('git add -A', { cwd: dirPath, stdio: 'pipe' })
    execSync('git -c commit.gpgsign=false commit -m "Initial commit"', {
      cwd: dirPath,
      stdio: 'pipe'
    })
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function writeJson(filePath: string, payload: unknown): void {
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8')
}

function startProcessLogCapture(
  app: ElectronApplication,
  stdoutPath: string,
  stderrPath: string
): () => void {
  const proc = app.process()
  if (!proc) return () => {}

  const stdoutStream = fs.createWriteStream(stdoutPath, { flags: 'a' })
  const stderrStream = fs.createWriteStream(stderrPath, { flags: 'a' })

  const onStdout = (chunk: Buffer | string) => {
    stdoutStream.write(chunk)
  }
  const onStderr = (chunk: Buffer | string) => {
    stderrStream.write(chunk)
  }

  proc.stdout?.on('data', onStdout)
  proc.stderr?.on('data', onStderr)

  return () => {
    proc.stdout?.off('data', onStdout)
    proc.stderr?.off('data', onStderr)
    stdoutStream.end()
    stderrStream.end()
  }
}

function attachSessionLogCapture(app: ElectronApplication, artifactsDir: string): void {
  const proc = app.process()
  if (!proc) return

  const stdoutPath = path.join(artifactsDir, 'session.stdout.log')
  const stderrPath = path.join(artifactsDir, 'session.stderr.log')

  sessionStdoutStream = fs.createWriteStream(stdoutPath, { flags: 'a' })
  sessionStderrStream = fs.createWriteStream(stderrPath, { flags: 'a' })

  proc.stdout?.on('data', (chunk: Buffer | string) => {
    sessionStdoutStream?.write(chunk)
  })
  proc.stderr?.on('data', (chunk: Buffer | string) => {
    sessionStderrStream?.write(chunk)
  })
}

function closeSessionLogCapture(): void {
  sessionStdoutStream?.end()
  sessionStderrStream?.end()
  sessionStdoutStream = null
  sessionStderrStream = null
}

/**
 * Reset the app to a clean state: kill all processes/PTYs, drop all tables,
 * re-migrate, reload the renderer. Call in `test.beforeAll` for test isolation.
 * Onboarding is pre-seeded as completed by the reset handler.
 *
 * IMPORTANT: Every .spec.ts file MUST call resetApp(mainWindow) inside
 * test.beforeAll to ensure parallel worker isolation.
 */
/**
 * Call this app's client host (`window.api.clientHost`): theme mode, labs flags,
 * shortcut overrides, zoom, updates — this device's own, never a hub's.
 */
export function clientHostInvoke(page: Page, method: string, args: unknown[] = []) {
  return page.evaluate(
    ({ m, a }) =>
      (
        window as unknown as {
          api: { clientHost: { invoke: (m: string, a: unknown[]) => Promise<unknown> } }
        }
      ).api.clientHost.invoke(m, a),
    { m: method, a: args }
  )
}

/**
 * Turn the Slay Mode labs flag on (or off): every spec that uses Slay Mode calls this
 * in `beforeAll`, before `resetApp` (the flag is this device's own, in the client
 * store — a reset keeps it, so a spec that turned it off must not leak into the next).
 */
export async function enableSlayModeLab(page: Page, on = true): Promise<void> {
  await clientHostInvoke(page, 'labs.set', ['slayMode', on])
}

/**
 * Fire a native-menu / accelerator event the way main's menu does, through the
 * client host (`client-host:test-emit`, Playwright only). A hub cannot send these.
 */
export function emitClientEvent(page: Page, event: string, payload?: unknown) {
  return page.evaluate(({ e, p }) => window.__testInvoke('client-host:test-emit', e, p), {
    e: event,
    p: payload
  })
}

/**
 * The page's hub client is there. After a reload, wait for this before a `seed()` or any
 * other `getTrpcVanillaClient()` call: the renderer's main module installs it, and may
 * not have run yet at `domcontentloaded`.
 */
export async function hubClientReady(page: Page): Promise<void> {
  await page.waitForFunction(() => typeof window.getTrpcVanillaClient === 'function', null, {
    timeout: 10_000
  })
}

/**
 * Every e2e app runs with the view switch animation off. Its default (crossfade, since
 * bbd4bcb9c) keeps the pane being left painted for up to 400ms after a tab switch, so
 * a strict `:visible` locator right after a switch matched BOTH tabs' headers and
 * failed at once (strict mode does not retry). Specs about the animation set it
 * themselves (267-view-switch-animation). A hub setting: `resetApp` wipes it, so it is
 * set again after every reset.
 */
async function quietViewSwitch(page: Page): Promise<void> {
  await hubClientReady(page)
  await page.evaluate(async () => {
    await window
      .getTrpcVanillaClient()
      .settings.set.mutate({ key: 'view_switch_animation', value: 'off' })
    window.dispatchEvent(new CustomEvent('sz:settings-changed'))
  })
}

export async function resetApp(page: Page): Promise<void> {
  // Quiesce the renderer's debounced `viewState` write first. Otherwise a tab change
  // the previous spec made <500ms before this call is written AFTER the wipe below,
  // and the reload restores that (now deleted) task as the active tab: "Task not
  // found", with the next spec's board hidden behind it. Absent before boot has loaded
  // the tab store (nothing persists yet) and in the web shell.
  await page.evaluate(() => window.__slayzone_stopViewStatePersistence?.())
  // `app:reset-for-test` does bulk DB writes; under full-suite load the better-sqlite3
  // worker can briefly hold a write lock and the invoke rejects with "database is
  // locked". The reset is idempotent (it clears state), so retry until it lands — this
  // beforeAll-shared helper otherwise sheds an entire describe to one transient lock.
  await expect(async () => {
    await page.evaluate(() =>
      (
        window as unknown as { __testInvoke: (ch: string, ...rest: unknown[]) => Promise<unknown> }
      ).__testInvoke('app:reset-for-test')
    )
  }).toPass({ timeout: 15_000 })
  // Device-only preferences live in this window's storage, not the hub the reset
  // wiped (plans/settings-by-scope.md, phase 4): clear them too, before the reload.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('slayzone:device-setting:')) localStorage.removeItem(key)
    }
    localStorage.removeItem('slayzone:browser-site-zoom')
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#root', { timeout: 10_000 })
  await quietViewSwitch(page)

  // The side-car restart inside `app:reset-for-test` builds a fresh computer
  // gateway; the handler itself now returns only once the local computer is usable
  // again (hub-side event wait, `/api/dev/await-usable-computer`). This used to be
  // a fixed `wait(600)` here — ~350ms of idle per call on a quiet box, and still
  // too short under load. Polling `computers.list` from here is NOT the fix: across
  // workers that poll became the bottleneck (~7min wall clock).
}

/**
 * In regular app runs there is a splash window (data: URL) before the main window.
 * In Playwright mode the splash is disabled, so we resolve the first non-data window either way.
 */
async function resolveMainWindow(
  app: ElectronApplication,
  timeoutMs = 20_000
): Promise<{ page: Page; observedWindowUrls: string[]; rootReadyMs: number }> {
  const startedAt = Date.now()
  const observedWindowUrls = new Set<string>()
  const isMain = (url: string) => !url.startsWith('data:') && url !== 'about:blank'

  while (Date.now() - startedAt < timeoutMs) {
    const windows = app.windows()
    for (const windowPage of windows) {
      const url = windowPage.url()
      observedWindowUrls.add(url)

      if (!isMain(url)) continue

      try {
        await windowPage.waitForSelector('#root', {
          timeout: Math.max(200, timeoutMs - (Date.now() - startedAt))
        })
        return {
          page: windowPage,
          observedWindowUrls: Array.from(observedWindowUrls),
          rootReadyMs: Date.now() - startedAt
        }
      } catch {
        // Keep polling until timeout so slow bootstrap can still recover.
      }
    }

    await wait(200)
  }

  throw new Error(
    `Main window not ready within ${timeoutMs}ms. Observed URLs: ${JSON.stringify(Array.from(observedWindowUrls))}`
  )
}

async function launchElectronWithRetry(args: {
  userDataDir: string
  workerArtifactsDir: string
  executablePath: string
  /** Extra env merged LAST into the launch literal — lets an isolated spec pass
   *  otherwise-stripped SLAYZONE_* vars (e.g. SLAYZONE_E2E_NO_COMPUTER /
   *  SLAYZONE_HUB_ADDRESS / SLAYZONE_HUB_JOIN_TOKEN) through the strip below.
   *  Wins over the fixed keys, so a spec may also override an isolation default
   *  intentionally. */
  extraEnv?: Record<string, string>
}): Promise<{ app: ElectronApplication; page: Page; attempts: LaunchAttemptRecord[] }> {
  const attempts: LaunchAttemptRecord[] = []

  for (let attempt = 1; attempt <= LAUNCH_ATTEMPTS; attempt++) {
    const attemptStartedAt = Date.now()
    const attemptArtifactsDir = path.join(args.workerArtifactsDir, `launch-attempt-${attempt}`)
    ensureDir(attemptArtifactsDir)

    const record: LaunchAttemptRecord = {
      attempt,
      startedAt: new Date(attemptStartedAt).toISOString(),
      userDataDir: args.userDataDir,
      workerArtifactsDir: args.workerArtifactsDir,
      mainJsPath: MAIN_JS,
      executablePath: args.executablePath,
      success: false
    }

    let app: ElectronApplication | undefined
    let stopAttemptLogCapture: (() => void) | undefined

    try {
      // Sanitize the inherited env. When e2e runs from inside a *supervised*
      // SlayZone terminal (the dev app spawns the PTY), the parent leaks a pile
      // of runtime vars that silently override the per-worker isolation this
      // fixture sets up below — and corrupt the whole suite:
      //   • ELECTRON_RUN_AS_NODE=1 → the Electron binary boots as plain Node, so
      //     it rejects Playwright's --remote-debugging-port=0 ("bad option") and
      //     every spec fails at (0ms) with "Process failed to launch!".
      //   • ELECTRON_RENDERER_URL → points the renderer at the host dev-server.
      //   • SLAYZONE_ROOT → getTrpcDataRoot() resolves to
      //     the REAL dev data root instead of the worker dir, so specs read/write
      //     the real client.boot.json + data dir (e.g. 100-server-settings-toggle
      //     flips the real app to remote mode → 102-sidecar-crash-recovery + the
      //     rest boot sidecar-less and cascade-fail).
      //   • SLAYZONE_SUPERVISED / SLAYZONE_HUB_ADDRESS /
      //     SLAYZONE_DESKTOP_BRIDGE_ADDRESS / SLAYZONE_TASK_ID … → supervised
      //     host/task wiring the app must not see.
      // Strip every ELECTRON_*/SLAYZONE_* from the inherited copy; the explicit
      // `env:` literal below re-adds exactly the ones e2e needs.
      const launchEnv: Record<string, string> = {}
      for (const [key, value] of Object.entries(process.env)) {
        if (value == null) continue
        // Bar the runner's own isolation (moved hub port block: caller-env.ts).
        if (/^(ELECTRON_|SLAYZONE_)/.test(key) && !TEST_ISOLATION_ENV.has(key)) continue
        launchEnv[key] = value
      }

      const bootLogPath = path.join(attemptArtifactsDir, 'boot.log')
      ensureDir(attemptArtifactsDir)

      app = await electron.launch({
        // Supplying executablePath skips Playwright's Electron loader, including
        // its usual Chromium switches. Parallel test windows occlude each other:
        // keep their timers, rendering and process priority at foreground behavior.
        // App-level hidden tabs and their Activity lifecycles remain under test.
        args: [
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          MAIN_JS
        ],
        executablePath: args.executablePath,
        env: {
          ...launchEnv,
          PLAYWRIGHT: '1',
          // This worker owns the app (and the hub + computer, which inherit it): a
          // concurrent run's global setup reaps it only once this pid is gone.
          [E2E_OWNER_ENV]: String(process.pid),
          // Single on-disk anchor: the app's own state derives at
          // <ROOT>/dev/hub (getSupervisedRoot — see supervisedHubRoot) and the
          // agent-hook home stays at the un-scoped <ROOT> (getSlayzoneHomeDir).
          // SLAYZONE_USER_DATA_DIR mirrors it so specs can read the anchor back
          // (ROOT itself is stripped by the app's own env reads, this is not).
          SLAYZONE_ROOT: args.userDataDir,
          SLAYZONE_USER_DATA_DIR: args.userDataDir,
          // Always-on boot tracing in e2e — cheap (~30 console.log per launch)
          // and lets profiling specs read the timeline from boot.log. We use
          // a file sink (not stdout) because Playwright's stdio capture races
          // with main-process output emitted before its 'data' listener attaches.
          SLAYZONE_DEBUG_BOOT: launchEnv.SLAYZONE_DEBUG_BOOT ?? '1',
          SLAYZONE_BOOT_LOG_PATH: bootLogPath,
          // Sandbox agent hook install paths so e2e never touches the dev user's
          // real ~/.slayzone or ~/.claude/settings.json. `SLAYZONE_E2E_INSTALL_HOOKS=1`
          // opts the install path back in despite PLAYWRIGHT=1 skipping it by default.
          SLAYZONE_E2E_INSTALL_HOOKS: '1',
          // The machine-wide dir (hooks/, bin/) is anchored on $HOME and does
          // NOT follow SLAYZONE_ROOT — that is the whole point of it, so a
          // computer cannot drag notify.sh under its own root. Which means ROOT
          // alone no longer sandboxes it: without this the suite would install
          // into the developer's REAL ~/.slayzone/hooks. Same dir as ROOT here,
          // so `notifyScriptPath()` is unchanged.
          SLAYZONE_MACHINE_DIR: args.userDataDir,
          SLAYZONE_CLAUDE_SETTINGS_PATH: path.join(args.userDataDir, '.claude', 'settings.json'),
          SLAYZONE_GEMINI_SETTINGS_PATH: path.join(args.userDataDir, '.gemini', 'settings.json'),
          SLAYZONE_CODEX_HOOKS_PATH: path.join(args.userDataDir, '.codex', 'hooks.json'),
          ...codexHomeEnv(args.userDataDir),
          SLAYZONE_ANTIGRAVITY_HOOKS_PATH: path.join(
            args.userDataDir,
            '.gemini',
            'config',
            'hooks.json'
          ),
          SLAYZONE_OPENCODE_PLUGIN_PATH: path.join(
            args.userDataDir,
            '.config',
            'opencode',
            'plugin',
            'slayzone-notify.js'
          ),
          XDG_CONFIG_HOME: path.join(args.userDataDir, '.config'),
          // Convex OFF unless a spec names a deployment (65-leaderboard-auth): the
          // build's VITE_CONVEX_URL depends on which checkout built out/ (an untracked
          // .env), and would point every worker at a real deployment.
          SLAYZONE_E2E_CONVEX_ADDRESS: '',
          // Explicit passthrough for otherwise-stripped SLAYZONE_* vars an
          // isolated spec needs (computer-loopback: SLAYZONE_ROOT,
          // SLAYZONE_HUB_ADDRESS, SLAYZONE_HUB_JOIN_TOKEN; computer-less specs:
          // SLAYZONE_E2E_NO_COMPUTER). Merged LAST so a spec can also override an
          // isolation default on purpose. Undefined for every default launch
          // (shared worker app + 103) → byte-identical there.
          ...(args.extraEnv ?? {})
        }
      })

      stopAttemptLogCapture = startProcessLogCapture(
        app,
        path.join(attemptArtifactsDir, 'stdout.log'),
        path.join(attemptArtifactsDir, 'stderr.log')
      )

      const resolved = await resolveMainWindow(app, 20_000)
      record.success = true
      record.observedWindowUrls = resolved.observedWindowUrls
      record.rootReadyMs = resolved.rootReadyMs
      record.endedAt = new Date().toISOString()
      record.durationMs = Date.now() - attemptStartedAt

      writeJson(path.join(attemptArtifactsDir, 'launch-meta.json'), record)
      attempts.push(record)
      stopAttemptLogCapture?.()

      return { app, page: resolved.page, attempts }
    } catch (error) {
      record.success = false
      record.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      record.endedAt = new Date().toISOString()
      record.durationMs = Date.now() - attemptStartedAt
      writeJson(path.join(attemptArtifactsDir, 'launch-meta.json'), record)
      attempts.push(record)

      stopAttemptLogCapture?.()

      if (app) {
        await app.close().catch(() => {})
      }

      if (attempt < LAUNCH_ATTEMPTS) {
        await wait(LAUNCH_BACKOFF_MS[attempt - 1] ?? 1000)
      }
    }
  }

  throw new Error(
    `Electron failed to launch after ${LAUNCH_ATTEMPTS} attempts. See artifacts in ${args.workerArtifactsDir}`
  )
}

/**
 * Launch a SECOND, fully isolated Electron instance with its own fresh
 * userdata dir — for specs that must control boot-time state (e.g. seeding
 * client.boot.json before launch) and can't use the shared worker app.
 * Caller owns the lifecycle: always `await close()` in a finally block.
 */
export async function launchIsolatedElectron(opts: {
  /** Unique name for the runtime dir, e.g. the spec slug. */
  name: string
  /** Runs after the userdata dir exists, before Electron launches. */
  seedUserData?: (userDataDir: string) => void
  /** Extra env for the launch (merged last, past the env strip for
   *  `SLAYZONE_`/`ELECTRON_` prefixes). Receives the resolved `userDataDir` so a
   *  spec can pin store/hub paths into it (e.g. the computer-loopback spec sets
   *  SLAYZONE_ROOT + opt-in flags). */
  extraEnv?: (userDataDir: string) => Record<string, string>
  /** Relaunch on a previous launch's userdata (an app restart): same hub, same
   *  computer state. `seedUserData` is skipped. */
  userDataDir?: string
}): Promise<{
  app: ElectronApplication
  page: Page
  userDataDir: string
  close: () => Promise<void>
}> {
  const root = opts.userDataDir
    ? path.dirname(opts.userDataDir)
    : path.join(RUNTIME_ROOT_DIR, `isolated-${opts.name}-${process.pid}-${Date.now()}`)
  const userDataDir = opts.userDataDir ?? path.join(root, 'userdata')
  const artifactsDir = path.join(root, opts.userDataDir ? `artifacts-${Date.now()}` : 'artifacts')
  ensureDir(userDataDir)
  ensureDir(artifactsDir)
  if (!opts.userDataDir) opts.seedUserData?.(userDataDir)

  const executablePath = require('electron') as unknown as string
  const launched = await launchElectronWithRetry({
    userDataDir,
    workerArtifactsDir: artifactsDir,
    executablePath,
    ...(opts.extraEnv ? { extraEnv: opts.extraEnv(userDataDir) } : {})
  })
  return {
    app: launched.app,
    page: launched.page,
    userDataDir,
    close: async () => {
      await launched.app.close().catch(() => {})
    }
  }
}

/**
 * Block until the app's auto-enrolled local computer reports `connected`.
 *
 * e2e boots computer-ON (see index.ts's local-computer supervisor gate), but the
 * auto-enroll chain is deliberately OFF the boot critical path: main waits for
 * the sidecar to be ready, mints a join token over loopback REST (retrying up to
 * ~40s while the /computers listener binds), spawns the computer, and only then does
 * it dial + enroll. `#root` is present long before any of that finishes.
 *
 * Every agent spawn routes through a computer, so a spec that starts a terminal or
 * chat before enrollment completes would race it. Gating once per worker — after
 * launch, before any test body — removes that race for the whole suite.
 *
 * Gates on `usable`, NOT `connected`. `connected` is derived from a persisted
 * `computers` row joined against live gateway state, so it can be true for a computer
 * that is not actually reachable — this gate once passed in 14ms in a run where the
 * computer never connected at all, which is worse than having no gate. `usable`
 * means authenticated + heard from inside the heartbeat window.
 *
 * Returns false (rather than throwing) when no computer appears: a suite-wide throw
 * here would convert an infrastructure hiccup into ~70 confusing failures, and
 * specs that legitimately boot computer-less (SLAYZONE_E2E_NO_COMPUTER=1) call this
 * too. The individual spec still fails loudly on its own assertion.
 *
 * Also called by specs on their own isolated launches, which project creation
 * needs to wait for as well.
 */
export async function waitForUsableComputer(page: Page, timeoutMs = 120_000): Promise<boolean> {
  return (await pollUsableComputer(page, timeoutMs)) !== null
}

/** What `computers.list` returned when a gate passed (diagnostic). */
type GateSnapshot = { atMs: number; rows: unknown[] }

/** The worker app's gate pass — recorded by the worker fixture only, never by a spec's isolated app. */
let lastGateSnapshot: GateSnapshot | null = null

async function pollUsableComputer(page: Page, timeoutMs: number): Promise<GateSnapshot | null> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const rows = await page.evaluate(
        async () =>
          (await window.getTrpcVanillaClient().computers.list.query()) as Array<{
            id?: string
            name?: string
            connected?: boolean
            usable?: boolean
          }>
      )
      if (rows.some((r) => r.usable === true)) {
        // Diagnostic: this gate has passed implausibly fast (~17ms, before the
        // computer's first dial at ~2.4s) while reporting a usable computer. Record
        // exactly what the router returned at pass time so the cause is a
        // measurement rather than a guess.
        return { atMs: Date.now() - startedAt, rows }
      }
    } catch {
      // Renderer mid-reload / tRPC not ready yet — keep polling.
    }
    // Runs once per app launch, so a 1s interval is fine — a tighter one only
    // adds load. The per-spec post-reset wait is a fixed cheap sleep in
    // `resetApp`, deliberately not a poll.
    await wait(1_000)
  }
  return null
}

/**
 * The per-worker `SLAYZONE_ROOT` the app under test was launched with. The app's
 * own state lives one level in, under its channel-scoped HUB root — see
 * {@link supervisedHubRoot}.
 *
 * Read back through the `SLAYZONE_USER_DATA_DIR` passthrough rather than
 * `SLAYZONE_ROOT` itself, which the app's own env reads consume.
 */
export async function cliRoot(app: ElectronApplication): Promise<string> {
  return app.evaluate(() => process.env.SLAYZONE_USER_DATA_DIR!)
}

/**
 * `<root>/dev/hub` — the app-under-test's channel-scoped HUB root, where all of
 * its own state (DB, artifacts, blobs, backups, boot-config) actually lives.
 *
 * The app splits its supervised state by release channel AND role
 * (`getSupervisedRoot`): the main process + sidecar are the `hub` role, the
 * co-located local computer gets its own sibling `computer` root. The bucket is
 * always `dev` here — e2e always launches unpackaged, so the app derives
 * `SLAYZONE_RELEASE_CHANNEL=dev`, which is why no third e2e bucket is needed.
 *
 * NOT where hooks live: `notifyScriptPath` stays at the un-scoped `<root>` on
 * purpose (one `notify.sh` per machine, shared across channels).
 */
export function supervisedHubRoot(root: string): string {
  return path.join(root, 'dev', 'hub')
}

/**
 * `<root>/dev/client` — the app-under-test's CLIENT root (`getClientRoot`).
 *
 * Distinct from the hub root above: client state (boot-config, hub tokens,
 * client-settings) belongs to the desktop app, not to the hub role it supervises.
 * It used to live in the hub root, which meant the file deciding *whether a local
 * hub runs* sat inside that hub's own directory.
 */
export function clientRoot(root: string): string {
  return path.join(root, 'dev', 'client')
}

/** `<root>/dev/hub/slayzone.dev.data.sqlite` — for specs that open the DB directly. */
export function cliDbPath(root: string): string {
  return path.join(supervisedHubRoot(root), 'slayzone.dev.data.sqlite')
}

/**
 * `<root>/dev/client/client.boot.json` — the pre-boot server-mode config file.
 *
 * Derived HERE, once, for the same reason `cliDbPath` is: the layout is the
 * app's (`getSupervisedRoot('hub')`), and e2e can only mirror it. It was
 * previously hand-joined at seven call sites across four spec files, so the
 * `<ROOT>/storage` migration silently broke the one spec whose copy still
 * pointed at `<ROOT>/` — the seed was written to a path nothing reads, the app
 * fell back to `local`, and the spec failed on a premise that was no longer
 * true rather than on the behavior it tested. One helper makes the next layout
 * change a single edit, and a wrong path a compile-time-visible one.
 *
 * Takes the resolved ROOT (a `userDataDir` from `launchIsolatedElectron`, or
 * `SLAYZONE_USER_DATA_DIR` read back from the shared worker app).
 */
export function bootConfigPath(root: string): string {
  return path.join(clientRoot(root), 'client.boot.json')
}

/**
 * `<root>/hooks/notify.sh` — the installed agent-lifecycle hook script.
 *
 * Same rationale as `bootConfigPath`: the installer owns this layout and five
 * hook specs were each re-deriving it (two of them by string interpolation
 * rather than `path.join`, which would not survive Windows).
 */
export function notifyScriptPath(root: string): string {
  return path.join(root, 'hooks', 'notify.sh')
}

/**
 * Env for invoking the installed `notify.sh` DIRECTLY from a spec.
 *
 * Two things make this non-obvious enough to belong in the fixture:
 *
 *  1. `notify.sh` v4 is a BENIGN FORWARDER — it reads no named identity var.
 *     Not `SLAYZONE_TASK_ID`. Identity travels only in the opaque
 *     `SLAYZONE_AGENT_HOOK_CONTEXT` blob that `buildMcpEnv`'s
 *     `setHookIdentity()` packs at spawn and `resolveHookIdentity` unpacks on
 *     the server. A spec that sets `SLAYZONE_TASK_ID` attributes nothing.
 *
 *  2. The `SLAYZONE_` scrub is load-bearing, not hygiene. Run from inside a
 *     supervised SlayZone terminal, the Playwright process itself carries a
 *     LIVE `SLAYZONE_AGENT_HOOK_CONTEXT` for the host agent's own task. Spread
 *     `...process.env` and that blob wins, so the hook resolves to a real task
 *     and the assertion fails with the right agentId and type under the wrong
 *     taskId. Mirrors the launch-env strip in `launchElectronWithRetry`.
 *
 * Omit `taskId` to post a hook with no task attribution at all (the blob is
 * still explicit, so the host's cannot leak in through the gap).
 */
export function notifyScriptEnv(opts: {
  port: number
  agentId: string
  taskId?: string
  /** Extra ctx-blob fields (e.g. `projectId`). */
  ctx?: Record<string, unknown>
}): Record<string, string> {
  const scrubbed: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value == null || (key.startsWith('SLAYZONE_') && !TEST_ISOLATION_ENV.has(key))) continue
    scrubbed[key] = value
  }
  const ctx: Record<string, unknown> = {
    v: 1,
    agentId: opts.agentId,
    releaseChannel: 'dev',
    ...opts.ctx
  }
  if (opts.taskId) ctx.taskId = opts.taskId
  return {
    ...scrubbed,
    SLAYZONE_AGENT_HOOK_URL: `http://127.0.0.1:${opts.port}/api/agent-hook`,
    SLAYZONE_AGENT_ID: opts.agentId,
    SLAYZONE_AGENT_HOOK_CONTEXT: JSON.stringify(ctx)
  }
}

/**
 * Poll the main process for the port its sidecar bound. Same `__serverPort`
 * global the app publishes for its own agent-hook URL, so no new seam.
 *
 * Best-effort: a spec suite that never shells out to `slay` does not care, and
 * failing the whole worker launch over it would turn a CLI-only problem into a
 * suite-wide one. `cliEnv` raises a precise error if a spec actually needs it.
 */
async function readSidecarPort(app: ElectronApplication): Promise<number> {
  return app.evaluate(async () => {
    for (let i = 0; i < 40; i++) {
      const p = (globalThis as Record<string, unknown>).__serverPort
      if (p) return p as number
      await new Promise((r) => setTimeout(r, 250))
    }
    return 0
  })
}

/**
 * Base env for spawning the built `slay` CLI against the app under test.
 *
 * `SLAYZONE_HUB_ADDRESS` is what actually points the CLI at this app, and it is
 * mandatory rather than a convenience. The CLI no longer reads a port out of the
 * SQLite file; in production it probes the fixed per-channel port, and under
 * Playwright the sidecar does NOT take that port (six concurrent apps cannot
 * share one). Omit the address and a spec's `slay` call would probe 51101 and
 * reach the DEVELOPER'S OWN running SlayZone — writing test data into real
 * tasks. So this is the isolation boundary, not tidiness.
 *
 * `SLAYZONE_ROOT` is still handed over (narrowed to the app's channel-scoped hub
 * root, mirroring what `buildMcpEnv` gives a real task terminal) for the specs
 * that read the DB or artifact files directly. The CLI itself no longer needs it.
 *
 * `SLAYZONE_DEV=1` is required, not decorative — the Playwright computer's own env
 * may not carry it. Callers overlay task/project identity on top.
 */
let cliHomeDir = ''
/** This worker's throwaway home for every `slay` a spec spawns (removed on exit). */
function cliHome(): string {
  if (!cliHomeDir) {
    cliHomeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slz-e2e-cli-home-'))
    process.once('exit', () => fs.rmSync(cliHomeDir, { recursive: true, force: true }))
  }
  return cliHomeDir
}

export function cliEnv(root: string, sidecarPort = sharedSidecarPort): Record<string, string> {
  if (!sidecarPort) {
    throw new Error(
      'cliEnv(): the app under test never published a sidecar port, so `slay` cannot be ' +
        'pinned to it. Refusing to spawn the CLI unpinned — it would probe the fixed port ' +
        "and hit this machine's real SlayZone instead of the sandboxed one."
    )
  }
  return {
    // Parent task relays outrank HUB_ADDRESS in the CLI. Never let the test
    // subprocess escape to the developer's task/hub or inherit its credentials.
    ...sanitizeSpawnEnv(process.env),
    // Nor read the hub target / break-glass session stored under the real home (the
    // e2e runner keeps it for the app: caller-env.ts `keepHome`). A hub command
    // reads a live break-glass session BEFORE the address below.
    HOME: cliHome(),
    USERPROFILE: cliHome(),
    // The runner's moved hub port block (caller-env.ts), which sanitizeSpawnEnv strips.
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => TEST_ISOLATION_ENV.has(e[0]) && e[1] !== undefined
      )
    ),
    SLAYZONE_HUB_ADDRESS: `127.0.0.1:${sidecarPort}`,
    SLAYZONE_ROOT: supervisedHubRoot(root),
    SLAYZONE_DEV: '1'
  }
}

export const test = base.extend<ElectronFixtures, ElectronWorkerFixtures>({
  appExtraEnv: [{}, { scope: 'worker', option: true }],

  electronApp: [
    async ({ appExtraEnv }, use, workerInfo) => {
      if (!sharedApp) {
        const workerRoot = path.join(
          RUNTIME_ROOT_DIR,
          `worker-${workerInfo.workerIndex}-${process.pid}-${Date.now()}`
        )
        const userDataDir = path.join(workerRoot, 'userdata')
        const workerArtifactsDir = path.join(workerRoot, 'artifacts')

        workerRootDir = workerRoot
        TEST_PROJECT_PATH = path.join(workerRoot, 'test-project')
        ensureDir(userDataDir)
        ensureDir(TEST_PROJECT_PATH)
        ensureGitRepo(TEST_PROJECT_PATH)
        ensureDir(workerArtifactsDir)

        const executablePath = require('electron') as unknown as string

        const launched = await launchElectronWithRetry({
          userDataDir,
          workerArtifactsDir,
          executablePath,
          ...(Object.keys(appExtraEnv).length > 0 ? { extraEnv: appExtraEnv } : {})
        })

        sharedApp = launched.app
        sharedPage = launched.page
        sharedWorkerArtifactsDir = workerArtifactsDir
        sharedSidecarPort = await readSidecarPort(launched.app)

        // Record a process exit so `_mainWindowGuard` can distinguish "the app
        // crashed" from "the app closed its own window" — the two are
        // indistinguishable from the Page side but need opposite fixes.
        sharedApp.process()?.once('exit', (code, signal) => {
          sharedProcExit = { code, signal, at: new Date().toISOString() }
        })

        // Computer-ready gate: agents only run on computers, so no spec may start
        // before the auto-enrolled local computer is USABLE (not merely listed). Recorded in the
        // worker artifacts so a suite-wide agent failure is diagnosable from the
        // run output instead of looking like N unrelated spec failures.
        const computerReadyStartedAt = Date.now()
        const gate = await pollUsableComputer(launched.page, 120_000)
        if (gate) lastGateSnapshot = gate
        const computerReady = gate !== null
        if (!computerReady) {
          console.warn(
            `[e2e] no connected computer after ${Date.now() - computerReadyStartedAt}ms — ` +
              `agent-spawning specs in worker ${workerInfo.workerIndex} will fail`
          )
        }

        writeJson(path.join(workerArtifactsDir, 'launch-attempts-summary.json'), {
          workerIndex: workerInfo.workerIndex,
          createdAt: new Date().toISOString(),
          userDataDir,
          testProjectPath: TEST_PROJECT_PATH,
          attempts: launched.attempts,
          computerReady,
          computerReadyMs: Date.now() - computerReadyStartedAt,
          computerGateSnapshot: lastGateSnapshot
        })

        attachSessionLogCapture(sharedApp, workerArtifactsDir)
      }

      await use(sharedApp)

      if (sharedApp) {
        // Bounded on purpose. `close()` has been measured wedging under
        // full-suite load, and the fixture timeout below is sized for the SETUP
        // budget (launch retries + the computer gate) — letting a stuck close
        // consume that same ceiling would add minutes of dead wall clock per
        // worker. Report a stuck close and reap only this fixture's process;
        // leaving it alive leaks renderers into later workers.
        const closed = await Promise.race([
          sharedApp
            .close()
            .then(() => true)
            .catch(() => true),
          wait(20_000).then(() => false)
        ])
        if (!closed) {
          console.warn(
            `[e2e] electronApp.close() did not settle within 20s in worker ` +
              `${workerInfo.workerIndex} — the app is wedged on shutdown, not merely slow.`
          )
          const ownedProcess = sharedApp.process()
          if (ownedProcess.exitCode === null && ownedProcess.signalCode === null) {
            const exited = new Promise<void>((resolve) =>
              ownedProcess.once('exit', () => resolve())
            )
            ownedProcess.kill('SIGKILL')
            await Promise.race([exited, wait(1_000)])
          }
        }
      }

      closeSessionLogCapture()

      if (sharedWorkerArtifactsDir) {
        writeJson(path.join(sharedWorkerArtifactsDir, 'worker-finish.json'), {
          finishedAt: new Date().toISOString(),
          note: 'Worker teardown completed'
        })
      }

      sharedApp = undefined
      sharedPage = undefined
      sharedWorkerArtifactsDir = undefined
    },
    // Playwright bounds fixture setup by the TEST timeout (30s) unless given its
    // own. Setup here can legitimately need far longer: up to 3 launch attempts
    // (20s window each, plus backoff) and then `waitForUsableComputer`'s 120s
    // gate — ~181s worst case. At 30s that 120s budget was unreachable, so a
    // slow sidecar surfaced as "Fixture electronApp timeout of 30000ms exceeded
    // during setup" instead of the gate's own "no connected computer" warning,
    // and the reasoning behind the 120s never actually applied. Teardown is
    // bounded separately above so this ceiling only ever covers setup.
    { scope: 'worker', timeout: 200_000 }
  ],

  mainWindow: [
    async ({ electronApp }, use) => {
      if (!sharedPage) {
        const resolved = await resolveMainWindow(electronApp, 20_000)
        sharedPage = resolved.page
        await quietViewSwitch(sharedPage)
      }

      // Resize the actual BrowserWindow so the app fills the viewport. On the run's
      // own Xvfb, also map it (without focus): a resized unmapped X11 window drops
      // to ~1 frame a second (virtual-display.ts). Elsewhere it stays hidden.
      await electronApp.evaluate(({ BrowserWindow }, map) => {
        const win = BrowserWindow.getAllWindows().find(
          (w) =>
            !w.isDestroyed() &&
            w.webContents.getURL() !== 'about:blank' &&
            !w.webContents.getURL().startsWith('data:')
        )
        if (win) {
          win.setSize(1920, 1200)
          win.center()
          if (map && !win.isVisible()) win.showInactive()
        }
      }, onPrivateDisplay(process.env))

      await use(sharedPage)
    },
    { scope: 'worker' }
  ],

  /**
   * A failed test keeps the end of the app's hub, computer and process logs beside its
   * error context (the runtime dir that holds them is pruned by the next run's setup).
   */
  _failureLogs: [
    async ({}, use, testInfo) => {
      if (sharedPage && !sharedPage.isClosed()) await recordEscapes(sharedPage)
      await use()
      if (testInfo.status === testInfo.expectedStatus || !sharedWorkerArtifactsDir) return
      if (sharedPage && !sharedPage.isClosed()) {
        const escapes = await readEscapes(sharedPage)
        if (escapes.length > 0)
          fs.writeFileSync(testInfo.outputPath('escapes.txt'), escapes.join('\n'))
      }
      const dir = path.dirname(sharedWorkerArtifactsDir)
      const logs = [
        'userdata/dev/hub/logs/sidecar.log',
        'userdata/dev/computer/logs/computer.log',
        'artifacts/session.stdout.log',
        'artifacts/session.stderr.log'
      ]
      for (const log of logs) {
        const file = path.join(dir, log)
        if (!fs.existsSync(file)) continue
        const tail = fs.readFileSync(file, 'utf8').slice(-200_000)
        fs.writeFileSync(testInfo.outputPath(`${path.basename(log, '.log')}.txt`), tail)
      }
    },
    { auto: true }
  ],

  /**
   * Attribute the loss of the shared main window to the test that caused it.
   *
   * `mainWindow` is worker-scoped, so every spec in a worker shares ONE Page.
   * If any test loses that page — the app closed its own window, or the process
   * died — every later spec in the worker fails with Playwright's generic
   * "Target page, context or browser has been closed", pointing at innocent
   * victims. Whole files' worth of failures then rotate identity run to run
   * purely with how Playwright happened to distribute files across workers.
   *
   * The routes into that state are real and reachable: the renderer's Cmd+W /
   * Cmd+Shift+W handlers (useAppIpcListeners.ts) fall through to
   * `app.window.close()` when the active tab isn't the type they target, so a
   * close event (`emitClientEvent`) fired while the HOME tab is active closes the main window —
   * measured, windows 1 → 0 with the process still running.
   *
   * The guard cannot REPAIR the run: worker-scoped fixtures hand each test the
   * Page resolved at worker start, so a replacement window can't be swapped in
   * for tests that already have the old handle. What it can do is stop the
   * cascade from being anonymous — the culprit test goes red with the reason,
   * and the evidence lands in the worker artifacts.
   *
   * Costs nothing on the happy path: `page.isClosed()` is a local flag read, so
   * a live window returns before any IPC.
   */
  _mainWindowGuard: [
    async ({}, use, testInfo) => {
      await use()

      if (!sharedPage || !sharedPage.isClosed()) return
      // Already attributed to its culprit — later tests are victims, not causes.
      if (windowLoss) return

      windowLoss = { test: testInfo.titlePath.join(' › '), at: new Date().toISOString() }

      const liveWindowCount = async (): Promise<number> => {
        try {
          return await sharedApp!.evaluate(
            ({ BrowserWindow }) =>
              BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length
          )
        } catch {
          return -1 // process gone
        }
      }

      const lostAtWindows = await liveWindowCount()
      const processAlive = sharedProcExit == null

      if (sharedWorkerArtifactsDir) {
        writeJson(path.join(sharedWorkerArtifactsDir, 'main-window-lost.json'), {
          ...windowLoss,
          processAlive,
          lostAtWindows,
          procExit: sharedProcExit
        })
      }

      // Thrown from fixture teardown on purpose. Besides naming the culprit, it
      // makes Playwright retire this worker and start the next spec in a FRESH
      // Electron — so the loss costs one red test instead of every spec the
      // worker had left. A plain in-body failure gets no such restart, which is
      // why an unattributed loss used to cascade through whole files.
      throw new Error(
        `Main window LOST during this test. ` +
          (processAlive
            ? `The app CLOSED its own main window; it did not crash (process still running, ` +
              `${lostAtWindows} live window(s)). Usual cause: a close menu event (Cmd+W / ` +
              `Cmd+Shift+W, incl. emitClientEvent) reaching the renderer while the active tab is ` +
              `not the type the handler targets — those handlers fall through to ` +
              `app.window.close().`
            : `The Electron process EXITED (code=${sharedProcExit?.code}, ` +
              `signal=${sharedProcExit?.signal}).`) +
          ` Any later spec that still shares this app fails with "Target page, context or ` +
          `browser has been closed" — those are victims of this test, not independent failures.`
      )
    },
    { auto: true }
  ]
})

/**
 * Record that `conversationId` took its first turn — the resumability proof the
 * real agent-hook path writes when the user first prompts — on the session ledger
 * of the task's computer (robustness plan §9).
 *
 * A claude-code session recorded fresh is UNPROVEN: Claude writes its transcript
 * only at the first turn, so the app (correctly) never resumes it. A spec asserting
 * resume of a seeded claude id must call this to build the state a real prompted
 * session leaves behind.
 */
export async function proveConversationTurn(
  page: Page,
  taskId: string,
  conversationId: string
): Promise<void> {
  await page.evaluate(
    ({ taskId, conversationId }) =>
      window.getTrpcVanillaClient().agentSessions.testLedger.mutate({
        taskId,
        op: 'markSessionFirstTurn',
        args: { conversationId }
      }),
    { taskId, conversationId }
  )
}

/**
 * A task's worktree path and custom folder as its computer holds them (robustness plan
 * §9, Phase 7d: task rows carry no path). Null fields: unset. Throws while the
 * computer is away, so a poll keeps polling.
 */
export async function taskPaths(
  page: Page,
  taskId: string
): Promise<{ worktreePath: string | null; baseDir: string | null }> {
  const answer = (await page.evaluate(
    (id) => window.getTrpcVanillaClient().task.paths.query({ taskIds: [id] }),
    taskId
  )) as Record<string, { state: string; worktreePath?: string | null; baseDir?: string | null }>
  const state = answer[taskId]
  if (state?.state !== 'ok') throw new Error(`paths of ${taskId}: computer away`)
  return { worktreePath: state.worktreePath ?? null, baseDir: state.baseDir ?? null }
}

/** `task.get` plus its paths from the computer (`worktree_path` / `base_dir`, as rows had). */
export async function taskWithPaths(page: Page, taskId: string) {
  const task = await page.evaluate(
    (id) => window.getTrpcVanillaClient().task.get.query({ id }),
    taskId
  )
  if (!task) return null
  const paths = await taskPaths(page, taskId)
  return { ...task, worktree_path: paths.worktreePath, base_dir: paths.baseDir }
}

/** One conversation ledger row as the task's computer holds it (`listConversations`). */
export interface LedgerConversation {
  id: string
  conversationId: string | null
  origin: string
  tabId: string
  createdAt: number
}

/**
 * The task's conversation ledger of `mode` (optionally one tab), oldest first, read
 * from the computer that holds it (robustness plan §9 — the hub has no copy).
 */
export function ledgerConversations(
  page: Page,
  taskId: string,
  mode: string,
  tabId?: string
): Promise<LedgerConversation[]> {
  return page.evaluate(
    ({ taskId, mode, tabId }) =>
      window.getTrpcVanillaClient().agentSessions.testLedger.mutate({
        taskId,
        op: 'listConversations',
        args: { taskId, mode, ...(tabId ? { tabId } : {}) }
      }),
    { taskId, mode, tabId }
  ) as Promise<LedgerConversation[]>
}

/** The newest ledger row of a task's mode (optionally only `origin`), or null. */
export async function lastLedgerConversation(
  page: Page,
  taskId: string,
  mode: string,
  origin?: string
): Promise<{ origin: string; conv: string | null } | null> {
  const rows = (await ledgerConversations(page, taskId, mode)).filter(
    (r) => !origin || r.origin === origin
  )
  const last = rows[rows.length - 1]
  return last ? { origin: last.origin, conv: last.conversationId } : null
}

/** Session rows (warm pool included) on the computer of `taskId`, by status and/or id. */
export function ledgerAgentSessions(
  page: Page,
  taskId: string,
  filter: { status?: 'pooled' | 'bound' | 'dead'; id?: string }
): Promise<
  Array<{ id: string; taskId: string | null; status: string; conversationId: string | null }>
> {
  return page.evaluate(
    ({ taskId, filter }) =>
      window.getTrpcVanillaClient().agentSessions.testLedger.mutate({
        taskId,
        op: 'listAgentSessions',
        args: filter
      }),
    { taskId, filter }
  ) as Promise<
    Array<{ id: string; taskId: string | null; status: string; conversationId: string | null }>
  >
}

/**
 * Record an older, already-prompted session of `mode` in the task's ledger on its
 * computer — the state a past agent run leaves behind (resumable, with a first turn).
 */
export async function seedLedgerSession(
  page: Page,
  taskId: string,
  s: { mode: string; conversationId: string; createdAt: number; tabId?: string }
): Promise<void> {
  await page.evaluate(
    async ({ taskId, s }) => {
      const client = window.getTrpcVanillaClient()
      await client.agentSessions.testLedger.mutate({
        taskId,
        op: 'recordConversation',
        args: {
          taskId,
          mode: s.mode,
          ...(s.tabId ? { tabId: s.tabId } : {}),
          conversationId: s.conversationId,
          origin: 'slay-spawned-fresh',
          createdAt: s.createdAt
        }
      })
      await client.agentSessions.testLedger.mutate({
        taskId,
        op: 'markSessionFirstTurn',
        args: { conversationId: s.conversationId }
      })
    },
    { taskId, s }
  )
}

/** Seed helpers — use the vanilla tRPC client to create test data without UI interaction. */
export function seed(page: Page) {
  return {
    createProject: (data: { name: string; color: string; path?: string }) =>
      page.evaluate((d) => window.getTrpcVanillaClient().projects.create.mutate(d), data),

    // Typed off the mutations' own input types rather than a hand-picked subset:
    // the subset silently dropped fields specs DO pass (agentId, repoName,
    // isTemporary, title-on-update), and nothing flagged it while e2e was
    // outside every tsconfig.
    // A seeded task, read: no unread dot. Whether it needs you is the Needs you rules'
    // (`needs-you-rules.ts`, `agentGroup`, @slayzone/task-contracts): by default a task in
    // a started column (In progress, Review) whose agent isn't working, or whose agent
    // asks. Without a `status` it lands in the project's default column (Backlog, of the
    // default columns): out of Needs you. To seed one in Needs you, give it
    // `status: 'in_progress'`. Like any new task it stays untouched (Slay Mode's "New")
    // until its agent runs a real turn.
    createTask: (data: CreateTaskInput) =>
      page.evaluate(async (d) => {
        const c = window.getTrpcVanillaClient()
        const task = await c.task.create.mutate(d)
        if (!task) return task
        return (await c.task.update.mutate({ id: task.id, needsAttention: false })) ?? task
      }, data),

    /**
     * A task just as created, nobody touched yet (`untouched`: no real turn of its agent;
     * Slay Mode names it New). In Needs you only as the rules say (its column).
     */
    createNewTask: (data: CreateTaskInput) =>
      page.evaluate((d) => window.getTrpcVanillaClient().task.create.mutate(d), data),

    updateTask: (data: UpdateTaskInput) =>
      page.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), data),

    deleteTask: (id: string) =>
      page.evaluate((i) => window.getTrpcVanillaClient().task.delete.mutate({ id: i }), id),

    archiveTask: (id: string) =>
      page.evaluate((i) => window.getTrpcVanillaClient().task.archive.mutate({ id: i }), id),

    archiveTasks: (ids: string[]) =>
      page.evaluate((i) => window.getTrpcVanillaClient().task.archiveMany.mutate({ ids: i }), ids),

    createTag: (data: { name: string; color?: string; textColor?: string; projectId?: string }) =>
      page.evaluate(async (d) => {
        const c = window.getTrpcVanillaClient()
        const projectId = d.projectId ?? (await c.projects.list.query())[0]?.id
        if (!projectId) {
          throw new Error('Cannot create tag without a project')
        }
        return c.tags.create.mutate({ ...d, projectId })
      }, data),

    updateTag: (data: { id: string; name?: string; color?: string; textColor?: string }) =>
      page.evaluate((d) => window.getTrpcVanillaClient().tags.update.mutate(d), data),

    deleteTag: (id: string) =>
      page.evaluate((i) => window.getTrpcVanillaClient().tags.delete.mutate({ id: i }), id),

    getTags: () => page.evaluate(() => window.getTrpcVanillaClient().tags.list.query()),

    setTagsForTask: (taskId: string, tagIds: string[]) =>
      page.evaluate(
        ({ t, tags }) =>
          window.getTrpcVanillaClient().tags.setForTask.mutate({ taskId: t, tagIds: tags }),
        { t: taskId, tags: tagIds }
      ),

    addBlocker: (taskId: string, blockerTaskId: string) =>
      page.evaluate(
        ({ t, b }) =>
          window.getTrpcVanillaClient().task.addBlocker.mutate({ taskId: t, blockerTaskId: b }),
        { t: taskId, b: blockerTaskId }
      ),

    getProjects: () => page.evaluate(() => window.getTrpcVanillaClient().projects.list.query()),

    getTasks: () => page.evaluate(() => window.getTrpcVanillaClient().task.getAll.query()),

    updateProject: (data: {
      id: string
      name?: string
      color?: string
      path?: string | null
      autoCreateWorktreeOnTaskCreate?: boolean | null
      columnsConfig?: Array<{
        id: string
        label: string
        color: string
        position: number
        category: 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled'
      }> | null
    }) => page.evaluate((d) => window.getTrpcVanillaClient().projects.update.mutate(d), data),

    deleteProject: (id: string) =>
      page.evaluate((i) => window.getTrpcVanillaClient().projects.delete.mutate({ id: i }), id),

    deleteAllProjects: async () => {
      await page.evaluate(async () => {
        const c = window.getTrpcVanillaClient()
        const projects = await c.projects.list.query()
        for (const p of projects) await c.projects.delete.mutate({ id: p.id })
      })
    },

    setSetting: (key: string, value: string) =>
      page.evaluate(
        ({ k, v }) => window.getTrpcVanillaClient().settings.set.mutate({ key: k, value: v }),
        { k: key, v: value }
      ),

    getSetting: (key: string) =>
      page.evaluate((k) => window.getTrpcVanillaClient().settings.get.query({ key: k }), key),

    // The theme mode is this device's own: the client host, never a hub.
    setTheme: (theme: 'light' | 'dark' | 'system') => clientHostInvoke(page, 'theme.set', [theme]),

    // --- Artifacts ---

    createArtifact: (data: {
      taskId: string
      title: string
      content?: string
      folderId?: string | null
    }) => page.evaluate((d) => window.getTrpcVanillaClient().artifacts.create.mutate(d), data),

    getArtifacts: (taskId: string) =>
      page.evaluate(
        (id) => window.getTrpcVanillaClient().artifacts.getByTask.query({ taskId: id }),
        taskId
      ),

    deleteArtifact: (id: string) =>
      page.evaluate((i) => window.getTrpcVanillaClient().artifacts.delete.mutate({ id: i }), id),

    createArtifactFolder: (data: { taskId: string; name: string; parentId?: string | null }) =>
      page.evaluate((d) => window.getTrpcVanillaClient().artifacts.foldersCreate.mutate(d), data),

    getArtifactFolders: (taskId: string) =>
      page.evaluate(
        (id) => window.getTrpcVanillaClient().artifacts.foldersGetByTask.query({ taskId: id }),
        taskId
      ),

    /** Re-fetch all data from DB into React state */
    refreshData: () =>
      page.evaluate(async () => {
        await (
          window as unknown as { __slayzone_refreshData?: () => Promise<unknown> }
        ).__slayzone_refreshData?.()
        await new Promise((resolve) => setTimeout(resolve, 50))
      })
  }
}

/** Scope selectors to the sidebar */
const sidebar = (page: Page) => page.locator('[data-slot="sidebar"]').first()

/** Click a project blob in the sidebar by its 2-letter abbreviation */
export async function clickProject(page: Page, abbrev: string) {
  const target = sidebar(page).getByRole('button', { name: abbrev, exact: true }).last()
  // 8, not 25. Each attempt costs up to ~2.1s (two 1s click budgets + a refresh +
  // 100ms), so 25 was a ~52s worst case — longer than the 30s test timeout, and
  // nested inside other retries it could exceed it several times over. A helper
  // must not be able to consume the budget of the test that calls it.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if ((await target.count()) > 0) {
      await target.scrollIntoViewIfNeeded().catch(() => {})
      const clicked = await target
        .click({ timeout: 1_000 })
        .then(() => true)
        .catch(async () => {
          return await target
            .click({ force: true, timeout: 1_000 })
            .then(() => true)
            .catch(() => false)
        })
      if (clicked) return
    }
    await page.evaluate(async () => {
      const refresh = (window as { __slayzone_refreshData?: () => Promise<void> | void })
        .__slayzone_refreshData
      await refresh?.()
    })
    await page.waitForTimeout(100)
  }
  // Fallback: open command palette and select by query when sidebar badges are unavailable.
  await pressShortcut(page, 'search')
  const input = page.getByPlaceholder('Search files, folders, commands, projects, and tasks...')
  await input.fill(abbrev)
  await page.keyboard.press('Enter')
  await input.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
}

/** Click the + button in the sidebar to add a project */
export async function clickAddProject(page: Page) {
  const button = sidebar(page)
    .locator(
      'button[aria-label="Add project"], button[title="Add project"], button[title^="Add project"]'
    )
    .first()
  await button.click()
}

/**
 * Open the global Settings dialog. One trigger at a time, each followed by a
 * real wait: the dialog mounts lazily and can take a few seconds on a loaded
 * box. (`isVisible({ timeout })` ignores its timeout and returns at once — the
 * old retry loop fired 3 shortcuts and 6 clicks in ~100ms and then gave up.)
 * Every trigger only opens, never toggles, so a slow first one is harmless.
 */
export async function clickSettings(page: Page) {
  const dialog = settingsView(page)
  const opened = (timeout: number) =>
    dialog
      .waitFor({ state: 'visible', timeout })
      .then(() => true)
      .catch(() => false)
  if (await dialog.isVisible()) return

  await page.bringToFront().catch(() => {})
  await page.keyboard.press('Meta+,').catch(() => {})
  if (await opened(5_000)) return

  // Shortcut didn't land (e.g. the window lost keyboard focus): the footer button.
  // A real click, not `force` — if something covers the button, fail here rather
  // than click through whatever covers it.
  await page
    .getByRole('button', { name: 'Settings', exact: true })
    .first()
    .click({ timeout: 5_000 })
    .catch(() => {})
  await opened(5_000)
}

/** The full-window Settings view (`@slayzone/settings` `SettingsView`). */
export function settingsView(page: Page) {
  return page.getByTestId('settings-view').first()
}

/**
 * Open Settings on a route (a `SettingsRoute` object or a legacy tab key such as
 * `'panels/terminal'`) the way the app's own links do: the `open-settings` event.
 */
export async function openSettingsRoute(page: Page, route: string | Record<string, unknown>) {
  await page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('open-settings', { detail }))
  }, route)
  await settingsView(page).waitFor({ state: 'visible', timeout: 10_000 })
}

/** Close the Settings view with its "Back to app" button. */
export async function closeSettingsView(page: Page) {
  const view = settingsView(page)
  if (!(await view.isVisible())) return
  await page.getByTestId('settings-back').click()
  await view.waitFor({ state: 'hidden', timeout: 5_000 })
}

/**
 * Navigate to the home tab, and wait until it IS the active tab. (It used to check
 * `isVisible({ timeout })` — which never waits, the timeout is ignored — and then do
 * nothing, so a slow paint silently left the previous tab active.)
 */
export async function goHome(page: Page) {
  const home = page.getByTestId('home-tab').first()
  await expect(async () => {
    if ((await home.getAttribute('data-active', { timeout: 2_000 })) !== 'true') {
      await home.click({ timeout: 2_000 })
    }
    await expect(home).toHaveAttribute('data-active', 'true', { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}

/**
 * Open + ACTIVATE a task tab DETERMINISTICALLY by id, via the app's programmatic
 * opener (App exposes `window.__slayzone_openTask`), then wait for its detail panel to
 * mount. Use this in setup/beforeAll instead of goHome→clickProject→getByText(card).
 * .click(): under full-suite load that open is flaky in two ways —
 *   1. the project board may not be the visible view, so the task card resolves
 *      `hidden` (toBeVisible→hidden) and the whole describe's beforeAll throws; and
 *   2. a "Temporary N" can be created + steal the active tab, so
 *      a later UNSCOPED panel/button interaction (only the active tab's panel is
 *      visible) lands on the WRONG task.
 * Opening by id can't target the wrong task and surfaces no dialog, so it is immune to
 * both. Bounded retry: the opener is exposed on App mount (throw→retry until it is),
 * and a generous budget tolerates slow mid-suite detail-panel paints.
 */
export async function openTaskById(page: Page, taskId: string): Promise<void> {
  await expect(async () => {
    await page.evaluate((id) => {
      const fn = (window as Window & { __slayzone_openTask?: (i: string) => void })
        .__slayzone_openTask
      if (!fn) throw new Error('__slayzone_openTask not exposed yet')
      fn(id)
    }, taskId)
    // The switch runs in a React transition: the PREVIOUS task tab stays on screen,
    // its controls visible, until this one is ready. Wait for THIS task's own pane.
    const pane = page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`)
    await expect(pane.locator('[data-testid="agent-trigger"]:visible').first()).toBeVisible({
      timeout: 7_000
    })
    // 20s, NOT 40s. A retry budget above the 30s test timeout can never report its
    // own failure — Playwright kills the test first and blames whatever line is
    // executing, which is how a helper's failure gets filed as an unrelated bug.
  }).toPass({ timeout: 20_000 })
}

/**
 * Surface a project's kanban board (home tab + project selected) and wait until a
 * known card is visible. For specs that test the BOARD itself (kanban cards), not a
 * task's detail — there `openTaskById` doesn't apply. A single `goHome → clickProject`
 * is unreliable under full-suite load: `goHome` no-ops if the home icon isn't queryable
 * within its short window, and a leftover active task tab then keeps the board (and its
 * cards) `hidden`. Retrying the whole nav against a real signal — the caller's own
 * target card — recovers from that without a brittle global board selector.
 */
export async function showProjectBoard(
  page: Page,
  projectAbbrev: string,
  cardText: string,
  // MUST stay strictly below the 30s test timeout. At exactly 30_000 this wrapper
  // could never report its own failure — Playwright killed the test first and blamed
  // whatever line was executing, so the error read "element(s) not found, 4000ms"
  // (the inner assertion) for what was really a 30s failure. A retry budget that
  // equals the enclosing budget is unsatisfiable by construction.
  timeout = 20_000
): Promise<void> {
  await expect(async () => {
    await goHome(page)
    await clickProject(page, projectAbbrev)
    // `.filter({ visible: true })`, NOT `.first()`: tabs stay MOUNTED with
    // `display: none`, so the same card text exists in every board that has ever
    // been rendered. `.first()` picks whichever is first in DOM order — routinely a
    // hidden one — and then waits 4s for it to become visible, which it never will.
    // That is the observed failure: "8 × locator resolved to <p>…</p>, unexpected
    // value hidden". It only bites under load because DOM order depends on which
    // boards a worker happened to mount first.
    await expect(page.getByText(cardText).filter({ visible: true }).first()).toBeVisible({
      timeout: 4_000
    })
  }).toPass({ timeout })
}

/**
 * Resolve a (non-temporary) task's id by its title, then open it via openTaskById.
 * Drop-in deterministic replacement for the old "type the title into the search
 * dialog + press Enter" open used across the git/terminal specs — that path was flaky
 * under full-suite load (Enter could select the wrong result, or the search flow could
 * spawn + activate a "Temporary N" that captured the active tab).
 * Match is by EXACT title, which already excludes the auto-named "Temporary N"
 * task; the most-recently-created match wins so re-used titles across describes resolve
 * to the freshly-seeded one. NOTE: do NOT filter out `is_temporary` — specs that
 * deliberately seed temporary tasks (e.g. 22-agent-switching) open them by
 * title too, and the exact-title match is what keeps the stray scratch task out.
 */
export async function openTaskByTitle(page: Page, title: string): Promise<void> {
  let id: string | null = null
  // Resolve under a retry: the task was just seeded, but getAll may briefly not reflect
  // it, and a single query can be slow under mid-suite load.
  await expect(async () => {
    id = await page.evaluate(async (t) => {
      const all = (await window.getTrpcVanillaClient().task.getAll.query()) as Array<{
        id: string
        title: string
        created_at?: string
      }>
      const matches = all
        .filter((x) => x.title === t)
        .sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))
      return matches.length ? matches[matches.length - 1].id : null
    }, title)
    if (!id) throw new Error(`openTaskByTitle: no task titled "${title}" yet`)
  }).toPass({ timeout: 15_000 })
  await openTaskById(page, id!)
}

/** Check if a project blob exists in the sidebar */
export function projectBlob(page: Page, abbrev: string) {
  return sidebar(page).getByRole('button', { name: abbrev, exact: true }).last()
}

/**
 * Open Project Settings for a project, deterministically.
 *
 * Dispatches the app's own `open-project-settings` event (handled in App.tsx) with
 * an id resolved from the API. No `goHome`, no `clickProject`, no right-click, no
 * context menu — none of which the dialog actually needs.
 *
 * The previous implementation used that UI dance as its PRIMARY path and reached
 * this event only in an `else` branch taken when the sidebar blob was *invisible*.
 * A blob that was visible but COVERED (a stray modal, a mid-animation overlay) took
 * the UI path forever. Worse, its nested retries — `clickProject` alone is 25
 * attempts ≈ 52s, inside a 4-attempt loop — could outlast the 30s test budget, so a
 * single transient miss became a test timeout blamed on `waitForTimeout(150)`
 * rather than a fast, honest failure. Five `64-execution-context` failures in one
 * run were this: four direct victims plus one cascade.
 *
 * `tab` selects the settings tab up front, which also removes the caller's need to
 * click a tab and retry that too. Returns the project's page in the Settings view.
 */
export async function openProjectSettings(
  page: Page,
  abbrev: string,
  tab?: string
): Promise<Locator> {
  // The project's page in the full-window Settings view (it replaced the dialog).
  const dialog = page.getByTestId('settings-project-page').first()

  // Fast path: already open from a prior action in the same test flow.
  if (await dialog.isVisible({ timeout: 400 }).catch(() => false)) {
    return dialog
  }

  // Clean up any stray modal/dialog left by prior specs.
  const openDialogs = page.locator('[role="dialog"][data-state="open"]')
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if ((await openDialogs.count()) === 0) break
    const top = openDialogs.last()
    const closeButton = top.getByRole('button', { name: /close|cancel|done|skip/i }).first()
    if (await closeButton.isVisible({ timeout: 200 }).catch(() => false)) {
      await closeButton.click({ force: true }).catch(() => {})
    } else {
      await top.press('Escape').catch(() => {})
      await page.keyboard.press('Escape').catch(() => {})
    }
    await page.waitForTimeout(100)
  }

  // Resolve the id, then ask the app to open the dialog. Retried as a whole
  // because the renderer's project list may not yet include a just-seeded project
  // (App's handler looks the id up in its own `projects` array and no-ops on a
  // miss). Budget is well inside the 30s test timeout, so a genuine failure
  // reports THIS assertion instead of blowing the test budget elsewhere.
  await expect(async () => {
    const projectId = await page.evaluate(async (projectAbbrev) => {
      const projects = await window.getTrpcVanillaClient().projects.list.query()
      return (
        projects.find((project) => project.name.slice(0, 2).toUpperCase() === projectAbbrev)?.id ??
        null
      )
    }, abbrev)
    if (!projectId) throw new Error(`openProjectSettings: no project with abbrev "${abbrev}" yet`)

    await page.evaluate(
      ({ id, initialTab }) => {
        window.dispatchEvent(
          new CustomEvent('open-project-settings', {
            detail: initialTab ? { projectId: id, tab: initialTab } : { projectId: id }
          })
        )
      },
      { id: projectId, initialTab: tab }
    )
    await expect(dialog).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })

  return dialog
}

export { expect }
