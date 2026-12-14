#!/usr/bin/env node
// Windowless MV3 probe. Uses a generated store-layout extension and native host.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(new URL('../../packages/apps/app/package.json', import.meta.url))
const workerPrefix = 'SLAYZONE_PILOT_WORKER '
const resultPrefix = 'SLAYZONE_PILOT_RESULT '

function makeFixture(home, extensionPath, extensionId, key, host) {
  mkdirSync(extensionPath, { recursive: true })
  writeFileSync(
    join(extensionPath, 'manifest.json'),
    JSON.stringify({
      name: 'SlayZone MV3 lifecycle fixture',
      version: '1.0.0',
      manifest_version: 3,
      key,
      background: { service_worker: 'worker.js' },
      permissions: ['nativeMessaging'],
      commands: { 'pilot-probe': { description: 'Lifecycle probe' } }
    })
  )
  writeFileSync(
    join(extensionPath, 'worker.js'),
    `
    const report = {
      tabs: typeof globalThis.chrome?.tabs?.create === 'function',
      windows: typeof globalThis.browser?.windows?.create === 'function',
      namespacesMatch: globalThis.browser === globalThis.chrome,
      manifestCommand: false,
      opfs: false,
      nativeMessaging: false,
      nativePort: false
    };
    (async () => {
      try {
        const commands = await chrome.commands.getAll();
        report.manifestCommand = commands.some(({ name }) => name === 'pilot-probe');
      } catch {}
      try { await navigator.storage.getDirectory(); report.opfs = true; } catch {}
      try {
        const reply = await Promise.race([
          chrome.runtime.sendNativeMessage(${JSON.stringify(host)}, { probe: true }),
          new Promise((resolve) => setTimeout(resolve, 3000))
        ]);
        report.nativeMessaging = reply?.probe === true;
      } catch {}
      try {
        const port = chrome.runtime.connectNative(${JSON.stringify(host)});
        const reply = await Promise.race([
          new Promise((resolve) => {
            port.onMessage.addListener(resolve);
            port.onDisconnect.addListener(() => resolve(null));
            port.postMessage({ probe: true });
          }),
          new Promise((resolve) => setTimeout(resolve, 3000))
        ]);
        port.disconnect();
        report.nativePort = reply?.probe === true;
      } catch {}
      console.log(${JSON.stringify(workerPrefix)} + JSON.stringify(report));
    })();
  `
  )

  const hostDir = join(home, 'NativeMessagingHosts')
  const hostPath = join(home, 'echo-host.cjs')
  mkdirSync(hostDir)
  writeFileSync(
    join(hostDir, `${host}.json`),
    JSON.stringify({
      name: host,
      description: 'Synthetic probe',
      path: hostPath,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${extensionId}/`]
    })
  )
  writeFileSync(
    hostPath,
    `#!/usr/bin/env node
let frame = Buffer.alloc(0)
process.stdin.on('data', (data) => {
  frame = Buffer.concat([frame, data])
  if (frame.length >= 4 && frame.length >= 4 + frame.readUInt32LE(0)) {
    process.stdout.write(frame.subarray(0, 4 + frame.readUInt32LE(0)))
    process.stdin.pause()
  }
})
`,
    { mode: 0o700 }
  )
}

async function runElectron(root, order, extensionPath) {
  const { app, protocol, session } = require('electron')
  const { ElectronChromeExtensions } = require('electron-chrome-extensions')
  const { installChromeWebStore, uninstallExtension } = require('electron-chrome-web-store')
  assert.ok(root.startsWith(join(tmpdir(), 'slz-1password-probe-')))
  app.setPath('userData', root)
  app.setPath('sessionData', root)
  app.commandLine.appendSwitch('use-mock-keychain')
  protocol.registerSchemesAsPrivileged([
    { scheme: 'chrome-extension', privileges: { standard: true, secure: true } }
  ])
  await app.whenReady()
  const sess = session.fromPartition('persist:human-sign-in')
  const startup = []
  sess.extensions.on('extension-loaded', () => startup.push('extension-loaded'))
  const registered = new Promise((resolve) => {
    sess.serviceWorkers.once('registration-completed', (_event, { scope }) => resolve(scope))
  })
  const result = new Promise((resolve) => {
    sess.serviceWorkers.on('console-message', (_event, { message }) => {
      if (message.startsWith(workerPrefix)) resolve(JSON.parse(message.slice(workerPrefix.length)))
    })
  })
  function installShim() {
    new ElectronChromeExtensions({ session: sess })
    startup.push('shim-registered')
  }
  if (order !== 'store-first') installShim()
  const extensionsPath = join(root, 'Extensions')
  await installChromeWebStore({ session: sess, extensionsPath, autoUpdate: false })
  if (order === 'store-first') installShim()
  if (order === 'first-install') {
    await sess.extensions.loadExtension(extensionPath)
    await sess.serviceWorkers.startWorkerForScope(await registered)
  }
  const report =
    order === 'after-removal'
      ? { installed: sess.extensions.getAllExtensions().length }
      : await result
  if (order === 'shim-first') {
    await uninstallExtension(sess.extensions.getAllExtensions()[0].id, {
      session: sess,
      extensionsPath
    })
  }
  console.log(
    resultPrefix +
      JSON.stringify({
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        order,
        startup,
        ...report
      })
  )
  app.exit(0)
}

function runMatrix() {
  const root = mkdtempSync(join(tmpdir(), 'slz-1password-probe-'))
  try {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = publicKey.export({ type: 'spki', format: 'der' })
    const id = createHash('sha256')
      .update(key)
      .digest('hex')
      .slice(0, 32)
      .replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    const extensionPath = join(root, 'Extensions', id, '1.0.0_0')
    const stagedPath = join(root, 'staged-fixture')
    const host = `com.slayzone.pilot_probe_${randomBytes(8).toString('hex')}`
    makeFixture(root, stagedPath, id, key.toString('base64'), host)
    const electron = require('electron')
    const results = ['first-install', 'store-first', 'shim-first', 'after-removal'].map((order) => {
      if (order === 'store-first') {
        // Move the installed fixture to the same layout the Web Store restores.
        mkdirSync(join(root, 'Extensions', id), { recursive: true })
        renameSync(stagedPath, extensionPath)
      }
      const output = execFileSync(
        electron,
        [fileURLToPath(import.meta.url), root, order, stagedPath, `--user-data-dir=${root}`],
        { env: { PATH: process.env.PATH, TMPDIR: tmpdir() }, encoding: 'utf8', timeout: 20_000 }
      )
      const line = output.split('\n').find((entry) => entry.startsWith(resultPrefix))
      assert.ok(line, output)
      const result = JSON.parse(line.slice(resultPrefix.length))
      console.log(JSON.stringify(result))
      return result
    })
    const [fresh, original, fixed, removed] = results
    assert.deepEqual(original.startup, ['extension-loaded', 'shim-registered'])
    assert.equal(original.manifestCommand, false, 'store-first missed the manifest load event')
    for (const result of [fresh, fixed]) {
      assert.deepEqual(result.startup, ['shim-registered', 'extension-loaded'])
      for (const capability of [
        'tabs',
        'windows',
        'namespacesMatch',
        'manifestCommand',
        'opfs',
        'nativeMessaging',
        'nativePort'
      ]) {
        assert.equal(result[capability], true, `${result.order}: ${capability}`)
      }
    }
    assert.equal(removed.installed, 0, 'uninstall persists across a cold restart')
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
}

if (process.versions.electron) {
  // Electron waits for this module to finish before emitting ready.
  void runElectron(...process.argv.slice(2)).catch((error) => {
    console.error(error)
    require('electron').app.exit(1)
  })
} else {
  runMatrix()
}
