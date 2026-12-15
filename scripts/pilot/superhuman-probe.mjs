#!/usr/bin/env node
// Windowless probe: which chrome.* APIs the Superhuman Mail extension
// (dcgcnpooblobhncpnddnhoendgbnglpn) finds in the Browser panel session (persist:browser-tabs),
// and what its service worker and content scripts do on load. Fresh temp profile, no sign-in.
//
//   node scripts/pilot/superhuman-probe.mjs <unpacked extension dir> [api|run]
//
// api: a stand-in worker reports API availability; Superhuman code never runs.
// run: the same report, then Superhuman's real worker; logs its console for 20s
//      and loads mail.superhuman.com + mail.google.com in hidden windows.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(new URL('../../packages/apps/app/package.json', import.meta.url))
const PREFIX = 'SLZ_PROBE '
const API_CHECK = `
  const has = (path) => { try { return path.split('.').reduce((o, k) => o?.[k], globalThis.chrome) !== undefined } catch { return false } };
  const report = {};
  for (const p of ['offscreen.createDocument','alarms.create','gcm.register','instanceID.getToken',
    'system.cpu.getInfo','system.memory.getInfo','system.display.getInfo','notifications.create',
    'storage.local.get','tabs.create','tabs.query','tabs.update','tabs.reload','tabs.get','tabs.executeScript',
    'windows.update','windows.getLastFocused','scripting.executeScript','runtime.getContexts',
    'runtime.onConnectExternal','runtime.requestUpdateCheck','runtime.setUninstallURL','runtime.reload',
    'action.onClicked','identity.launchWebAuthFlow']) report[p] = has(p);
  (async () => {
    const tryIt = async (name, fn) => { try { report['call:' + name] = String(await Promise.race([fn(), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 4000))]) ?? 'ok') } catch (e) { report['call:' + name] = 'ERR ' + (e?.message ?? e) } };
    await tryIt('storage', async () => { await chrome.storage.local.set({ slzProbe: 1 }); return (await chrome.storage.local.get('slzProbe')).slzProbe });
    await tryIt('alarms', async () => { await chrome.alarms.create('slz', { delayInMinutes: 1 }); return 'created' });
    await tryIt('offscreen', async () => { await chrome.offscreen.createDocument({ url: 'offscreen/offscreen_page.html', reasons: ['WORKERS'], justification: 'probe' }); const c = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }); await chrome.offscreen.closeDocument(); return 'contexts=' + c.length });
    await tryIt('system.cpu', async () => (await chrome.system.cpu.getInfo()).numOfProcessors);
    await tryIt('tabs.query', async () => (await chrome.tabs.query({})).length);
    await tryIt('notifications', async () => new Promise((r) => chrome.notifications.create('slz', { type: 'basic', iconUrl: 'icons/96x96.png', title: 'probe', message: 'probe' }, (id) => r(id + ' lastError=' + chrome.runtime.lastError?.message))));
    await tryIt('gcm.register', async () => new Promise((r) => chrome.gcm.register(['649336022844'], (id) => r('id=' + (id ? id.slice(0, 8) + '…' : id) + ' lastError=' + chrome.runtime.lastError?.message))));
    console.log(${JSON.stringify(PREFIX)} + 'API ' + JSON.stringify(report));
  })();
`

async function runElectron(root, mode, extDir) {
  const { app, BrowserWindow, protocol, session } = require('electron')
  const { ElectronChromeExtensions } = require('electron-chrome-extensions')
  app.setPath('userData', root)
  app.setPath('sessionData', root)
  app.commandLine.appendSwitch('use-mock-keychain')
  protocol.registerSchemesAsPrivileged([
    { scheme: 'chrome-extension', privileges: { standard: true, secure: true } }
  ])
  await app.whenReady()
  const sess = session.fromPartition('persist:browser-tabs')
  const ua = sess
    .getUserAgent()
    .replace(/\s*Electron\/\S+/i, '')
    .replace(/\s*slayzone\/\S+/i, '')
  sess.setUserAgent(ua)
  const log = (...a) => console.log(PREFIX + a.join(' '))
  sess.serviceWorkers.on('console-message', (_e, d) => {
    const msg = d.message ?? ''
    if (msg.startsWith(PREFIX)) console.log(msg)
    else log(`SW[${d.level ?? ''}]`, msg.slice(0, 1500))
  })
  new ElectronChromeExtensions({
    session: sess,
    createTab: async (details) => {
      log('shim createTab', JSON.stringify(details).slice(0, 200))
      const win = new BrowserWindow({ show: false, webPreferences: { session: sess } })
      if (details.url) void win.loadURL(details.url).catch((e) => log('tab load failed', e.message))
      return [win.webContents, win]
    }
  })
  const ext = await sess.extensions.loadExtension(extDir).catch((e) => {
    log('LOAD FAILED', e?.message ?? e)
    return null
  })
  if (!ext) return app.exit(2)
  log('LOADED', ext.id, ext.version)
  setTimeout(
    async () => {
      if (mode === 'run') {
        for (const url of ['https://mail.superhuman.com/', 'https://mail.google.com/mail/u/0/']) {
          const win = new BrowserWindow({ show: false, webPreferences: { session: sess } })
          win.webContents.on('console-message', (e) => {
            const level = e.level ?? ''
            if (level === 'error' || level === 'warning')
              log(`PAGE ${url} [${level}]`, String(e.message).slice(0, 200))
          })
          await win.loadURL(url).catch((e) => log('PAGE LOAD ERR', url, e.message))
          await new Promise((r) => setTimeout(r, 6000))
          const info = await win.webContents
            .executeJavaScript(
              `({ url: location.href, title: document.title, installedFlag: document.documentElement.classList.contains('superhumanIsInstalled'), extId: document.documentElement.getAttribute('superhumanExtensionId'), ua: navigator.userAgent, brands: JSON.stringify(navigator.userAgentData?.brands), webdriver: navigator.webdriver, runtimeConnect: typeof window.chrome?.runtime?.connect, connectTry: (() => { try { const port = chrome.runtime.connect('dcgcnpooblobhncpnddnhoendgbnglpn'); port.postMessage({ slzProbe: 1 }); return 'port opened' } catch (e) { return 'ERR ' + e.message } })() })`
            )
            .catch((e) => ({ error: e.message }))
          log('PAGE', url, JSON.stringify(info))
        }
      }
      setTimeout(() => app.exit(0), mode === 'run' ? 8000 : 2000)
    },
    mode === 'run' ? 12000 : 8000
  )
}

function main() {
  const [src, mode = 'api'] = process.argv.slice(2)
  if (!src) throw new Error('usage: superhuman-probe.mjs <unpacked extension dir> [api|run]')
  const root = mkdtempSync(join(tmpdir(), 'slz-superhuman-probe-'))
  try {
    const extDir = join(root, 'ext')
    cpSync(src, extDir, { recursive: true })
    const manifestPath = join(extDir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const realWorker = manifest.background.service_worker
    writeFileSync(
      join(extDir, 'slz_probe_sw.js'),
      `${API_CHECK}\n${mode === 'run' || mode === 'worker' ? `importScripts(${JSON.stringify('/' + realWorker)});` : ''}\n`
    )
    manifest.background.service_worker = 'slz_probe_sw.js'
    writeFileSync(manifestPath, JSON.stringify(manifest))
    const electron = require('electron')
    const out = execFileSync(
      electron,
      [fileURLToPath(import.meta.url), root, mode, extDir, `--user-data-dir=${root}`],
      {
        env: { PATH: process.env.PATH, TMPDIR: tmpdir(), HOME: process.env.HOME },
        encoding: 'utf8',
        timeout: 90_000,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
    for (const line of out.split('\n'))
      if (line.startsWith(PREFIX)) console.log(line.slice(PREFIX.length))
  } catch (e) {
    console.log(
      String(e.stdout ?? '')
        .split('\n')
        .filter((l) => l.startsWith(PREFIX))
        .join('\n')
    )
    console.error(String(e.stderr ?? e).slice(-3000))
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
}

if (process.versions.electron) {
  void runElectron(...process.argv.slice(2)).catch((error) => {
    console.error(error)
    require('electron').app.exit(1)
  })
} else {
  main()
}
