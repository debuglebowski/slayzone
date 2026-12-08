import { spawn, spawnSync, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import path from 'path'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import { test as base, expect, type Page } from '@playwright/test'
import type { AnyTRPCRouter } from '@trpc/server'
import {
  launchIsolatedElectron,
  projectBlob,
  clickSettings,
  bootConfigPath,
  waitForUsableComputer
} from '../fixtures/electron'
import { stopSessionHosts } from '../fixtures/second-hub'

/**
 * Phase 3a — multi-hub federation, 2-hub loopback end-to-end.
 *
 * The client connects to the co-located LOCAL hub PLUS a second full-data hub at
 * once and merges their projects into one flat rail. Proves:
 *   1. UNION — a project on the local hub AND a project on the remote hub both
 *      appear in the merged board (the rail's data source).
 *   2. ISOLATION — the local hub's OWN DB does not contain the remote project
 *      (the union is a client-side merge, not cross-hub data bleed).
 *   3. ROUTING — a routed task write (via the federated useTasksData path the UI
 *      uses) on a remote-hub task lands on the REMOTE hub's DB, not local.
 *   4. COMPUTER ENROLLMENT — the Computers tab merges every hub's computers into one
 *      table and mints a join token on the hub the operator PICKS (a computer belongs
 *      to exactly one hub, decided at mint time).
 *
 * The "second hub" is the sidecar bin run unsupervised on its own port + store
 * (a full hub owns a SQLite DB + all routers). Plain ws:// loopback — auth/TLS
 * pinning is Phase 6. Fully isolated: throwaway userdata + a temp store for hub2.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const APP_DIR = path.resolve(__dirname, '..', '..')
const HUB_BIN = path.resolve(APP_DIR, '..', 'hub', 'dist', 'bin.cjs')
/** Built by `ensureComputerBuilt()` in global-setup, so it exists before any spec. */
const COMPUTER_BIN = path.resolve(APP_DIR, '..', 'computer', 'dist', 'bin.cjs')
const SLAY_JS = path.resolve(APP_DIR, '..', 'cli', 'dist', 'slay.js')

/**
 * The renderer test seams these specs drive from inside `page.evaluate`. Types are
 * erased before the closure is serialised, so naming them here is free at runtime.
 */
type FederationWindow = {
  __slayzone_refreshData?: () => Promise<unknown>
  __slayzone_dialogStore?: {
    getState: () => {
      openCreateTask: (draft?: { projectId: string }) => void
      openCreateProject: () => void
    }
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

interface SecondHub {
  proc: ChildProcess
  port: number
  url: string
  /** Bootstrap-owner bearer for this hub. Every non-supervised hub requires auth. */
  token: string
  /** The same owner's credentials, for the specs that sign in through the UI. */
  email: string
  password: string
  stop: () => Promise<void>
}

/**
 * Bearer token per hub url, registered at spawn and consumed by `withHubClient`.
 *
 * A registry rather than a parameter on each of the ~10 call sites: auth is not
 * what this spec is about, and a token that must be threaded by hand is a token
 * some future call site forgets — which fails as `hub requires authentication`
 * far from the cause. Urls absent from the map (the supervised LOCAL hub) send no
 * connectionParams at all, exactly as before.
 */
const hubTokens = new Map<string, string>()

/**
 * Read the bootstrap owner a standalone hub provisions on first boot.
 *
 * The file appears during boot, before the health server is constructed, so by
 * the time `/health` answers it is already there — polled anyway so a slow first
 * boot degrades into a wait rather than a confusing auth failure.
 */
async function readOwner(
  storeDir: string,
  timeoutMs = 30_000
): Promise<{ token: string; email: string; password: string }> {
  const file = path.join(storeDir, 'hub.owner.json')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        token?: string
        email?: string
        password?: string
      }
      if (parsed.token && parsed.email && parsed.password) {
        return { token: parsed.token, email: parsed.email, password: parsed.password }
      }
    } catch {
      /* not written yet */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`hub owner file not usable within ${timeoutMs}ms: ${file}`)
}

/**
 * Spawn the sidecar bin as a second, standalone hub on its own port + store.
 * `port` restarts a stopped hub where it was: same address, same store, same owner.
 */
async function spawnSecondHub(storeDir: string, opts: { port?: number } = {}): Promise<SecondHub> {
  if (!fs.existsSync(HUB_BIN)) throw new Error(`hub bin missing: ${HUB_BIN} (run pnpm build)`)
  // The hub's own state lives in `<storeDir>/hub`, BESIDE the computer's dirs and
  // the project dirs these specs create — never above them: the owner gate refuses
  // any path inside the hub's state directory as a project path or pty cwd.
  const hubRoot = path.join(storeDir, 'hub')
  fs.mkdirSync(hubRoot, { recursive: true })
  const port = opts.port ?? (await freePort())
  const electronPath = require('electron') as unknown as string
  // CRITICAL: strip inherited SLAYZONE_*/ELECTRON_* first. When e2e runs from a
  // supervised SlayZone terminal, the parent leaks SLAYZONE_ROOT (the real dev
  // install) → the second hub would scribble into the real dev store. Re-add only
  // what this hub needs, ROOT included, so its DB derives inside `hubRoot`.
  const cleanEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v == null) continue
    if (/^(ELECTRON_|SLAYZONE_)/.test(k)) continue
    cleanEnv[k] = v
  }
  const proc = spawn(electronPath, [HUB_BIN], {
    env: {
      ...cleanEnv,
      ELECTRON_RUN_AS_NODE: '1',
      // Where this second hub LISTENS: one var, `host:port` (the hub's own name for
      // it — SLAYZONE_HUB_ADDRESS is the dial-side name and would refuse boot).
      SLAYZONE_HUB_LISTEN_ADDRESS: `127.0.0.1:${port}`,
      // Login on: the spec's callers authenticate with the hub's bootstrap owner.
      SLAYZONE_HUB_REQUIRE_LOGIN: '1',
      SLAYZONE_ROOT: hubRoot
    },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  proc.stdout?.on('data', () => undefined)
  proc.stderr?.on('data', () => undefined)
  const url = `ws://127.0.0.1:${port}/trpc`
  // This hub runs with SLAYZONE_HUB_REQUIRE_LOGIN=1, so it gates its client API on
  // a bearer: every caller below — this spec's raw clients AND the app — has to
  // carry one. The hub provisions its own first user on first boot
  // precisely so this needs no human; that file is the credential.
  const owner = await readOwner(hubRoot)
  hubTokens.set(url, owner.token)
  return {
    proc,
    port,
    url,
    token: owner.token,
    email: owner.email,
    password: owner.password,
    stop: () =>
      new Promise<void>((resolve) => {
        if (proc.exitCode !== null || proc.signalCode !== null) return resolve()
        const t = setTimeout(() => {
          try {
            proc.kill('SIGKILL')
          } catch {
            /* gone */
          }
        }, 3_000)
        proc.once('exit', () => {
          clearTimeout(t)
          resolve()
        })
        try {
          proc.kill('SIGTERM')
        } catch {
          clearTimeout(t)
          resolve()
        }
      })
  }
}

/** Poll the second hub's GET /health until it answers {ok:true}. */
async function waitForHubHealth(port: number, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  const healthUrl = `http://127.0.0.1:${port}/health`
  while (Date.now() < deadline) {
    try {
      const res = await fetch(healthUrl)
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean }
        if (body.ok) return
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`second hub /health not ready on :${port} within ${timeoutMs}ms`)
}

/**
 * Give the running app a bearer for a remote hub, the way a Settings sign-in does.
 *
 * Goes through the product's own IPC (`app:set-hub-token` → safeStorage →
 * `<clientState>/client.tokens.json`) rather than seeding a file, because the store
 * is encrypted with a key only the app has.
 *
 * The reload is load-bearing, not caution: `getOrCreateHubClient` caches one WS
 * client per hub id and ignores the token on every later call, so a token stored
 * after that hub's client exists would never reach a socket. A fresh renderer
 * context re-reads the token map at boot and connects authed.
 */
async function authorizeHubInApp(page: Page, hubId: string, token: string): Promise<void> {
  const stored = await page.evaluate(
    async ({ hubId, token }) => {
      const api = (
        window as unknown as {
          api: {
            app: {
              setHubToken: (p: { hubId: string; token: string }) => Promise<unknown>
              getHubTokens: () => Promise<Record<string, string>>
            }
          }
        }
      ).api
      try {
        await api.app.setHubToken({ hubId, token })
        return { ok: (await api.app.getHubTokens())[hubId] === token }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    { hubId, token }
  )
  if (!stored.ok) {
    throw new Error(
      `could not store hub token for ${hubId}: ${stored.error ?? 'not readable back'}`
    )
  }
  await page.reload()
  await page.waitForSelector('#root', { timeout: 30_000 })
}

interface HubComputer {
  proc: ChildProcess
  computerId: string
  stop: () => Promise<void>
}

/**
 * Enroll + spawn a computer against a hub, and wait until that hub reports it
 * USABLE.
 *
 * Needed because agents, terminals and git work run ONLY on computers — a hub with
 * none refuses `pty.create` with an actionable error instead of quietly spawning
 * the process itself. `spawnSecondHub` starts a bare hub, so a PTY test against it
 * has to bring its own computer; without this the spawn correctly fails.
 *
 * Mirrors `110-computer-loopback`'s loopback computer: mint a join token from the hub
 * that will own the computer, hand the computer its `<ROOT>/computer.config.json` (display name
 * + FS path-jail) and dial the url encoded in the token.
 */
async function attachComputerToHub(opts: {
  hubUrl: string
  rootDir: string
  credentialsDir: string
  allowedRoots: string
  name: string
  /** Who the computer is for (T-20): a hub with login mints only for a named user. */
  forUser: string
}): Promise<HubComputer> {
  const minted = (await withHubClient(opts.hubUrl, (c) =>
    c.computers.mintJoinToken.mutate({ label: opts.name, forUser: opts.forUser })
  )) as { token: string }
  const payload = JSON.parse(
    Buffer.from(minted.token.slice(minted.token.indexOf('.') + 1), 'base64url').toString('utf8')
  ) as { hubUrl: string }

  fs.mkdirSync(opts.rootDir, { recursive: true })
  fs.writeFileSync(
    path.join(opts.rootDir, 'computer.config.json'),
    JSON.stringify({ computerName: opts.name, allowedRoots: [opts.allowedRoots] })
  )

  const electronPath = require('electron') as unknown as string
  // ELECTRON_RUN_AS_NODE: the computer's node-pty native addon must share the app's
  // ABI — same way the app supervisor spawns it.
  const proc = spawn(electronPath, [COMPUTER_BIN], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      // Standalone computer: clear any leaked SUPERVISED so it reads <ROOT>/computer.config.json.
      SLAYZONE_SUPERVISED: '',
      SLAYZONE_ROOT: opts.rootDir,
      SLAYZONE_HUB_ADDRESS: new URL(payload.hubUrl).host,
      SLAYZONE_HUB_JOIN_TOKEN: minted.token,
      SLAYZONE_COMPUTER_CREDENTIALS_DIR: opts.credentialsDir
    },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  proc.stdout?.on('data', () => undefined)
  proc.stderr?.on('data', () => undefined)

  // Gate on `usable`, NOT `connected`: usable means authenticated AND heard from
  // inside the heartbeat window. A spawn dispatched to an open-but-silent socket
  // would hang until the watchdog reaped it.
  let computerId: string | null = null
  await expect
    .poll(
      async () => {
        const rows = (await withHubClient(opts.hubUrl, (c) => c.computers.list.query())) as Array<{
          id: string
          name: string
          usable: boolean
        }>
        // By name: a hub may already have other computers.
        computerId = rows.find((r) => r.usable && r.name === opts.name)?.id ?? null
        return computerId !== null
      },
      { timeout: 60_000, intervals: [500, 1_000, 2_000] }
    )
    .toBe(true)

  const stopComputer = () =>
    new Promise<void>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return resolve()
      const t = setTimeout(() => {
        try {
          proc.kill('SIGKILL')
        } catch {
          /* gone */
        }
        resolve()
      }, 3_000)
      proc.once('exit', () => {
        clearTimeout(t)
        resolve()
      })
      try {
        proc.kill('SIGTERM')
      } catch {
        clearTimeout(t)
        resolve()
      }
    })
  return {
    proc,
    computerId: computerId!,
    // The detached session host outlives the computer and keeps writing the root's
    // logs; wait for it too, or deleting the store races its last write.
    stop: async () => {
      await stopComputer()
      await stopSessionHosts(opts.rootDir)
    }
  }
}

/**
 * Give a second hub a computer of its own.
 *
 * `projects.create` REFUSES on a hub with no usable computer — a project's files
 * live on a machine, so a hub with none has nowhere to put them and no way to run
 * an agent. A bare second hub therefore cannot hold the fixture data these specs
 * federate over, whether it is seeded over a raw client or created through the
 * app's own picker. The jail admits `storeDir`, which is where every path these
 * specs hand a project lives.
 */
function attachDefaultComputer(hub: SecondHub, storeDir: string): Promise<HubComputer> {
  return attachComputerToHub({
    hubUrl: hub.url,
    rootDir: path.join(storeDir, 'computer-root'),
    credentialsDir: path.join(storeDir, 'computer-creds'),
    allowedRoots: storeDir,
    name: 'e2e-remote-hub-computer',
    forUser: hub.email
  })
}

interface TwoComputerHub {
  hub: SecondHub
  /** remote-a, then remote-b. */
  computers: HubComputer[]
  /** remote-a's only allowed root (empty). */
  rootA: string
  /** remote-b's only allowed root; holds `repo-b/`. */
  rootB: string
  stop: () => Promise<void>
}

/**
 * A second hub with two computers, `remote-a` and `remote-b`, each jailed to its own
 * root under `storeDir` — so whichever computer a folder lands on is observable.
 */
async function spawnHubWithTwoComputers(storeDir: string): Promise<TwoComputerHub> {
  const rootA = path.join(storeDir, 'roots-a')
  const rootB = path.join(storeDir, 'roots-b')
  fs.mkdirSync(rootA, { recursive: true })
  fs.mkdirSync(path.join(rootB, 'repo-b'), { recursive: true })
  const hub = await spawnSecondHub(storeDir)
  const computers: HubComputer[] = []
  const stop = async (): Promise<void> => {
    for (const c of computers) await c.stop()
    await hub.stop()
  }
  try {
    await waitForHubHealth(hub.port)
    for (const [name, roots] of [
      ['remote-a', rootA],
      ['remote-b', rootB]
    ] as const) {
      computers.push(
        await attachComputerToHub({
          hubUrl: hub.url,
          rootDir: path.join(storeDir, `${name}-root`),
          credentialsDir: path.join(storeDir, `${name}-creds`),
          allowedRoots: roots,
          name,
          forUser: hub.email
        })
      )
    }
  } catch (err) {
    await stop()
    throw err
  }
  return { hub, computers, rootA, rootB, stop }
}

base.describe('Multi-hub federation (2 hubs)', () => {
  base('open tabs survive hub outages, offline reloads, and a full app restart', async () => {
    base.setTimeout(240_000)
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-tab-recovery-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    type TabState = {
      tabs: Array<{ type: string; taskId?: string; hubId?: string }>
      closedTabs: Array<{ taskId: string }>
      _taskLookup: { tasks: Array<{ id: string; title: string }> }
      openTaskInBackground: (id: string) => void
    }
    type TabWindow = {
      __slayzone_tabStore: { getState: () => TabState; setState: (state: unknown) => void }
    }
    const readTabs = (page: Page) =>
      page.evaluate(() => {
        const state = (window as unknown as TabWindow).__slayzone_tabStore.getState()
        return {
          open: state.tabs.flatMap((tab) => (tab.type === 'task' ? [tab.taskId!] : [])).sort(),
          closed: state.closedTabs.map((tab) => tab.taskId)
        }
      })
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const { port, url, token } = hub
      hubComputer = await attachDefaultComputer(hub, secondStore)
      const remoteIds = await withHubClient(url, async (client) => {
        const project = (await client.projects.create.mutate({
          name: 'Remote Recovery',
          color: '#22c55e'
        })) as { id: string }
        const ids: string[] = []
        for (const isTemporary of [false, true]) {
          const task = (await client.task.create.mutate({
            projectId: project.id,
            title: `Remote recovery ${isTemporary}`,
            status: 'in_progress',
            agentId: 'terminal',
            isTemporary
          })) as { id: string }
          ids.push(task.id)
        }
        return ids
      })
      launched = await launchIsolatedElectron({
        name: 'tab-recovery-outages',
        seedUserData: (dir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(dir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(dir),
            JSON.stringify({
              server_mode: 'local',
              multi_hub: true,
              default_hub_id: 'local',
              hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url }]
            })
          )
        }
      })
      let page = launched.page
      await authorizeHubInApp(page, 'remote-b', token)
      expect(await waitForUsableComputer(page)).toBe(true)
      const localIds = await page.evaluate(async () => {
        const client = window.getTrpcVanillaClient()
        const project = await client.projects.create.mutate({
          name: 'Local Recovery',
          color: '#3b82f6'
        })
        const ids: string[] = []
        for (const isTemporary of [false, true]) {
          const task = await client.task.create.mutate({
            projectId: project.id,
            title: `Local recovery ${isTemporary}`,
            status: 'in_progress',
            agentId: 'terminal',
            isTemporary
          })
          ids.push(task.id)
        }
        return ids
      })
      const expected = [...localIds, ...remoteIds].sort()
      await page.evaluate(() => (window as unknown as FederationWindow).__slayzone_refreshData?.())
      await expect
        .poll(() =>
          page.evaluate((ids) => {
            const state = (window as unknown as TabWindow).__slayzone_tabStore.getState()
            return ids.every((id) => state._taskLookup.tasks.some((task) => task.id === id))
          }, expected)
        )
        .toBe(true)
      await page.evaluate((ids) => {
        const store = (window as unknown as TabWindow).__slayzone_tabStore
        store.setState({ sidebarView: 'tree' })
        for (const id of ids) store.getState().openTaskInBackground(id)
      }, expected)
      const assertSavedTabs = async () => {
        expect((await readTabs(page)).open).toEqual(expected)
        expect((await readTabs(page)).closed).toEqual([])
        await expect
          .poll(() =>
            page.evaluate(async () => {
              const raw = await window
                .getTrpcVanillaClient()
                .settings.get.query({ key: 'viewState' })
              // Until the tab store's first save, the stored state may have no tabs yet.
              const tabs = raw ? (JSON.parse(raw) as Partial<TabState>).tabs : undefined
              return (tabs ?? [])
                .flatMap((tab) => (tab.type === 'task' ? [tab.taskId!] : []))
                .sort()
            })
          )
          .toEqual(expected)
      }
      await assertSavedTabs()

      for (let cycle = 0; cycle < 2; cycle++) {
        await hubComputer.stop()
        hubComputer = null
        await hub.stop()
        hub = null
        // Real renderer reload with one hub down: outlast its connect deadline.
        await page.reload()
        await page.waitForSelector('#root', { timeout: 30_000 })
        await expect.poll(() => readTabs(page)).toEqual({ open: expected, closed: [] })
        await page.waitForTimeout(20_000)
        await assertSavedTabs()

        if (cycle === 0) {
          // A real Electron stop/start, carrying only this test's isolated store.
          const previousDir = launched.userDataDir
          await launched.close()
          launched = await launchIsolatedElectron({
            name: 'tab-recovery-restart',
            seedUserData: (dir) => fs.cpSync(previousDir, dir, { recursive: true })
          })
          page = launched.page
          await page.waitForSelector('#root', { timeout: 30_000 })
          await page.waitForTimeout(20_000)
          await assertSavedTabs()
        }

        hub = await spawnSecondHub(secondStore, { port })
        await waitForHubHealth(port)
        hubComputer = await attachDefaultComputer(hub, secondStore)
        await withHubClient(url, (client) =>
          client.task.update.mutate({
            id: remoteIds[0],
            title: `Remote reconnected ${cycle}`
          })
        )
        await expect
          .poll(
            () =>
              page.evaluate((id) => {
                return (window as unknown as TabWindow).__slayzone_tabStore
                  .getState()
                  ._taskLookup.tasks.find((task) => task.id === id)?.title
              }, remoteIds[0]),
            { timeout: 60_000 }
          )
          .toBe(`Remote reconnected ${cycle}`)
        await assertSavedTabs()
        for (const name of ['Local Recovery', 'Remote Recovery']) {
          await expect(
            page.getByRole('button', { name: new RegExp(`^(Expand|Collapse) ${name}$`) })
          ).toHaveCount(1)
        }
      }
      const remoteTasks = await withHubClient(
        url,
        async (client) => (await client.task.getAll.query()) as Array<{ id: string }>
      )
      expect(remoteIds.every((id) => remoteTasks.some((task) => task.id === id))).toBe(true)
      const localTasks = await page.evaluate(() =>
        window.getTrpcVanillaClient().task.getAll.query()
      )
      expect(localIds.every((id) => localTasks.some((task) => task.id === id))).toBe(true)
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  // 2026-10-31 (dev app): while switching between two temporary-task tabs of a
  // remote-hub project, the merged task list fell from every task to the remote
  // hub's ~10 and every local tab closed. Recorded on every tab-store change, so a
  // collapse that lasts one render still fails.
  base("switching remote temporary-task tabs never drops the local hub's tasks", async () => {
    base.setTimeout(240_000)
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-remote-temp-switch-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    type ProbeState = {
      tabs: Array<{ type: string; taskId?: string }>
      activeTabIndex: number
      _taskLookup: { tasks: Array<{ id: string }> }
      openTaskInBackground: (id: string) => void
      setActiveTabIndex: (index: number) => void
      setProjectScopedTabs: (enabled: boolean) => void
    }
    type ProbeWindow = {
      __slayzone_tabStore: {
        getState: () => ProbeState
        subscribe: (listener: (state: ProbeState) => void) => () => void
      }
      __collapseProbe?: Array<{ at: number; tasks: number; local: number; tabs: number }>
    }
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const { url, token } = hub
      hubComputer = await attachDefaultComputer(hub, secondStore)
      const remoteIds = await withHubClient(url, async (client) => {
        const project = (await client.projects.create.mutate({
          name: 'dummy',
          color: '#22c55e'
        })) as { id: string }
        const ids: string[] = []
        for (const n of [1, 2]) {
          const task = (await client.task.create.mutate({
            projectId: project.id,
            title: `Temporary ${n}`,
            status: 'in_progress',
            agentId: 'terminal',
            isTemporary: true
          })) as { id: string }
          ids.push(task.id)
        }
        return ids
      })
      launched = await launchIsolatedElectron({
        name: 'remote-temp-switch',
        seedUserData: (dir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(dir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(dir),
            JSON.stringify({
              server_mode: 'local',
              multi_hub: true,
              default_hub_id: 'local',
              hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url }]
            })
          )
        }
      })
      const page = launched.page
      await authorizeHubInApp(page, 'remote-b', token)
      expect(await waitForUsableComputer(page)).toBe(true)
      const localIds = await page.evaluate(async () => {
        const client = window.getTrpcVanillaClient()
        const project = await client.projects.create.mutate({ name: 'Local', color: '#3b82f6' })
        const ids: string[] = []
        for (let n = 0; n < 6; n++) {
          const task = await client.task.create.mutate({
            projectId: project.id,
            title: `Local ${n}`,
            status: 'in_progress',
            agentId: 'terminal'
          })
          ids.push(task.id)
        }
        return ids
      })
      await page.evaluate(() => (window as unknown as FederationWindow).__slayzone_refreshData?.())
      const all = [...localIds, ...remoteIds]
      await expect
        .poll(() =>
          page.evaluate((ids) => {
            const lookup = (window as unknown as ProbeWindow).__slayzone_tabStore.getState()
              ._taskLookup.tasks
            return ids.every((id) => lookup.some((t) => t.id === id))
          }, all)
        )
        .toBe(true)
      await page.evaluate(
        ({ ids, local }) => {
          const w = window as unknown as ProbeWindow
          const store = w.__slayzone_tabStore
          store.getState().setProjectScopedTabs(true)
          for (const id of ids) store.getState().openTaskInBackground(id)
          const localSet = new Set(local)
          w.__collapseProbe = []
          store.subscribe((s) => {
            w.__collapseProbe!.push({
              at: Date.now(),
              tasks: s._taskLookup.tasks.length,
              local: s._taskLookup.tasks.filter((t) => localSet.has(t.id)).length,
              tabs: s.tabs.filter((t) => t.type === 'task').length
            })
          })
        },
        { ids: all, local: localIds }
      )
      const activate = (id: string) =>
        page.evaluate((taskId) => {
          const store = (window as unknown as ProbeWindow).__slayzone_tabStore
          const index = store.getState().tabs.findIndex((t) => t.taskId === taskId)
          store.getState().setActiveTabIndex(index)
        }, id)
      // Both hubs keep emitting while the remote temporary tabs take turns.
      for (let round = 0; round < 12; round++) {
        await activate(remoteIds[round % 2])
        await withHubClient(url, (client) =>
          client.task.update.mutate({ id: remoteIds[round % 2], title: `Terminal r${round}` })
        )
        await page.evaluate(
          ({ id, round }) =>
            window.getTrpcVanillaClient().task.update.mutate({ id, title: `Local l${round}` }),
          { id: localIds[round % localIds.length], round }
        )
        await page.waitForTimeout(1_500)
      }
      const probe = await page.evaluate(() => (window as unknown as ProbeWindow).__collapseProbe!)
      expect(probe.length).toBeGreaterThan(0)
      expect(probe.filter((p) => p.local < localIds.length)).toEqual([])
      expect(probe.filter((p) => p.tabs < all.length)).toEqual([])
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base('rail unions both hubs; local DB stays isolated; writes route to owner', async () => {
    base.setTimeout(180_000)

    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remoteHubUrl = hub.url
      hubComputer = await attachDefaultComputer(hub, secondStore)

      // Seed a project + task on the REMOTE hub before launch (union picks it up
      // on first federated fetch).
      const { remoteProjectId, remoteTaskId } = await withHubClient(remoteHubUrl, async (c) => {
        const project = (await c.projects.create.mutate({
          name: 'Remote-P',
          color: '#22c55e'
        })) as { id: string }
        const task = (await c.task.create.mutate({
          projectId: project.id,
          title: 'remote task',
          status: 'todo'
        })) as { id: string }
        return { remoteProjectId: project.id, remoteTaskId: task.id }
      })

      launched = await launchIsolatedElectron({
        name: 'multi-hub-federation',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url: remoteHubUrl }],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', hub.token)
      // A project lives on a computer: the local hub refuses one until its
      // auto-enrolled computer is up. The worker fixture's gate doesn't cover
      // this isolated launch.
      expect(await waitForUsableComputer(page)).toBe(true)

      // Seed a LOCAL-hub project so the union has one project from each hub.
      const localProjectId = await page.evaluate(async () => {
        const c = window.getTrpcVanillaClient()
        const project = await c.projects.create.mutate({
          name: 'Local-P',
          color: '#3b82f6'
        })
        await c.task.create.mutate({ projectId: project.id, title: 'local task', status: 'todo' })
        return project.id as string
      })
      await page.evaluate(() => (window as unknown as FederationWindow).__slayzone_refreshData?.())

      // (1) UNION — the flat rail renders a tile for BOTH hubs' projects. The
      // rail is fed by useTasksData's merged (federated) arrays, so both the
      // local "LO" and the remote "RE" blobs must appear.
      await expect(projectBlob(page, 'LO')).toBeVisible({ timeout: 30_000 })
      await expect(projectBlob(page, 'RE')).toBeVisible({ timeout: 30_000 })

      // (1b) PROJECT SETTINGS read the OWNING hub — the remote project's default
      // computer is a computer of the remote hub, so a dialog asking the local hub
      // would not find it and show an empty select.
      await withHubClient(remoteHubUrl, (c) =>
        c.computers.setProjectDefaultComputer.mutate({
          projectId: remoteProjectId,
          computerId: hubComputer!.computerId
        })
      )
      await page.evaluate(() => (window as unknown as FederationWindow).__slayzone_refreshData?.())
      await projectBlob(page, 'RE').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Settings' }).click()
      await expect(page.locator('#default-computer')).toHaveText('e2e-remote-hub-computer', {
        timeout: 15_000
      })
      await page.keyboard.press('Escape')

      // (2) ISOLATION — the LOCAL hub's OWN DB holds Local-P but NOT Remote-P.
      // The window vanilla client IS the local hub (the merge lives only in the
      // renderer hook), so its projects.list is the local DB's raw truth.
      const localOnlyProjectIds = await page.evaluate(
        () =>
          window
            .getTrpcVanillaClient()
            .projects.list.query()
            .then((ps: Array<{ id: string }>) => ps.map((p) => p.id)) as Promise<string[]>
      )
      expect(localOnlyProjectIds).toContain(localProjectId)
      expect(localOnlyProjectIds).not.toContain(remoteProjectId)

      // (3) ROUTING — move the REMOTE task via the app's OWN board move handler
      // (`__slayzone_moveTaskForTest` → handleTaskMove → useTasksData.moveTask →
      // clientForTask → the remote hub). The federated hook must route the write
      // to the owning (remote) hub. The UNION assertion above already awaited the
      // merged board, so the remote task's origin-map entry exists.
      await page.evaluate(
        (tid) =>
          (
            window as {
              __slayzone_moveTaskForTest?: (t: string, col: string, i: number) => void
            }
          ).__slayzone_moveTaskForTest?.(tid, 'in_progress', 0),
        remoteTaskId
      )

      // Assert the routed write landed on the REMOTE hub's DB.
      await expect
        .poll(
          () =>
            withHubClient(remoteHubUrl, async (c) => {
              const board = (await c.task.loadBoardData.query()) as {
                tasks: Array<{ id: string; status: string }>
              }
              return board.tasks.find((t) => t.id === remoteTaskId)?.status ?? null
            }),
          { timeout: 15_000, intervals: [500, 1_000] }
        )
        .toBe('in_progress')

      // ISOLATION — the remote task must NEVER appear on the LOCAL hub's own DB
      // (the window client is the local hub; merge happens only in the hook).
      const localTaskIds = await page.evaluate(
        () =>
          window
            .getTrpcVanillaClient()
            .task.loadBoardData.query()
            .then((b: { tasks: Array<{ id: string }> }) => b.tasks.map((t) => t.id)) as Promise<
            string[]
          >
      )
      expect(localTaskIds).not.toContain(remoteTaskId)

      // (4) REMOTE BOARD INTERACTIVITY (Phase 3b) — open the REMOTE task's tab.
      // The tab content is wrapped in <HubScope hubId={task's hub}>, so the
      // hub-keyed taskDetailCache fetches the detail from the REMOTE hub (the
      // local hub has no such task). Proof: the title input shows the remote
      // task's title — data that only exists on the remote hub.
      await page.evaluate(
        (tid) =>
          (window as { __slayzone_openTask?: (taskId: string) => void }).__slayzone_openTask?.(tid),
        remoteTaskId
      )
      // The title input's live value reflects the loaded detail. React sets it as
      // a property (not attribute), so poll each input's inputValue for a match.
      await expect
        .poll(
          async () => {
            const inputs = await page.locator('input').all()
            for (const el of inputs) {
              const v = await el.inputValue().catch(() => '')
              if (v === 'remote task') return true
            }
            return false
          },
          { timeout: 20_000, intervals: [500, 1_000] }
        )
        .toBe(true)

      // (5) NATIVE MENU → REMOTE TASK TAB — Cmd+W ("Close Tab") is raised by the
      // Electron host and reaches this window from its client host, not from any
      // hub. The remote task's page sits in the remote hub's HubScope, so it must
      // still hear it. Emit it the way the menu does (main's client events) and
      // require the remote task's tab to close.
      const remoteTabOpen = () =>
        page.evaluate(
          (tid) =>
            (
              window as unknown as {
                __slayzone_tabStore: {
                  getState: () => { tabs: Array<{ type: string; taskId?: string }> }
                }
              }
            ).__slayzone_tabStore
              .getState()
              .tabs.some((tab) => tab.type === 'task' && tab.taskId === tid),
          remoteTaskId
        )
      expect(await remoteTabOpen()).toBe(true)
      await page.evaluate(() => window.__testInvoke('client-host:test-emit', 'close-current-focus'))
      await expect.poll(remoteTabOpen, { timeout: 10_000, intervals: [250, 500] }).toBe(false)

      // (6) DESKTOP-ONLY CALLS FROM THE REMOTE HUB'S CLIENT — what a remote task pane
      // sends for `app.*` host features (shell, windows, screenshot…). The remote hub
      // can only stub them; its client must forward them to the local hub. Hub data
      // on the same client must still come from the remote hub.
      const viaRemote = await page.evaluate(async (tid) => {
        type C = {
          task: { loadBoardData: { query: () => Promise<{ tasks: Array<{ id: string }> }> } }
          app: { meta: { getVersion: { query: () => Promise<string> } } }
        }
        const c = (
          window as unknown as { __slayzone_hubClientForTest: (id: string) => C | null }
        ).__slayzone_hubClientForTest('remote-b')
        if (!c) return { error: 'no remote-b client' }
        const board = await c.task.loadBoardData.query()
        const version = await c.app.meta.getVersion
          .query()
          .catch((e: Error) => `error:${e.message}`)
        return { hasRemoteTask: board.tasks.some((t) => t.id === tid), version }
      }, remoteTaskId)
      expect(viaRemote).toMatchObject({ hasRemoteTask: true })
      expect((viaRemote as { version: string }).version).toMatch(/^\d+\.\d+\.\d+/)
    } finally {
      if (launched) await launched.close()
      // Computer before hub: it re-dials on disconnect, so killing the hub first
      // leaves it reconnecting against a dead port for the whole teardown.
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base('a hub that was down when the app booted shows its projects once it is up', async () => {
    base.setTimeout(180_000)

    // The app's first load of a remote hub's board fails when the hub does not
    // answer within the connect deadline (`HUB_CONNECT_DEADLINE_MS`). The hub
    // coming up later must bring its projects into the rail by itself — not only
    // once something on that hub changes.
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remoteHubUrl = hub.url
      const port = hub.port
      const token = hub.token
      hubComputer = await attachDefaultComputer(hub, secondStore)
      await withHubClient(remoteHubUrl, (c) =>
        c.projects.create.mutate({ name: 'Wakeup-P', color: '#22c55e' })
      )
      // Down before the app boots.
      await hubComputer.stop()
      hubComputer = null
      await hub.stop()
      hub = null

      launched = await launchIsolatedElectron({
        name: 'multi-hub-late-hub',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url: remoteHubUrl }],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })
      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', token)

      // Outlast the connect deadline, so the boot load of the hub's board has failed.
      await page.waitForTimeout(20_000)
      await expect(projectBlob(page, 'WA')).toHaveCount(0)

      hub = await spawnSecondHub(secondStore, { port })
      await waitForHubHealth(hub.port)
      // Reconnect backoff tops out at 30s.
      const tile = projectBlob(page, 'WA')
      await expect(tile).toBeVisible({ timeout: 60_000 })

      // Two hubs: the tile says which hub it lives on, and greys out while that
      // hub is unreachable.
      await expect(tile.locator('[data-hub-badge]')).toHaveAttribute('data-hub-badge', 'B')
      await expect(tile).not.toHaveAttribute('data-hub-unreachable')
      await hub.stop()
      hub = null
      await expect(tile).toHaveAttribute('data-hub-unreachable', '', { timeout: 20_000 })

      // Same in the tree view: the project row carries the hub dot and greys out.
      await page.evaluate(() =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarView: 'tree' })
      )
      // A project without tasks only shows with More › Show all projects.
      await page
        .locator('[data-sidebar="footer"]')
        .getByRole('button', { name: 'More', exact: true })
        .click()
      await page.getByRole('menuitem', { name: 'Show all projects' }).click()
      await page.keyboard.press('Escape')
      const row = page.getByRole('button', { name: /^(Expand|Collapse) Wakeup-P$/ }).locator('..')
      await expect(row.locator('[data-hub-badge]')).toHaveAttribute('data-hub-badge', 'B')
      await expect(row).toHaveAttribute('data-hub-unreachable', '')
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base(
    'bulk update/archive/delete across hubs reach EVERY owning hub (undo for update/archive)',
    async () => {
      base.setTimeout(180_000)

      // A multi-selection can span hubs (the tree lists every hub's projects). Each
      // hub only writes its own tasks — ids sent to another hub are silently skipped
      // — so the bulk actions must fan out per owning hub, and undo must reach the
      // hub that owned the task even after it has left the board.
      const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
      let hub: SecondHub | null = null
      let hubComputer: HubComputer | null = null
      let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
      try {
        hub = await spawnSecondHub(secondStore)
        await waitForHubHealth(hub.port)
        const remoteHubUrl = hub.url
        hubComputer = await attachDefaultComputer(hub, secondStore)

        const remoteTaskId = await withHubClient(remoteHubUrl, async (c) => {
          const project = (await c.projects.create.mutate({
            name: 'Remote-P',
            color: '#22c55e'
          })) as { id: string }
          const task = (await c.task.create.mutate({
            projectId: project.id,
            title: 'remote bulk task',
            status: 'todo'
          })) as { id: string }
          return task.id
        })

        launched = await launchIsolatedElectron({
          name: 'multi-hub-bulk',
          seedUserData: (userDataDir) => {
            fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
            fs.writeFileSync(
              bootConfigPath(userDataDir),
              JSON.stringify(
                {
                  server_mode: 'local',
                  multi_hub: true,
                  hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url: remoteHubUrl }],
                  default_hub_id: 'local'
                },
                null,
                2
              )
            )
          },
          extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
        })

        const page = launched.page
        await page.waitForSelector('#root', { timeout: 20_000 })
        await authorizeHubInApp(page, 'remote-b', hub.token)
        // A project lives on a computer: the local hub refuses one until its
        // auto-enrolled computer is up. The worker fixture's gate doesn't cover
        // this isolated launch.
        expect(await waitForUsableComputer(page)).toBe(true)

        const localTaskId = await page.evaluate(async () => {
          const c = window.getTrpcVanillaClient()
          const project = await c.projects.create.mutate({
            name: 'Local-P',
            color: '#3b82f6'
          })
          const task = await c.task.create.mutate({
            projectId: project.id,
            title: 'local bulk task',
            status: 'todo'
          })
          return task!.id as string
        })
        await page.evaluate(() =>
          (window as unknown as FederationWindow).__slayzone_refreshData?.()
        )
        // Both hubs' boards merged → both tasks' owners are known to the client.
        await expect(projectBlob(page, 'LO')).toBeVisible({ timeout: 30_000 })
        await expect(projectBlob(page, 'RE')).toBeVisible({ timeout: 30_000 })

        // LOCAL first: the old code sent the whole batch to the FIRST task's hub.
        const ids = [localTaskId, remoteTaskId]
        type Row = { status: string; archived_at: string | null; deleted_at: string | null }
        const localTask = () =>
          page.evaluate(
            (id) => window.getTrpcVanillaClient().task.get.query({ id }) as Promise<Row | null>,
            localTaskId
          )
        const remoteTask = () =>
          withHubClient(
            remoteHubUrl,
            (c) => c.task.get.query({ id: remoteTaskId }) as Promise<Row | null>
          )
        const act = (action: 'update' | 'archive' | 'delete' | 'undo', updates?: unknown) =>
          page.evaluate(
            ({ action, ids, updates }) => {
              const a = (
                window as unknown as {
                  __slayzone_bulkTaskActionsForTest: Record<
                    string,
                    (...args: unknown[]) => Promise<unknown>
                  >
                }
              ).__slayzone_bulkTaskActionsForTest
              return action === 'undo' ? a.undo() : a[action](ids, updates)
            },
            { action, ids, updates }
          )
        const poll = { timeout: 15_000, intervals: [250, 500, 1_000] }

        // (1) bulk UPDATE lands on both hubs.
        await act('update', { status: 'in_progress' })
        await expect.poll(async () => (await localTask())?.status, poll).toBe('in_progress')
        await expect.poll(async () => (await remoteTask())?.status, poll).toBe('in_progress')

        // (2) bulk ARCHIVE lands on both hubs; UNDO un-archives on both.
        await act('archive')
        await expect.poll(async () => !!(await localTask())?.archived_at, poll).toBe(true)
        await expect.poll(async () => !!(await remoteTask())?.archived_at, poll).toBe(true)
        await act('undo')
        await expect.poll(async () => (await localTask())?.archived_at ?? null, poll).toBeNull()
        await expect.poll(async () => (await remoteTask())?.archived_at ?? null, poll).toBeNull()

        // (3) bulk DELETE lands on both hubs. Delete is permanent erasure (76700b05f):
        // the row is gone on its own hub, and there is no undo.
        const gone = (read: () => Promise<Row | null>) =>
          read().then(
            (row) => row === null,
            (err: unknown) => {
              if (/not.?found/i.test(String(err))) return true
              throw err
            }
          )
        await act('delete')
        await expect.poll(() => gone(localTask), poll).toBe(true)
        await expect.poll(() => gone(remoteTask), poll).toBe(true)
      } finally {
        if (launched) await launched.close()
        if (hubComputer) await hubComputer.stop()
        if (hub) await hub.stop()
        fs.rmSync(secondStore, { recursive: true, force: true })
      }
    }
  )

  base('Complete & Close Tab on a remote-hub task writes to THAT hub, and undo too', async () => {
    base.setTimeout(180_000)

    // ⌘⇧D marks the active task done and closes its tab; closing a TEMPORARY task's
    // tab also deletes it. Each of those writes — and undo's restore — must reach the
    // hub that owns the task, not the default hub (which has no such row).
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remoteHubUrl = hub.url
      hubComputer = await attachDefaultComputer(hub, secondStore)

      const { regularId, temporaryId } = await withHubClient(remoteHubUrl, async (c) => {
        const project = (await c.projects.create.mutate({
          name: 'Remote-P',
          color: '#22c55e'
        })) as { id: string }
        const regular = (await c.task.create.mutate({
          projectId: project.id,
          title: 'remote complete task',
          status: 'todo',
          agentId: 'terminal'
        })) as { id: string }
        const temporary = (await c.task.create.mutate({
          projectId: project.id,
          title: 'remote temporary task',
          status: 'todo',
          isTemporary: true,
          agentId: 'terminal'
        })) as { id: string }
        return { regularId: regular.id, temporaryId: temporary.id }
      })

      launched = await launchIsolatedElectron({
        name: 'multi-hub-complete-undo',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url: remoteHubUrl }],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', hub.token)
      // The remote project's rail tile proves the federated board — and with it the
      // task→hub ownership every write here routes on — has landed.
      await expect(projectBlob(page, 'RE')).toBeVisible({ timeout: 30_000 })

      type Row = { status: string; deleted_at: string | null } | null
      const remoteTask = (id: string) =>
        withHubClient(remoteHubUrl, (c) => c.task.get.query({ id }) as Promise<Row>)
      const openTab = (id: string) =>
        page.evaluate(
          (tid) =>
            (window as { __slayzone_openTask?: (taskId: string) => void }).__slayzone_openTask?.(
              tid
            ),
          id
        )
      const complete = async () => {
        await page.keyboard.press('Meta+Shift+d')
        const dialog = page.locator('[data-slot="alert-dialog-content"]')
        await expect(dialog.getByText('Its tab closes.')).toBeVisible({
          timeout: 10_000
        })
        await dialog.getByRole('button', { name: 'Complete' }).click()
        await expect(dialog).not.toBeVisible({ timeout: 10_000 })
      }
      const undo = () =>
        page.evaluate(() =>
          (
            window as unknown as {
              __slayzone_bulkTaskActionsForTest: { undo: () => Promise<unknown> }
            }
          ).__slayzone_bulkTaskActionsForTest.undo()
        )
      const poll = { timeout: 15_000, intervals: [250, 500, 1_000] }

      // (1) Regular task: done lands on the REMOTE hub; undo reverts it there.
      await openTab(regularId)
      await complete()
      await expect.poll(async () => (await remoteTask(regularId))?.status, poll).toBe('done')
      await undo()
      await expect.poll(async () => (await remoteTask(regularId))?.status, poll).toBe('todo')

      // (2) Scratch terminal: completion and undo preserve it on the remote hub.
      await openTab(temporaryId)
      await complete()
      await expect.poll(async () => !!(await remoteTask(temporaryId))?.deleted_at, poll).toBe(false)
      await undo()
      await expect
        .poll(async () => (await remoteTask(temporaryId))?.deleted_at ?? null, poll)
        .toBeNull()
      await expect.poll(async () => (await remoteTask(temporaryId))?.status, poll).toBe('todo')
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base('creating a task on a remote-hub project writes to THAT hub and opens there', async () => {
    base.setTimeout(180_000)

    // A task row is FK-bound to its project (`tasks.project_id REFERENCES
    // projects(id)`), and the project exists in exactly ONE hub's DB. The
    // create-task dialog is mounted in the app shell — under the DEFAULT hub's
    // scope — so before it routed by project, this create hit the LOCAL hub and
    // came back as "FOREIGN KEY constraint failed".
    const TITLE = 'created on the remote hub'
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remoteHubUrl = hub.url
      hubComputer = await attachDefaultComputer(hub, secondStore)

      const remoteProjectId = await withHubClient(remoteHubUrl, async (c) => {
        const project = (await c.projects.create.mutate({
          name: 'Remote-P',
          color: '#22c55e'
        })) as { id: string }
        return project.id
      })

      launched = await launchIsolatedElectron({
        name: 'multi-hub-create-task',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url: remoteHubUrl }],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', hub.token)

      // The remote project's rail tile proves the federated board landed — and
      // with it the project→hub ownership the create routes on.
      await expect(projectBlob(page, 'RE')).toBeVisible({ timeout: 30_000 })

      // Open the create-task dialog already aimed at the REMOTE project, exactly
      // as the sidebar "+" and a board column's add button do (they pass a draft
      // carrying the project id, which may belong to any hub in the union).
      await page.evaluate(
        (pid) =>
          (window as unknown as FederationWindow).__slayzone_dialogStore
            ?.getState()
            .openCreateTask({ projectId: pid }),
        remoteProjectId
      )
      await page.locator('input[name="title"]').fill(TITLE)
      await page.locator('button').filter({ hasText: 'Create + open' }).first().click()

      // (1) The row exists on the REMOTE hub.
      await expect
        .poll(
          () =>
            withHubClient(remoteHubUrl, async (c) => {
              const board = (await c.task.loadBoardData.query()) as {
                tasks: Array<{ title: string }>
              }
              return board.tasks.some((t) => t.title === TITLE)
            }),
          { timeout: 20_000, intervals: [500, 1_000] }
        )
        .toBe(true)

      // (2) …and never on the LOCAL hub, which has no such project. The window
      // client IS the local hub, so this is its raw DB truth.
      const localTitles = await page.evaluate(
        () =>
          window
            .getTrpcVanillaClient()
            .task.loadBoardData.query()
            .then((b: { tasks: Array<{ title: string }> }) =>
              b.tasks.map((t) => t.title)
            ) as Promise<string[]>
      )
      expect(localTitles).not.toContain(TITLE)

      // (3) "Create + open" opened the tab. Its detail only loads if the tab
      // resolved to the REMOTE hub — which requires the new id's hub to be known
      // BEFORE that hub's board reload lands (the create records it).
      await expect
        .poll(
          async () => {
            const inputs = await page.locator('input').all()
            for (const el of inputs) {
              const v = await el.inputValue().catch(() => '')
              if (v === TITLE) return true
            }
            return false
          },
          { timeout: 20_000, intervals: [500, 1_000] }
        )
        .toBe(true)
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base('Hubs settings lists both hubs; new-project picker routes to the chosen hub', async () => {
    base.setTimeout(180_000)

    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remoteHubUrl = hub.url
      hubComputer = await attachDefaultComputer(hub, secondStore)

      launched = await launchIsolatedElectron({
        name: 'multi-hub-settings',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'Hub B', url: remoteHubUrl }],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', hub.token)

      // Open Settings → click the Hubs nav item; assert both hub rows.
      await clickSettings(page)
      const dialog = page.getByTestId('settings-view').first()
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      await dialog.getByTestId('settings-nav-hubs').click()
      await expect(page.locator('[data-testid="hub-row-local"]')).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('[data-testid="hub-row-remote"]')).toBeVisible({ timeout: 10_000 })

      // The app's own computer joins every hub it lists, so Hub B ends up with two
      // usable computers: its own and this desktop's. Wait for both — with more than
      // one, the dialog asks which computer the project runs on.
      await expect
        .poll(
          () =>
            withHubClient(remoteHubUrl, async (c) => {
              const rows = (await c.computers.list.query()) as Array<{ usable: boolean }>
              return rows.filter((r) => r.usable).length
            }),
          { timeout: 60_000, intervals: [500, 1_000, 2_000] }
        )
        .toBe(2)

      // Close settings, then create a project targeting the REMOTE hub via the
      // dialog's hub picker, and assert it lands on the remote hub's DB.
      await page.keyboard.press('Escape')
      await page.evaluate(() =>
        (window as unknown as FederationWindow).__slayzone_dialogStore
          ?.getState()
          .openCreateProject()
      )
      await page.getByPlaceholder('Project name').fill('Routed-P')
      // Pick the remote hub in the picker (radix Select).
      await page.locator('[data-testid="create-project-hub"]').click()
      await page.getByRole('option', { name: /Hub B/ }).click()
      await page.locator('[data-testid="create-project-computer"]').click()
      await page.getByRole('option', { name: /e2e-remote-hub-computer/ }).click()
      await page.getByRole('button', { name: 'Create', exact: true }).click()

      await expect
        .poll(
          () =>
            withHubClient(remoteHubUrl, async (c) => {
              const ps = (await c.projects.list.query()) as Array<{ name: string }>
              return ps.some((p) => p.name === 'Routed-P')
            }),
          { timeout: 20_000, intervals: [500, 1_000] }
        )
        .toBe(true)

      // And NOT on the local hub.
      const onLocal = await page.evaluate(
        () =>
          window
            .getTrpcVanillaClient()
            .projects.list.query()
            .then((ps: Array<{ name: string }>) =>
              ps.some((p) => p.name === 'Routed-P')
            ) as Promise<boolean>
      )
      expect(onLocal).toBe(false)
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base(
    "a hub's Settings page edits that hub; personal settings stay on the default hub",
    async () => {
      base.setTimeout(180_000)

      const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-settings-hub-'))
      let hub: SecondHub | null = null
      let hubComputer: HubComputer | null = null
      let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
      try {
        hub = await spawnSecondHub(secondStore)
        await waitForHubHealth(hub.port)
        const remoteHubUrl = hub.url
        hubComputer = await attachDefaultComputer(hub, secondStore)

        launched = await launchIsolatedElectron({
          name: 'multi-hub-settings-picker',
          seedUserData: (userDataDir) => {
            fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
            fs.writeFileSync(
              bootConfigPath(userDataDir),
              JSON.stringify({
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'Hub B', url: remoteHubUrl }],
                default_hub_id: 'local'
              })
            )
          },
          extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
        })
        const page = launched.page
        await page.waitForSelector('#root', { timeout: 20_000 })
        await authorizeHubInApp(page, 'remote-b', hub.token)

        const remoteSetting = (key: string) =>
          withHubClient(
            remoteHubUrl,
            (c) => c.settings.get.query({ key }) as Promise<string | null>
          )
        const localSetting = (key: string) =>
          page.evaluate(
            (k) =>
              window.getTrpcVanillaClient().settings.get.query({ key: k }) as Promise<
                string | null
              >,
            key
          )

        await clickSettings(page)
        const dialog = page.getByTestId('settings-view').first()
        await expect(dialog).toBeVisible({ timeout: 10_000 })

        // Hub B's own page (nav: each hub, then its projects).
        const hubB = dialog.locator(
          '[data-testid="settings-nav-hub-group"][data-hub-id="remote-b"]'
        )
        await hubB.getByTestId('settings-nav-hub').click()
        await expect(dialog.getByTestId('settings-hub-page')).toContainText('Hub B')

        // Worktrees: edit the base path → lands on Hub B only.
        await dialog.getByTestId('hub-tab-worktrees').click()
        const basePath = dialog.getByPlaceholder('../{project-folder-name}-workspaces')
        await basePath.fill('../remote-wt')
        await basePath.blur()
        await expect
          .poll(() => remoteSetting('worktree_base_path'), { timeout: 15_000 })
          .toBe('../remote-wt')
        expect(await localSetting('worktree_base_path')).not.toBe('../remote-wt')

        // Agents: startup mode (hub-wide) → Hub B.
        await dialog.getByTestId('hub-tab-agents').click()
        await dialog.getByTestId('agent-startup-mode').click()
        await page.getByRole('option', { name: 'Manual', exact: true }).click()
        await expect
          .poll(() => remoteSetting('terminal_agent_startup'), { timeout: 15_000 })
          .toBe('manual')
        expect(await localSetting('terminal_agent_startup')).not.toBe('manual')

        // Scrollback is this client's own UI: Preferences → Panels → Agent, default hub.
        await dialog.getByTestId('settings-nav-panels').click()
        await dialog.locator('.space-y-2 > *').filter({ hasText: 'Agent' }).first().click()
        const scrollback = dialog
          .getByText('Scrollback', { exact: true })
          .locator('xpath=..')
          .locator('input')
        await scrollback.fill('4321')
        await scrollback.blur()
        await expect
          .poll(() => localSetting('terminal_scrollback'), { timeout: 15_000 })
          .toBe('4321')
        expect(await remoteSetting('terminal_scrollback')).not.toBe('4321')
      } finally {
        if (launched) await launched.close()
        if (hubComputer) await hubComputer.stop()
        if (hub) await hub.stop()
        fs.rmSync(secondStore, { recursive: true, force: true })
      }
    }
  )

  base("create dialog lists the chosen hub's computers and browses their disk", async () => {
    base.setTimeout(240_000)

    // Computers and folders belong to a hub. Picking a remote hub in the create dialog
    // must list THAT hub's computers and browse THAT computer's disk, not the local hub's.
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let setup: TwoComputerHub | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      setup = await spawnHubWithTwoComputers(secondStore)
      const { hub, rootB } = setup
      const remoteHubUrl = hub.url
      const computerB = setup.computers[1]!

      launched = await launchIsolatedElectron({
        name: 'multi-hub-create-placement',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), {
            recursive: true
          })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [
                  {
                    id: 'remote-b',
                    kind: 'remote',
                    label: 'Hub B',
                    url: remoteHubUrl
                  }
                ],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', hub.token)

      await page.evaluate(() =>
        (window as unknown as FederationWindow).__slayzone_dialogStore
          ?.getState()
          .openCreateProject()
      )
      await page.getByPlaceholder('Project name').fill('Placed-P')
      await page.locator('[data-testid="create-project-hub"]').click()
      await page.getByRole('option', { name: /Hub B/ }).click()

      // Hub B's two computers, not the local hub's one.
      await page.locator('[data-testid="create-project-computer"]').click()
      await expect(page.getByRole('option', { name: /remote-a/ })).toBeVisible({ timeout: 15_000 })
      await page.getByRole('option', { name: /remote-b/ }).click()

      // The folder picker browses remote-b's disk.
      await page.getByRole('button', { name: 'Browse folder' }).click()
      const picker = page.locator('[data-testid="workspace-dir-picker"]')
      await expect(picker.locator('[data-testid="workspace-dir-picker-path"]')).toHaveValue(rootB, {
        timeout: 15_000
      })
      await picker
        .locator('[data-testid="workspace-dir-entry"]')
        .filter({ hasText: 'repo-b' })
        .click()
      await expect(picker.locator('[data-testid="workspace-dir-picker-path"]')).toHaveValue(
        path.join(rootB, 'repo-b')
      )
      await picker.locator('[data-testid="workspace-dir-picker-select"]').click()
      await page.getByRole('button', { name: 'Create', exact: true }).click()

      // The project lives on Hub B with its folder recorded on remote-b.
      await expect
        .poll(
          () =>
            withHubClient(remoteHubUrl, async (c) => {
              const ps = (await c.projects.list.query()) as Array<{
                name: string
                default_computer_id?: string | null
                placements?: Array<{ computer_id: string; path: string }>
              }>
              const p = ps.find((x) => x.name === 'Placed-P')
              if (!p) return null
              return {
                computer: p.default_computer_id,
                path: p.placements?.find((pl) => pl.computer_id === computerB.computerId)?.path
              }
            }),
          { timeout: 20_000, intervals: [500, 1_000] }
        )
        .toEqual({
          computer: computerB.computerId,
          path: fs.realpathSync(path.join(rootB, 'repo-b'))
        })
    } finally {
      if (launched) await launched.close()
      if (setup) await setup.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base('slay projects create/update --computer place the folder on that computer', async () => {
    base.setTimeout(180_000)

    // The CLI talks to the remote hub directly. A folder named with --computer is on
    // THAT computer: never resolved or created on this machine, recorded there.
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let setup: TwoComputerHub | null = null
    try {
      setup = await spawnHubWithTwoComputers(secondStore)
      const { hub, rootA, rootB } = setup
      const [computerA, computerB] = setup.computers as [HubComputer, HubComputer]
      const env: Record<string, string> = {}
      for (const [k, v] of Object.entries(process.env)) {
        // No task, app or Electron context leaks in: only the hub named below.
        if (v === undefined || /^(ELECTRON_|SLAYZONE_)/.test(k)) continue
        env[k] = v
      }
      env.SLAYZONE_HUB_ADDRESS = new URL(hub.url).host
      env.SLAYZONE_HUB_TOKEN = hub.token
      const slay = (...args: string[]) =>
        spawnSync('node', [SLAY_JS, ...args], {
          env,
          encoding: 'utf8',
          cwd: secondStore
        })
      const projectOnHub = (name: string) =>
        withHubClient(hub.url, async (c) => {
          const ps = (await c.projects.list.query()) as Array<{
            name: string
            default_computer_id?: string | null
            placements?: Array<{
              computer_id: string
              path: string
              status: string
            }>
          }>
          return ps.find((x) => x.name === name) ?? null
        })

      // create --computer: default computer + folder on it.
      const repoB = fs.realpathSync(path.join(rootB, 'repo-b'))
      const created = slay(
        'projects',
        'create',
        'CliPlaced',
        '--computer',
        'remote-b',
        '--path',
        repoB,
        '--json'
      )
      expect(created.status, created.stderr).toBe(0)
      expect(JSON.parse(created.stdout)).toMatchObject({
        computer_id: computerB.computerId,
        path: repoB
      })
      const placed = await projectOnHub('CliPlaced')
      expect(placed?.default_computer_id).toBe(computerB.computerId)
      expect(placed?.placements).toContainEqual(
        expect.objectContaining({
          computer_id: computerB.computerId,
          path: repoB,
          status: 'ready'
        })
      )

      // A folder the computer lacks: the project exists, nothing is created here, the CLI says so.
      const absent = path.join(rootA, 'not-there')
      const missing = slay(
        'projects',
        'create',
        'CliMissing',
        '--computer',
        'remote-a',
        '--path',
        absent
      )
      expect(missing.status, missing.stderr).toBe(0)
      expect(missing.stderr).toContain('Folder not found on "remote-a"')
      expect(fs.existsSync(absent)).toBe(false)

      // A relative path cannot be resolved for another machine.
      const relative = slay(
        'projects',
        'create',
        'CliRelative',
        '--computer',
        'remote-a',
        '--path',
        'sub/dir'
      )
      expect(relative.status).not.toBe(0)
      expect(relative.stderr).toContain('--path must be absolute')
      expect(fs.existsSync(path.join(secondStore, 'sub'))).toBe(false)
      expect(await projectOnHub('CliRelative')).toBeNull()

      // An unknown computer lists the hub's computers.
      const unknown = slay('projects', 'create', 'CliUnknown', '--computer', 'nope')
      expect(unknown.status).not.toBe(0)
      expect(unknown.stderr).toContain('No computer matching "nope"')
      expect(unknown.stderr).toContain('remote-a')

      // update --computer: moves the project, --path is its folder there.
      const realA = fs.realpathSync(rootA)
      const moved = slay(
        'projects',
        'update',
        'CliPlaced',
        '--computer',
        'remote-a',
        '--path',
        realA
      )
      expect(moved.status, moved.stderr).toBe(0)
      const after = await projectOnHub('CliPlaced')
      expect(after?.default_computer_id).toBe(computerA.computerId)
      expect(after?.placements).toContainEqual(
        expect.objectContaining({
          computer_id: computerA.computerId,
          path: realA,
          status: 'ready'
        })
      )

      // list names the computer.
      const listed = slay('projects', 'list')
      expect(listed.status, listed.stderr).toBe(0)
      expect(listed.stdout.split('\n').find((l) => l.includes('CliPlaced'))).toContain('remote-a')
    } finally {
      if (setup) await setup.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base('Settings nests computers per hub and mints on the hub they sit under', async () => {
    base.setTimeout(180_000)

    // A computer belongs to exactly ONE hub, and which hub is decided when the token is
    // MINTED (it embeds that hub's dial url). Listing computers
    // inside their hub makes the enrollment control's POSITION the hub choice, so a
    // federated client can enroll against a remote hub with no picker to get wrong —
    // which is what this asserts end-to-end.
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remotePort = hub.port
      const remoteHubUrl = hub.url

      launched = await launchIsolatedElectron({
        name: 'multi-hub-computers',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              {
                server_mode: 'local',
                multi_hub: true,
                hubs: [{ id: 'remote-b', kind: 'remote', label: 'Hub B', url: remoteHubUrl }],
                default_hub_id: 'local'
              },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      await authorizeHubInApp(page, 'remote-b', hub.token)

      await clickSettings(page)
      const dialog = page.getByTestId('settings-view').first()
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      await dialog.getByTestId('settings-nav-hubs').click()

      // Computers are listed INSIDE their hub — one block per connected hub, since a
      // computer belongs to exactly one. Both hubs are connected here.
      await expect(page.locator('[data-testid="computers-table"]')).toHaveCount(2, {
        timeout: 10_000
      })

      // Enrolling from within Hub B's group IS the hub choice — there is no picker
      // to get wrong. That absence is the federated affordance under test.
      const remoteGroup = page.locator('[data-testid="hub-group-remote-b"]')
      await expect(remoteGroup).toBeVisible({ timeout: 10_000 })
      await remoteGroup.locator('[data-testid="computer-add-open"]').click()
      await expect(page.locator('[data-testid="computer-add-hub"]')).toHaveCount(0)
      // Hub B requires sign-in: a named user owns the computer (blank = the signed-in
      // caller; naming someone else is an admin's, T-20).
      await remoteGroup.locator('[data-testid="computer-enroll-for"]').fill(hub.email)
      await remoteGroup.locator('[data-testid="computer-add"]').click()

      // The dialog must name the hub the token belongs to: with several connected, a
      // token pasted onto the wrong machine is indistinguishable from a broken one.
      const mintedHub = page.locator('[data-testid="computer-minted-hub"]')
      await expect(mintedHub).toBeVisible({ timeout: 20_000 })
      await expect(mintedHub).toContainText('Hub B')
      // The dial target must be the REMOTE hub's own port — the proof the mint was
      // routed rather than served by the default hub.
      await expect(mintedHub).toContainText(`:${remotePort}/computers`)

      // A mint creates a join_tokens row, NOT a computer row, so the remote hub's
      // computer list is still empty — assert the token instead, via the hub that
      // issued it.
      const tokenText = await page.locator('[data-testid="computer-minted-token"] code').innerText()
      expect(tokenText.startsWith('szjt1.')).toBe(true)
      const payload = JSON.parse(
        Buffer.from(tokenText.slice('szjt1.'.length), 'base64url').toString('utf8')
      ) as { hubUrl: string }
      expect(payload.hubUrl).toBe(`ws://127.0.0.1:${remotePort}/computers`)
    } finally {
      if (launched) await launched.close()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })

  base(
    'a remote-hub task PTY spawns on the remote hub and streams output back (Phase 4)',
    async () => {
      base.setTimeout(180_000)

      const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
      let hub: SecondHub | null = null
      let hubComputer: HubComputer | null = null
      let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
      try {
        hub = await spawnSecondHub(secondStore)
        await waitForHubHealth(hub.port)
        const remoteHubUrl = hub.url

        // Here the computer is not just the create-guard's precondition (see
        // `attachDefaultComputer`) but the subject: terminals run ONLY on
        // computers, so this is what makes the assertion below meaningful — the
        // PTY genuinely runs on the remote hub's machine rather than inside the
        // hub process itself. The jail admits the pty cwd used below.
        hubComputer = await attachDefaultComputer(hub, secondStore)

        // Remote hub: create a project (a real dir inside the computer's jail, outside
        // the hub's own state dir) + a task to run a terminal in.
        const workDir = path.join(secondStore, 'work')
        fs.mkdirSync(workDir)
        const { remoteTaskId } = await withHubClient(remoteHubUrl, async (c) => {
          const project = (await c.projects.create.mutate({
            name: 'Remote-Term',
            color: '#22c55e',
            path: workDir
          })) as { id: string }
          const task = (await c.task.create.mutate({
            projectId: project.id,
            title: 'remote term task',
            status: 'in_progress'
          })) as { id: string }
          return { remoteTaskId: task.id }
        })

        launched = await launchIsolatedElectron({
          name: 'multi-hub-pty',
          seedUserData: (userDataDir) => {
            fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
            fs.writeFileSync(
              bootConfigPath(userDataDir),
              JSON.stringify(
                {
                  server_mode: 'local',
                  multi_hub: true,
                  hubs: [{ id: 'remote-b', kind: 'remote', label: 'B', url: remoteHubUrl }],
                  default_hub_id: 'local'
                },
                null,
                2
              )
            )
          },
          extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
        })

        const page = launched.page
        await page.waitForSelector('#root', { timeout: 20_000 })
        await authorizeHubInApp(page, 'remote-b', hub.token)

        // Spawn a raw-shell PTY for the remote task via the app's federated client
        // registry (the remote hub's client), then drive a command and assert the
        // output streams back — proving the per-hub PtyEventStreams fans onData from
        // the REMOTE hub. sessionId matches the app's convention `${taskId}:${taskId}`.
        const sessionId = `${remoteTaskId}:${remoteTaskId}`
        const marker = `MULTIHUB_PTY_OK_${remoteTaskId.slice(0, 8)}`

        // Create on the remote hub directly (deterministic — no UI timing), then
        // assert the app observes its live output through the federated stream.
        await withHubClient(remoteHubUrl, (c) =>
          c.pty.create.mutate({ sessionId, cwd: workDir, mode: 'terminal' })
        )
        await expect
          .poll(() => withHubClient(remoteHubUrl, (c) => c.pty.exists.query({ sessionId })), {
            timeout: 30_000,
            intervals: [500, 1_000]
          })
          .toBe(true)

        // Drive a command on the remote hub's pty and confirm its stdout came back
        // (proof the pty runs on the remote hub + streams round-trip).
        await expect
          .poll(
            async () => {
              await withHubClient(remoteHubUrl, (c) =>
                c.pty.write.mutate({ sessionId, data: `echo ${marker}\r` })
              )
              const buffer = await withHubClient(remoteHubUrl, (c) =>
                c.pty.getBuffer.query({ sessionId })
              )
              return bufferHasCommandOutput((buffer as string) ?? '', marker)
            },
            { timeout: 45_000, intervals: [1_000, 1_500, 2_000] }
          )
          .toBe(true)

        // And the APP's federated terminal-state store sees this remote session as
        // ALIVE (running/idle), not the 'starting' default — proving the per-hub
        // PtyEventStreams + cross-hub reconcile surface remote liveness. Nudge a
        // reconcile via window focus, then poll the store.
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect
          .poll(
            () =>
              page.evaluate((sid) => {
                const store = (
                  window as unknown as {
                    __slayzone_terminalStateStore?: {
                      getState: () => { getSessionState?: (id: string) => string }
                    }
                  }
                ).__slayzone_terminalStateStore
                if (!store?.getState().getSessionState) return null
                return store.getState().getSessionState!(sid)
              }, sessionId),
            { timeout: 30_000, intervals: [1_000, 2_000] }
          )
          .toMatch(/running|idle/)
      } finally {
        if (launched) await launched.close()
        // Computer before hub: it re-dials on disconnect, so killing the hub first
        // leaves it reconnecting against a dead port for the whole teardown.
        if (hubComputer) await hubComputer.stop()
        if (hub) await hub.stop()
        fs.rmSync(secondStore, { recursive: true, force: true })
      }
    }
  )

  base('adding a hub via Settings goes live after one window reload', async () => {
    base.setTimeout(180_000)

    // Boots SINGLE-hub (no remotes in boot-config, mirroring a user who has
    // never touched multi-hub federation) — the app-level "add a hub" flow is
    // the whole point of this test, not just the settings-tab UI in isolation.
    const secondStore = fs.mkdtempSync(path.join(APP_DIR, 'e2e-second-hub-'))
    let hub: SecondHub | null = null
    let hubComputer: HubComputer | null = null
    let launched: Awaited<ReturnType<typeof launchIsolatedElectron>> | null = null
    try {
      hub = await spawnSecondHub(secondStore)
      await waitForHubHealth(hub.port)
      const remoteHubUrl = hub.url
      // #161: dial the hub as `localhost`, NOT `127.0.0.1` — the local hub's
      // `ws://127.0.0.1:*` CSP entry would otherwise mask a remote hub's origin
      // missing from connect-src (a real remote hub never shares that origin).
      const addedHubUrl = remoteHubUrl.replace('ws://127.0.0.1:', 'ws://localhost:')
      hubComputer = await attachDefaultComputer(hub, secondStore)

      // Seed a project on the hub-to-be-added BEFORE it's added — proves the
      // rail picks up pre-existing remote data on first live connect, not just
      // data created after.
      await withHubClient(remoteHubUrl, (c) =>
        c.projects.create.mutate({ name: 'LiveAdd-P', color: '#f97316' })
      )

      launched = await launchIsolatedElectron({
        name: 'multi-hub-live-add',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify(
              { server_mode: 'local', multi_hub: false, hubs: [], default_hub_id: 'local' },
              null,
              2
            )
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })

      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })

      // Before adding: the rail has no way to see the remote hub's project.
      await expect(projectBlob(page, 'LI')).not.toBeVisible({ timeout: 2_000 })

      await clickSettings(page)
      const dialog = page.getByTestId('settings-view').first()
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      await dialog.getByTestId('settings-nav-hubs').click()

      await page.locator('[data-testid="hub-add-open"]').click()
      await page.locator('[data-testid="hub-add-url"]').fill(addedHubUrl)
      await page.locator('[data-testid="hub-probe"]').click()
      await expect(page.locator('[data-testid="hub-probe-result"]')).toContainText('reachable', {
        timeout: 10_000
      })
      await page.locator('[data-testid="hub-add"]').click()

      // A pure add reloads the window (no app relaunch): the renderer CSP is
      // fixed per document load, so only a fresh load can admit the new hub's
      // origin. The app then reopens the hub's page in Settings to sign in.
      await Promise.all([
        page.waitForEvent('framenavigated', { timeout: 15_000 }),
        page.locator('[data-testid="hubs-save-relaunch"]').click()
      ])
      await page.waitForSelector('#root', { timeout: 20_000 })
      await expect(page.getByTestId('settings-view').first()).toBeVisible({
        timeout: 15_000
      })

      // The hub is standalone, so it gates every request on a signed-in account.
      // Signing in HERE — through the product's own dialog, not a seeded token —
      // pushes the fresh token into the hub registry, and this hub's WS client
      // has not been created yet, so it opens authed on the first federated fetch.
      await page.locator('[data-testid="hub-signin-open"]').first().click()
      await expect(page.locator('[data-testid="hub-signin-dialog"]')).toBeVisible({
        timeout: 10_000
      })
      await page.locator('[data-testid="hub-signin-email"]').fill(hub.email)
      await page.locator('[data-testid="hub-signin-password"]').fill(hub.password)
      await page.locator('[data-testid="hub-signin"]').click()
      await expect(page.locator('[data-testid="hub-signin-result"]')).toContainText('signed in', {
        timeout: 15_000
      })
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')

      // The remote hub's project appears in the rail — its origin is in the
      // reloaded document's connect-src (blocked before #161's fix).
      await expect(projectBlob(page, 'LI')).toBeVisible({ timeout: 20_000 })
    } finally {
      if (launched) await launched.close()
      if (hubComputer) await hubComputer.stop()
      if (hub) await hub.stop()
      fs.rmSync(secondStore, { recursive: true, force: true })
    }
  })
})

/** True when `marker` appears on a line that is NOT the `echo <marker>` command
 *  echo — i.e. the command's actual stdout streamed back. */
function bufferHasCommandOutput(buffer: string, marker: string): boolean {
  const lines = buffer.split(/\r?\n/)
  return lines.some((line) => line.includes(marker) && !line.includes(`echo ${marker}`))
}

/** Structural stand-in for the tRPC proxy client. These specs drive a SECOND hub
 *  over a raw socket and cast every result at its own call site, so binding the
 *  real `AppRouter` here would only couple the e2e build to the router's shape.
 *
 *  Both halves are `interface`, not `type`: an interface is resolved lazily, so the
 *  self-reference in the index signature still resolves for the call sites ABOVE
 *  this declaration. As a circular type alias it collapsed to `HubProcedure` there,
 *  and every `c.<router>.<proc>` in the file reported TS2339. */
interface HubProcedure {
  query: (input?: unknown) => Promise<unknown>
  mutate: (input?: unknown) => Promise<unknown>
}
interface HubClient {
  [key: string]: HubClient & HubProcedure
}

/**
 * Run `fn` with a raw tRPC WS client to a hub, closing the socket after.
 *
 * Sends the hub's registered bearer as `connectionParams` — the same channel the
 * app's own client uses. Unregistered urls (the supervised local hub) send no
 * params frame, which is byte-identical to the untokened path.
 */
async function withHubClient<T>(url: string, fn: (client: HubClient) => Promise<T>): Promise<T> {
  const { createTRPCClient, createWSClient, wsLink } = await import('@trpc/client')
  const superjson = (await import('superjson')).default
  const token = hubTokens.get(url)
  const ws = createWSClient({
    url,
    ...(token ? { connectionParams: async () => ({ token }) } : {})
  })
  const client = createTRPCClient<AnyTRPCRouter>({
    links: [wsLink({ client: ws, transformer: superjson })]
  }) as unknown as HubClient
  try {
    return await fn(client)
  } finally {
    ws.close()
  }
}
