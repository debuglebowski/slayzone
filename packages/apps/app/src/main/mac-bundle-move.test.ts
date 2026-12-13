import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  decideMacUpdate,
  handOverKeychain,
  MAC_BUNDLE_MOVE,
  type MoveHost,
  realMoveHost,
  removeStaleStages,
  requirementFor,
  STAGE_PREFIX,
  swapScript
} from './mac-bundle-move'

const CFG = { from: 'com.slayzone.app', to: 'zone.slay.app', team: 'DRAYKWYC94', bridgeTag: null }

function fakeHost(over: Partial<MoveHost> = {}) {
  const log: string[] = []
  const host: MoveHost = {
    appPath: '/Applications/SlayZone.app',
    currentBundleId: async () => 'com.slayzone.app',
    readZip: async () => ({ appName: 'SlayZone.app', bundleId: 'zone.slay.app' }),
    makeStageDir: () => '/tmp/slz-bundle-move-x',
    extract: async (zip, dir) => {
      log.push(`extract ${zip} ${dir}`)
    },
    verify: async (app, req) => {
      log.push(`verify ${app} ${req}`)
    },
    removeDir: (dir) => {
      log.push(`remove ${dir}`)
    },
    ...over
  }
  return { host, log }
}

describe('decideMacUpdate', () => {
  test('the committed config moves com.slayzone.app → zone.slay.app, team DRAYKWYC94', () => {
    // bridgeTag: the mover release later releases send old clients to.
    expect(MAC_BUNDLE_MOVE).toEqual({ ...CFG, bridgeTag: 'v0.47.0' })
  })

  test('same bundle id → Squirrel', async () => {
    const { host, log } = fakeHost({
      readZip: async () => ({ appName: 'SlayZone.app', bundleId: 'com.slayzone.app' })
    })
    expect(await decideMacUpdate('/u.zip', CFG, host)).toEqual({ kind: 'same-id' })
    expect(log).toEqual([])
  })

  test('from → to: unpacked, verified against team + exact id, staged', async () => {
    const { host, log } = fakeHost()
    expect(await decideMacUpdate('/u.zip', CFG, host)).toEqual({
      kind: 'move',
      stageDir: '/tmp/slz-bundle-move-x',
      stagedApp: '/tmp/slz-bundle-move-x/SlayZone.app',
      bundleId: 'zone.slay.app'
    })
    expect(log).toEqual([
      'extract /u.zip /tmp/slz-bundle-move-x',
      `verify /tmp/slz-bundle-move-x/SlayZone.app ${requirementFor(CFG)}`
    ])
    expect(requirementFor(CFG)).toBe(
      'anchor apple generic and certificate leaf[subject.OU] = "DRAYKWYC94" and identifier "zone.slay.app"'
    )
  })

  test('any other id is refused, nothing unpacked', async () => {
    const { host, log } = fakeHost({
      readZip: async () => ({ appName: 'SlayZone.app', bundleId: 'com.evil.app' })
    })
    expect((await decideMacUpdate('/u.zip', CFG, host)).kind).toBe('refuse')
    expect(log).toEqual([])
  })

  test('never moves backwards (new-id app, old-id zip)', async () => {
    const { host, log } = fakeHost({
      currentBundleId: async () => 'zone.slay.app',
      readZip: async () => ({ appName: 'SlayZone.app', bundleId: 'com.slayzone.app' })
    })
    expect((await decideMacUpdate('/u.zip', CFG, host)).kind).toBe('refuse')
    expect(log).toEqual([])
  })

  test('failed signature check: refused and the stage removed', async () => {
    const { host, log } = fakeHost({
      verify: async () => {
        throw new Error('code object is not signed at all')
      }
    })
    const d = await decideMacUpdate('/u.zip', CFG, host)
    expect(d).toEqual({
      kind: 'refuse',
      reason: 'update failed verification: code object is not signed at all'
    })
    expect(log.at(-1)).toBe('remove /tmp/slz-bundle-move-x')
  })

  test('unreadable zip → Squirrel (it validates on its own)', async () => {
    const { host } = fakeHost({
      readZip: async () => {
        throw new Error('bad zip')
      }
    })
    expect(await decideMacUpdate('/u.zip', CFG, host)).toEqual({ kind: 'same-id' })
  })
})

// The real script, the real mv, on throwaway folders.
describe.runIf(process.platform === 'darwin')('swap script (real run)', () => {
  let root = ''
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  function setup() {
    root = mkdtempSync(path.join(tmpdir(), 'slz-swap-test-'))
    const apps = path.join(root, 'Applications')
    const stageDir = path.join(root, `${STAGE_PREFIX}t`)
    const appPath = path.join(apps, 'SlayZone.app')
    const stagedApp = path.join(stageDir, 'SlayZone.app')
    mkdirSync(appPath, { recursive: true })
    mkdirSync(stagedApp, { recursive: true })
    writeFileSync(path.join(appPath, 'v'), 'old')
    writeFileSync(path.join(stagedApp, 'v'), 'new')
    return { appPath, stageDir, stagedApp, logPath: path.join(root, 'move.log') }
  }

  async function runScript(script: string, waitFor?: () => void): Promise<number> {
    const file = path.join(root, 'swap.sh')
    writeFileSync(file, script)
    return await new Promise((resolve) => {
      const child = spawn('/bin/sh', [file])
      waitFor?.()
      child.on('exit', (code) => resolve(code ?? -1))
    })
  }

  test('waits for the app to exit, then puts the new app in place and cleans up', async () => {
    const p = setup()
    const app = spawn('/bin/sleep', ['0.6'])
    const started = Date.now()
    const code = await runScript(swapScript({ ...p, pid: app.pid ?? 0, relaunch: false }))
    expect(code).toBe(0)
    expect(Date.now() - started).toBeGreaterThanOrEqual(500)
    expect(readFileSync(path.join(p.appPath, 'v'), 'utf8')).toBe('new')
    expect(existsSync(p.stageDir)).toBe(false)
    expect(readFileSync(p.logPath, 'utf8')).toContain('moved to the new bundle id')
  })

  test('new app missing: old app restored', async () => {
    const p = setup()
    rmSync(p.stagedApp, { recursive: true })
    const code = await runScript(swapScript({ ...p, pid: 999999, relaunch: false }))
    expect(code).toBe(1)
    expect(readFileSync(path.join(p.appPath, 'v'), 'utf8')).toBe('old')
    expect(readFileSync(p.logPath, 'utf8')).toContain('old app restored')
  })

  test('paths with quotes and spaces stay literal', async () => {
    const p = setup()
    const odd = path.join(path.dirname(p.appPath), "Slay 'Zone'.app")
    execFileSync('/bin/mv', [p.appPath, odd])
    const code = await runScript(swapScript({ ...p, appPath: odd, pid: 999999, relaunch: false }))
    expect(code).toBe(0)
    expect(readFileSync(path.join(odd, 'v'), 'utf8')).toBe('new')
  })

  test('relaunch reopens the app; a plain quit does not', () => {
    const p = {
      pid: 1,
      appPath: '/A/S.app',
      stageDir: `/t/${STAGE_PREFIX}1`,
      stagedApp: '/t/x',
      logPath: '/l'
    }
    expect(swapScript({ ...p, relaunch: true })).toContain("/usr/bin/open '/A/S.app'")
    expect(swapScript({ ...p, relaunch: false })).not.toContain('/usr/bin/open')
  })

  test('refuses a stage dir that is not ours (rm -rf target)', () => {
    expect(() =>
      swapScript({
        pid: 1,
        appPath: '/A',
        stageDir: '/Users/me',
        stagedApp: '/x',
        logPath: '/l',
        relaunch: false
      })
    ).toThrow(/refusing/)
  })

  test('stale stages are removed, a failed half-swap (previous.app) is kept', () => {
    root = mkdtempSync(path.join(tmpdir(), 'slz-swap-test-'))
    mkdirSync(path.join(root, `${STAGE_PREFIX}stale`, 'SlayZone.app'), { recursive: true })
    mkdirSync(path.join(root, `${STAGE_PREFIX}half`, 'previous.app'), { recursive: true })
    mkdirSync(path.join(root, 'other'))
    removeStaleStages(root)
    expect(existsSync(path.join(root, `${STAGE_PREFIX}stale`))).toBe(false)
    expect(existsSync(path.join(root, `${STAGE_PREFIX}half`))).toBe(true)
    expect(existsSync(path.join(root, 'other'))).toBe(true)
  })
})

// The real zip / plist / codesign tools on a tiny unsigned bundle.
describe.runIf(process.platform === 'darwin')('realMoveHost (real tools)', () => {
  let root = ''
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  function zipApp(bundleId: string, binary = false): { zip: string; host: MoveHost } {
    root = mkdtempSync(path.join(tmpdir(), 'slz-host-test-'))
    const app = path.join(root, 'build', 'SlayZone.app')
    mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true })
    const plist = path.join(app, 'Contents', 'Info.plist')
    writeFileSync(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleId}</string><key>CFBundleExecutable</key><string>SlayZone</string></dict></plist>`
    )
    if (binary) execFileSync('/usr/bin/plutil', ['-convert', 'binary1', plist])
    writeFileSync(path.join(app, 'Contents', 'MacOS', 'SlayZone'), '#!/bin/sh\n', { mode: 0o755 })
    const zip = path.join(root, 'u.zip')
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip])
    // A "running app" with the old id for currentBundleId.
    const running = path.join(root, 'Applications', 'SlayZone.app')
    mkdirSync(path.join(running, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(
      path.join(running, 'Contents', 'Info.plist'),
      '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.slayzone.app</string></dict></plist>'
    )
    const host = realMoveHost(path.join(running, 'Contents', 'MacOS', 'SlayZone'))
    return {
      zip,
      host: { ...host, makeStageDir: () => mkdtempSync(path.join(root, STAGE_PREFIX)) }
    }
  }

  test('reads app name + bundle id from the zip (XML and binary plists)', async () => {
    for (const binary of [false, true]) {
      const { zip, host } = zipApp('zone.slay.app', binary)
      expect(await host.readZip(zip)).toEqual({
        appName: 'SlayZone.app',
        bundleId: 'zone.slay.app'
      })
      expect(await host.currentBundleId()).toBe('com.slayzone.app')
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('an unsigned app with the right id is refused and its stage removed', async () => {
    const { zip, host } = zipApp('zone.slay.app')
    const d = await decideMacUpdate(zip, CFG, host)
    expect(d.kind).toBe('refuse')
    expect(d.kind === 'refuse' && d.reason).toMatch(/verification/)
    expect(execFileSync('/bin/ls', [root], { encoding: 'utf8' })).not.toContain(STAGE_PREFIX)
  })

  test('same id → Squirrel, nothing unpacked', async () => {
    const { zip, host } = zipApp('com.slayzone.app')
    expect(await decideMacUpdate(zip, CFG, host)).toEqual({ kind: 'same-id' })
  })
})

describe('handOverKeychain', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })
  /** A stand-in helper: records its argv, exits with `code` (handover.swift's codes). */
  function fakeHelper(code: number, sleep = 0) {
    const dir = mkdtempSync(path.join(tmpdir(), 'kc-helper-'))
    dirs.push(dir)
    const helper = path.join(dir, 'keychain-handover')
    writeFileSync(
      helper,
      `#!/bin/sh\nprintf '%s\\n' "$@" > '${dir}/argv'\necho "[keychain-handover] msg" >&2\nsleep ${sleep}\nexit ${code}\n`,
      { mode: 0o755 }
    )
    return { helper, argv: () => readFileSync(path.join(dir, 'argv'), 'utf8').trim().split('\n') }
  }

  test("passes Electron safeStorage's item names and the apps to trust, old app first", () => {
    const { helper, argv } = fakeHelper(0)
    const logs: string[] = []
    const result = handOverKeychain(
      helper,
      'slayzone',
      ['/Applications/SlayZone.app', '/tmp/s/SlayZone.app'],
      (l) => logs.push(l)
    )
    expect(result).toBe('done')
    expect(argv()).toEqual([
      'slayzone Safe Storage',
      'slayzone Key',
      '/Applications/SlayZone.app',
      '/tmp/s/SlayZone.app'
    ])
    expect(logs.join('\n')).toContain('[keychain-handover] msg')
  })

  test('exit codes: 3 = no item, anything else = failed', () => {
    expect(handOverKeychain(fakeHelper(3).helper, 'slayzone', ['/a'], () => {})).toBe('absent')
    expect(handOverKeychain(fakeHelper(1).helper, 'slayzone', ['/a'], () => {})).toBe('failed')
    expect(handOverKeychain(fakeHelper(4).helper, 'slayzone', ['/a'], () => {})).toBe('failed')
  })

  test('missing helper (unpackaged / older build): failed, never throws', () => {
    expect(handOverKeychain('/nonexistent/keychain-handover', 'slayzone', ['/a'], () => {})).toBe(
      'failed'
    )
  })

  test('a helper stuck on a prompt is killed after the timeout: failed', () => {
    const started = Date.now()
    expect(handOverKeychain(fakeHelper(0, 5).helper, 'slayzone', ['/a'], () => {}, 300)).toBe(
      'failed'
    )
    expect(Date.now() - started).toBeLessThan(3000)
  })
})
