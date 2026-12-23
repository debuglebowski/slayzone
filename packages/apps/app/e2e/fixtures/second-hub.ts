/**
 * A second, standalone hub for e2e specs that need a REMOTE hub beside the app's own:
 * the hub bin run unsupervised on its own loopback port and store, with login on and
 * its bootstrap owner as the caller's credential. Plus the two things a spec does with
 * it: a raw tRPC client, and handing the running app a bearer for it.
 *
 * `112-multi-hub-federation.spec.ts` carries its own copies of these (older, and with
 * more helpers around them); this module is what new specs import.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import type { AnyTRPCRouter } from '@trpc/server'
import { E2E_OWNER_ENV, isPidAlive, sessionHostPidsForRoot } from './stale-processes'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
export const APP_DIR = path.resolve(__dirname, '..', '..')
const HUB_BIN = path.resolve(APP_DIR, '..', 'hub', 'dist', 'bin.cjs')

export interface SecondHub {
  proc: ChildProcess
  port: number
  /** Its client url, `ws://127.0.0.1:<port>/trpc`. */
  url: string
  /** Bootstrap-owner bearer (an admin). */
  token: string
  email: string
  stop: () => Promise<void>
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

async function readOwner(
  hubRoot: string,
  timeoutMs = 30_000
): Promise<{ token: string; email: string }> {
  const file = path.join(hubRoot, 'hub.owner.json')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { token?: string; email?: string }
      if (parsed.token && parsed.email) return { token: parsed.token, email: parsed.email }
    } catch {
      /* not written yet */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`hub owner file not usable within ${timeoutMs}ms: ${file}`)
}

/**
 * Spawn a standalone hub on a free loopback port, state under `<storeDir>/hub`.
 * `login: false` runs it without sign-in (a loopback hub; `token` is then empty).
 */
export async function spawnSecondHub(
  storeDir: string,
  opts: { login?: boolean } = {}
): Promise<SecondHub> {
  const login = opts.login !== false
  if (!fs.existsSync(HUB_BIN)) throw new Error(`hub bin missing: ${HUB_BIN} (run pnpm build)`)
  const hubRoot = path.join(storeDir, 'hub')
  fs.mkdirSync(hubRoot, { recursive: true })
  const port = await freePort()
  const electronPath = require('electron') as unknown as string
  // Strip inherited SLAYZONE_*/ELECTRON_*: run from a SlayZone terminal, the parent's
  // SLAYZONE_ROOT would point this hub at the real dev install.
  const cleanEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v == null || /^(ELECTRON_|SLAYZONE_)/.test(k)) continue
    cleanEnv[k] = v
  }
  const proc = spawn(electronPath, [HUB_BIN], {
    env: {
      ...cleanEnv,
      ELECTRON_RUN_AS_NODE: '1',
      SLAYZONE_HUB_LISTEN_ADDRESS: `127.0.0.1:${port}`,
      SLAYZONE_HUB_REQUIRE_LOGIN: login ? '1' : '0',
      SLAYZONE_ROOT: hubRoot,
      // The hub's test-only chat seams (seed / read a conversation) answer only under it.
      PLAYWRIGHT: '1',
      [E2E_OWNER_ENV]: String(process.pid)
    },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  proc.stdout?.on('data', () => undefined)
  proc.stderr?.on('data', () => undefined)
  const owner = login ? await readOwner(hubRoot) : { token: '', email: '' }
  return {
    proc,
    port,
    url: `ws://127.0.0.1:${port}/trpc`,
    token: owner.token,
    email: owner.email,
    stop: () =>
      new Promise<void>((resolve) => {
        if (proc.exitCode !== null || proc.signalCode !== null) return resolve()
        const t = setTimeout(() => proc.kill('SIGKILL'), 3_000)
        proc.once('exit', () => {
          clearTimeout(t)
          resolve()
        })
        proc.kill('SIGTERM')
      })
  }
}

/** Poll GET /health until the hub answers `{ ok: true }`. */
export async function waitForHubHealth(port: number, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`)
      if (res.ok && ((await res.json()) as { ok?: boolean }).ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`second hub /health not ready on :${port} within ${timeoutMs}ms`)
}

/** Untyped proxy over a hub's appRouter, for the few procedures a spec calls. */
export type HubClient = Record<
  string,
  Record<
    string,
    { query: (input?: unknown) => Promise<unknown>; mutate: (input?: unknown) => Promise<unknown> }
  >
>

/** Run `fn` with a raw tRPC ws client to `hub`, as its owner, closing it after. */
export async function withHubClient<T>(
  hub: SecondHub,
  fn: (client: HubClient) => Promise<T>
): Promise<T> {
  const { createTRPCClient, createWSClient, wsLink } = await import('@trpc/client')
  const superjson = (await import('superjson')).default
  const ws = createWSClient({ url: hub.url, connectionParams: async () => ({ token: hub.token }) })
  const client = createTRPCClient<AnyTRPCRouter>({
    links: [wsLink({ client: ws, transformer: superjson })]
  }) as unknown as HubClient
  try {
    return await fn(client)
  } finally {
    ws.close()
  }
}

/**
 * Give the running app a bearer for a remote hub, the way a Settings sign-in does
 * (`app:set-hub-token` → safeStorage), then reload so the renderer's per-hub client
 * reconnects with it.
 */
export async function authorizeHubInApp(page: Page, hubId: string, token: string): Promise<void> {
  const ok = await page.evaluate(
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
      await api.app.setHubToken({ hubId, token })
      return (await api.app.getHubTokens())[hubId] === token
    },
    { hubId, token }
  )
  if (!ok) throw new Error(`could not store hub token for ${hubId}`)
  await page.reload()
  await page.waitForSelector('#root', { timeout: 30_000 })
}

const COMPUTER_BIN = path.resolve(APP_DIR, '..', 'computer', 'dist', 'bin.cjs')

/**
 * Stop the detached session host (launcher + host) of a computer root: SIGTERM, then
 * SIGKILL whatever is still alive after 3s, then wait until every one is gone.
 */
export async function stopSessionHosts(root: string): Promise<void> {
  const pids = sessionHostPidsForRoot(root)
  if (pids.length === 0) return
  const signal = (sig: NodeJS.Signals) => {
    for (const pid of pids) {
      try {
        process.kill(pid, sig)
      } catch {
        /* already gone */
      }
    }
  }
  signal('SIGTERM')
  const deadline = Date.now() + 6_000
  let killed = false
  while (pids.some(isPidAlive)) {
    if (!killed && Date.now() > deadline - 3_000) {
      signal('SIGKILL')
      killed = true
    }
    if (Date.now() > deadline)
      throw new Error(`session host for ${root} still alive: ${pids.filter(isPidAlive).join(', ')}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** A real computer enrolled with a hub (not the app's own), and how to stop it. */
export interface HubComputer {
  proc: ChildProcess
  computerId: string
  stop: () => Promise<void>
}

/**
 * Enroll and spawn a computer against `hub`, jailed to `allowedRoot`, and wait until the
 * hub reports it usable. Where a project's folder lands decides which computer runs its
 * tasks, so give each computer its own root. The computer runs the chat test seams
 * (`PLAYWRIGHT=1`), like the app's own.
 */
export async function attachComputerToHub(
  hub: SecondHub,
  opts: {
    storeDir: string
    name: string
    allowedRoot: string
    /** Test-owned transport relay; enrollment and every RPC still reach the real hub. */
    routeHub?: (url: string) => string
    extraEnv?: (rootDir: string) => Record<string, string>
  }
): Promise<HubComputer> {
  if (!fs.existsSync(COMPUTER_BIN))
    throw new Error(`computer bin missing: ${COMPUTER_BIN} (run pnpm build)`)
  const minted = (await withHubClient(hub, (c) =>
    c.computers.mintJoinToken.mutate({ label: opts.name, forUser: hub.email })
  )) as { token: string }
  const payload = JSON.parse(
    Buffer.from(minted.token.slice(minted.token.indexOf('.') + 1), 'base64url').toString('utf8')
  ) as { hubUrl: string }
  const rootDir = path.join(opts.storeDir, `${opts.name}-root`)
  fs.mkdirSync(rootDir, { recursive: true })
  fs.mkdirSync(opts.allowedRoot, { recursive: true })
  fs.writeFileSync(
    path.join(rootDir, 'computer.config.json'),
    JSON.stringify({ computerName: opts.name, allowedRoots: [opts.allowedRoot] })
  )
  const cleanEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v == null || /^(ELECTRON_|SLAYZONE_)/.test(k)) continue
    cleanEnv[k] = v
  }
  const proc = spawn(require('electron') as unknown as string, [COMPUTER_BIN], {
    env: {
      ...cleanEnv,
      ELECTRON_RUN_AS_NODE: '1',
      PLAYWRIGHT: '1',
      [E2E_OWNER_ENV]: String(process.pid),
      SLAYZONE_SUPERVISED: '',
      SLAYZONE_ROOT: rootDir,
      SLAYZONE_HUB_ADDRESS: new URL(opts.routeHub?.(payload.hubUrl) ?? payload.hubUrl).host,
      SLAYZONE_HUB_JOIN_TOKEN: minted.token,
      SLAYZONE_COMPUTER_CREDENTIALS_DIR: path.join(opts.storeDir, `${opts.name}-creds`),
      ...opts.extraEnv?.(rootDir)
    },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  // Read (a full pipe blocks the computer), its last output kept for the failure below.
  let output = ''
  const keep = (chunk: Buffer) => (output = (output + chunk.toString('utf8')).slice(-4_000))
  proc.stdout?.on('data', keep)
  proc.stderr?.on('data', keep)
  const stopComputer = () =>
    new Promise<void>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return resolve()
      const t = setTimeout(() => proc.kill('SIGKILL'), 3_000)
      proc.once('exit', () => {
        clearTimeout(t)
        resolve()
      })
      proc.kill('SIGTERM')
    })
  // Stopped = the computer AND its detached session host are gone, so the caller can
  // delete the store without racing the host's last log writes.
  const stop = async () => {
    await stopComputer()
    await stopSessionHosts(rootDir)
  }
  // Usable = authenticated and heard from inside the heartbeat window.
  const deadline = Date.now() + 60_000
  for (;;) {
    const rows = (await withHubClient(hub, (c) => c.computers.list.query()).catch(
      () => []
    )) as Array<{
      id: string
      name: string
      usable: boolean
    }>
    const mine = rows.find((r) => r.usable && r.name === opts.name)
    if (mine) return { proc, computerId: mine.id, stop }
    if (Date.now() > deadline) {
      const seen = rows.find((r) => r.name === opts.name)
      const state = [
        `exit ${proc.exitCode ?? proc.signalCode ?? 'none'}`,
        `hub row ${seen ? JSON.stringify(seen) : 'none'}`
      ].join(', ')
      await stop()
      throw new Error(
        `computer ${opts.name} not usable on the hub within 60s (${state})\n${output}`
      )
    }
    await new Promise((r) => setTimeout(r, 500))
  }
}
