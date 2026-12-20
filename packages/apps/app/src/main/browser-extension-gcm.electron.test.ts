/**
 * Native messaging errors and shimmed GCM APIs for Browser panel extensions in Electron
 * with the patched electron-chrome-extensions (patches/electron-chrome-extensions@4.10.0.patch).
 *
 * Electron has no Chromium GCM driver, so these namespaces were absent and an
 * extension that wires `chrome.gcm.onMessage` at startup (Superhuman Mail) died in
 * its service worker. The shim provides them: with no push backend they answer like
 * Chrome with GCM disabled; a backend passed as the `gcm` option serves them, and
 * `dispatchGcmMessage` wakes the worker with a push message.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/app/src/main/browser-extension-gcm.electron.test.ts
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'

const require = createRequire(import.meta.url)
const ELECTRON_BIN = require('electron') as unknown as string
const ECE_PATH = require.resolve('electron-chrome-extensions')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slz-gcm-electron-'))
const PREFIX = 'SLZ_GCM '

/** A worker can report before loadExtension resolves, so include its fixture name. */
function writeExtension(dir: string, permissions: string[]): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      name: 'GCM fixture',
      version: '1.0.0',
      manifest_version: 3,
      background: { service_worker: 'worker.js' },
      permissions
    })
  )
  fs.writeFileSync(
    path.join(dir, 'worker.js'),
    `
    const say = (kind, data) => console.log(${JSON.stringify(PREFIX)} + JSON.stringify({ name: ${JSON.stringify(path.basename(dir))}, kind, data }));
    const report = { hasGcm: typeof chrome.gcm === 'object', hasInstanceID: typeof chrome.instanceID === 'object' };
    if (report.hasGcm) {
      chrome.gcm.onMessage.addListener((message) => say('message', message));
      report.maxMessageSize = chrome.gcm.MAX_MESSAGE_SIZE;
    }
    const viaCallback = (fn, ...args) => new Promise((resolve) => fn(...args, (value) =>
      resolve({ value: value ?? null, lastError: chrome.runtime.lastError?.message ?? null })));
    const viaPromise = (fn, ...args) => fn(...args).then(
      (value) => ({ value: value ?? null, rejected: null }),
      (error) => ({ value: null, rejected: error.message }));
    const probeMessaging = chrome.runtime.getManifest().permissions.includes('tabs');
    (async () => {
      // This profile has no tabs or other message listeners. Read Chromium's
      // callback error on both sides of the shim's own GCM error handling.
      if (probeMessaging) {
        report.tabMessage = await viaCallback(chrome.tabs.sendMessage, 1, {});
        report.afterTabMessage = chrome.runtime.lastError ?? null;
      }
      if (report.hasGcm) {
        report.register = await viaCallback(chrome.gcm.register, ['123']);
        report.lastErrorAfterCallback = chrome.runtime.lastError ?? null;
        report.registerPromise = await viaPromise(chrome.gcm.register, ['123']);
      }
      if (report.hasInstanceID) {
        report.getToken = await viaCallback(chrome.instanceID.getToken, { authorizedEntity: '123', scope: 'GCM' });
      }
      if (probeMessaging) {
        report.runtimeMessage = await viaCallback(chrome.runtime.sendMessage, {});
        report.afterRuntimeMessage = chrome.runtime.lastError ?? null;
        report.runtimePromise = await viaPromise(chrome.runtime.sendMessage, {});
      }
      say('report', report);
    })();
  `
  )
}

interface Run {
  reports: Record<string, Record<string, unknown>>
  messages: unknown[]
  backendCalls: unknown[]
  uncheckedErrors: string[]
}

/** Load each fixture in one Electron run; `backend` passes a `gcm` option, then pushes one message. */
function run(fixtures: Record<string, string[]>, backend: boolean): Promise<Run> {
  const root = fs.mkdtempSync(path.join(tmp, 'run-'))
  const dirs = Object.fromEntries(
    Object.entries(fixtures).map(([name, permissions]) => {
      const dir = path.join(root, name)
      writeExtension(dir, permissions)
      return [name, dir]
    })
  )
  const driver = path.join(root, 'driver.cjs')
  fs.writeFileSync(
    driver,
    `
const { app, session } = require('electron')
const { ElectronChromeExtensions } = require(${JSON.stringify(ECE_PATH)})
const dirs = ${JSON.stringify(dirs)}
const backend = ${JSON.stringify(backend)}
const out = { reports: {}, messages: [], backendCalls: [] }
app.dock && app.dock.hide()
app.whenReady().then(async () => {
  const sess = session.fromPartition('persist:gcm-test')
  const ids = {}
  sess.serviceWorkers.on('console-message', (_e, d) => {
    const msg = d.message || ''
    if (!msg.startsWith(${JSON.stringify(PREFIX)})) return
    const { name, kind, data } = JSON.parse(msg.slice(${PREFIX.length}))
    if (kind === 'report') out.reports[name] = data
    if (kind === 'message') out.messages.push(data)
  })
  const extensions = new ElectronChromeExtensions({
    session: sess,
    ...(backend ? { gcm: {
      register: async (ext, senderIds) => { out.backendCalls.push(['register', senderIds]); return 'reg-' + senderIds.join(',') },
      unregister: async () => { out.backendCalls.push(['unregister']) },
      getToken: async (ext, details) => { out.backendCalls.push(['getToken', details.authorizedEntity, details.scope]); return 'token-' + details.authorizedEntity },
      deleteToken: async () => { out.backendCalls.push(['deleteToken']) }
    } } : {})
  })
  for (const [name, dir] of Object.entries(dirs)) {
    const ext = await sess.extensions.loadExtension(dir)
    ids[name] = ext.id
  }
  // The parent enforces the process timeout. Never return a partial result
  // while Electron is still starting the workers on a busy machine.
  while (Object.keys(dirs).some((name) => !out.reports[name])) {
    await new Promise((r) => setTimeout(r, 100))
  }
  if (backend && ids.push) {
    extensions.dispatchGcmMessage(ids.push, { data: { hello: 'world' }, from: '123' })
    const until = Date.now() + 5000
    while (out.messages.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
  }
  process.stdout.write('\\n' + ${JSON.stringify(PREFIX)} + JSON.stringify(out) + '\\n')
  app.exit(0)
}).catch((e) => { console.error(e); app.exit(1) })
`
  )
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const args = [driver, `--user-data-dir=${path.join(root, 'profile')}`, '--use-mock-keychain']
    // CI lacks Chromium's OS sandbox. Keep Electron's sandboxed renderer client
    // selected separately: only that client runs service-worker preloads.
    if (process.platform === 'linux') {
      args.push('--no-sandbox', '--enable-sandbox', '--ozone-platform=headless')
    }
    const p = spawn(ELECTRON_BIN, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    p.stdout.on('data', (d) => {
      stdout += d
    })
    p.stderr.on('data', (d) => {
      stderr += d
    })
    const timer = setTimeout(() => p.kill('SIGKILL'), 60_000)
    p.on('close', () => {
      clearTimeout(timer)
      const line = stdout.split('\n').find((l) => l.startsWith(PREFIX))
      if (!line) return reject(new Error(`no result\n${stdout}\n${stderr.slice(-4000)}`))
      resolve({
        ...JSON.parse(line.slice(PREFIX.length)),
        uncheckedErrors: stderr.split('\n').filter((s) => s.includes('Unchecked runtime.lastError'))
      })
    })
  })
}

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('extension service worker APIs', () => {
  test('tabs and runtime messaging expose lastError only inside callbacks', async () => {
    const out = await run({ messaging: ['tabs', 'nativeMessaging', 'gcm'] }, false)
    const missing = 'Could not establish connection. Receiving end does not exist.'
    expect(out.reports.messaging).toMatchObject({
      tabMessage: { value: null, lastError: missing },
      afterTabMessage: null,
      register: { value: null, lastError: 'GCM is currently disabled.' },
      lastErrorAfterCallback: null,
      runtimeMessage: { value: null, lastError: missing },
      afterRuntimeMessage: null,
      runtimePromise: { value: null, rejected: missing }
    })
    expect(out.uncheckedErrors).toEqual([])
  }, 90_000)

  test('without a push backend: present, and answer as Chrome with GCM disabled', async () => {
    const out = await run({ gcm: ['gcm'], plain: ['storage'] }, false)
    expect(out.reports.gcm).toMatchObject({
      hasGcm: true,
      hasInstanceID: true,
      maxMessageSize: 4096,
      register: { value: null, lastError: 'GCM is currently disabled.' },
      lastErrorAfterCallback: null,
      registerPromise: { value: null, rejected: 'GCM is currently disabled.' },
      getToken: { value: null, lastError: 'Instance ID is currently disabled.' }
    })
    // Like Chrome: only an extension with the gcm permission sees the namespaces.
    expect(out.reports.plain).toMatchObject({ hasGcm: false, hasInstanceID: false })
  }, 90_000)

  test('a push backend serves registration and dispatchGcmMessage reaches onMessage', async () => {
    const out = await run({ push: ['gcm'] }, true)
    expect(out.reports.push).toMatchObject({
      register: { value: 'reg-123', lastError: null },
      registerPromise: { value: 'reg-123', rejected: null },
      getToken: { value: 'token-123', lastError: null }
    })
    expect(out.backendCalls).toEqual([
      ['register', ['123']],
      ['register', ['123']],
      ['getToken', '123', 'GCM']
    ])
    expect(out.messages).toEqual([{ data: { hello: 'world' }, from: '123' }])
  }, 90_000)
})
