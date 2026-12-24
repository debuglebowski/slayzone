import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import { chromium, test, expect, type Browser } from '@playwright/test'
import { E2E_OWNER_ENV } from '../fixtures/stale-processes'

/**
 * The hub's own task open/close requests reach the REAL web shell, as they reach the
 * desktop (`HubTaskEvents`): `slay tasks open` opens the task's tab, marking it done
 * closes it, archiving it closes it. The web shell once listened to none of them.
 *
 * Hermetic: every off-origin request is aborted; the hub has no computer.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const HUB_DIR = path.resolve(__dirname, '..', '..', '..', 'hub')
const HUB_BIN = path.join(HUB_DIR, 'dist', 'bin.cjs')
const WEB_INDEX = path.join(HUB_DIR, 'dist', 'web', 'index.html')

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

function scrubbedEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v == null) continue
    if (/^(ELECTRON_|SLAYZONE_)/.test(k)) continue
    out[k] = v
  }
  return out
}

async function until<T>(fn: () => Promise<T | null> | T | null, label: string): Promise<T> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const v = await fn()
      if (v != null) return v
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`timed out waiting for ${label}`)
}

interface Hub {
  base: string
  /** Temp dir holding this hub's state (`hub/`). */
  scratch: string
  root: string
  stop: () => Promise<void>
}

async function spawnHub(): Promise<Hub> {
  if (!fs.existsSync(HUB_BIN) || !fs.existsSync(WEB_INDEX)) {
    throw new Error(`hub or web shell not built (${HUB_BIN}, ${WEB_INDEX}): run pnpm build`)
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'slz-web-shell-task-events-'))
  const root = path.join(scratch, 'hub')
  fs.mkdirSync(root)
  const port = await freePort()
  const proc: ChildProcess = spawn(require('electron') as unknown as string, [HUB_BIN], {
    env: {
      ...scrubbedEnv(),
      ELECTRON_RUN_AS_NODE: '1',
      PLAYWRIGHT: '1',
      [E2E_OWNER_ENV]: String(process.pid),
      SLAYZONE_ROOT: root,
      SLAYZONE_HUB_LISTEN_ADDRESS: `127.0.0.1:${port}`,
      SLAYZONE_HUB_REQUIRE_LOGIN: '0'
    },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  proc.stdout?.on('data', () => undefined)
  proc.stderr?.on('data', () => undefined)
  const stop = (): Promise<void> =>
    new Promise<void>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return resolve()
      const t = setTimeout(() => proc.kill('SIGKILL'), 3_000)
      proc.once('exit', () => {
        clearTimeout(t)
        resolve()
      })
      proc.kill('SIGTERM')
    })
  const base = `http://127.0.0.1:${port}`
  try {
    await until(async () => ((await fetch(`${base}/health`)).ok ? true : null), 'hub /health')
    return { base, scratch, root, stop }
  } catch (err) {
    await stop()
    throw err
  }
}

async function post(hub: Hub, url: string, body: unknown = {}): Promise<{ data?: { id: string } }> {
  const r = await fetch(`${hub.base}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`)
  return (await r.json()) as { data?: { id: string } }
}

test.describe('web shell — the hub opens and closes task tabs', () => {
  let browser: Browser
  let hub: Hub
  let projectId = ''

  test.beforeAll(async () => {
    browser = await chromium.launch()
    hub = await spawnHub()
    await post(hub, '/api/dev/sql', {
      sql: 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
      params: ['onboarding_completed', 'true'],
      method: 'run'
    })
    projectId = (await post(hub, '/api/projects', { name: 'Events Project' })).data!.id
  })

  test.afterAll(async () => {
    await browser?.close()
    await hub?.stop()
    if (hub) fs.rmSync(hub.scratch, { recursive: true, force: true })
  })

  test('open opens the tab; Done and Archive close it', async () => {
    const context = await browser.newContext()
    await context.route(
      (url) => !url.href.startsWith(hub.base),
      (route) => void route.abort()
    )
    const page = await context.newPage()
    await page.goto(`${hub.base}/`)
    const hasTab = (taskId: string) =>
      page.evaluate(
        (id) =>
          (
            window as unknown as {
              __slayzone_tabStore?: {
                getState: () => { tabs: { type: string; taskId?: string }[] }
              }
            }
          ).__slayzone_tabStore
            ?.getState()
            .tabs.some((t) => t.type === 'task' && t.taskId === id) ?? null,
        taskId
      )
    await until(() => hasTab('none').then((v) => (v === null ? null : true)), 'tab store')

    for (const [title, close] of [
      ['Done me', (id: string) => post(hub, `/api/tasks/${id}/done`)],
      ['Archive me', (id: string) => post(hub, `/api/tasks/${id}/archive`)]
    ] as const) {
      const id = (await post(hub, '/api/tasks', { projectId, title })).data!.id
      // The hub's open request (`slay tasks open`), sent once the shell listens.
      await expect
        .poll(
          async () => {
            await post(hub, `/api/open-task/${id}?background=1`)
            return hasTab(id)
          },
          { timeout: 30_000 }
        )
        .toBe(true)
      await close(id)
      await expect.poll(() => hasTab(id), { timeout: 10_000 }).toBe(false)
    }

    await context.close()
  })
})
