import { describe, expect, test } from 'vitest'
import type { MacUpdateDecision } from './mac-bundle-move'
import { type KeychainHandover, MacUpdateFlow, type MacUpdateFlowDeps } from './mac-update-flow'

const MOVE: MacUpdateDecision = {
  kind: 'move',
  stageDir: '/tmp/slz-bundle-move-a',
  stagedApp: '/tmp/slz-bundle-move-a/SlayZone.app',
  bundleId: 'zone.slay.app'
}

function harness(
  decide: (zip: string) => Promise<MacUpdateDecision>,
  writable = true,
  handover: KeychainHandover = 'done'
) {
  const calls: string[] = []
  const records: Array<Record<string, unknown>> = []
  const deps: MacUpdateFlowDeps = {
    decide,
    handOverKeychain: (move) => {
      calls.push(`keychain:${move.stagedApp}`)
      return handover
    },
    stageWithSquirrel: () => calls.push('squirrel'),
    squirrelStaged: async () => {
      calls.push('wait-squirrel')
    },
    quitAndInstall: () => calls.push('quitAndInstall'),
    canReplaceApp: () => writable,
    startSwap: (move, relaunch) => calls.push(`swap:${move.stageDir}:${relaunch}`),
    quit: () => calls.push('quit'),
    askManualReinstall: () => calls.push('manual'),
    discard: (move) => calls.push(`discard:${move.stageDir}`),
    error: (m) => calls.push(`error:${m}`),
    record: (_event, payload) => {
      records.push(payload)
    }
  }
  return { flow: new MacUpdateFlow(deps), calls, records }
}

const settle = () => new Promise((r) => setImmediate(r))

describe('MacUpdateFlow', () => {
  test('same bundle id: Squirrel stages it, Restart installs it as before', async () => {
    const { flow, calls } = harness(async () => ({ kind: 'same-id' }))
    flow.onDownloaded('/c/u.zip')
    await settle()
    expect(calls).toEqual(['squirrel'])
    await flow.restart()
    expect(calls).toEqual(['squirrel', 'wait-squirrel', 'quitAndInstall'])
  })

  test('new bundle id: Squirrel never sees it; Restart swaps and relaunches', async () => {
    const { flow, calls } = harness(async () => MOVE)
    flow.onDownloaded('/c/u.zip')
    await flow.restart()
    expect(calls).toEqual([
      'keychain:/tmp/slz-bundle-move-a/SlayZone.app',
      'swap:/tmp/slz-bundle-move-a:true',
      'quit'
    ])
    flow.onQuitCommitted()
    expect(calls).toHaveLength(3)
  })

  test('new bundle id + plain quit: swaps without relaunch, once', async () => {
    const { flow, calls } = harness(async () => MOVE)
    flow.onDownloaded('/c/u.zip')
    await settle()
    flow.onQuitCommitted()
    flow.onQuitCommitted()
    expect(calls).toEqual([
      'keychain:/tmp/slz-bundle-move-a/SlayZone.app',
      'swap:/tmp/slz-bundle-move-a:false'
    ])
  })

  test('keychain hand-over fails: still swaps (the user then sees one prompt), recorded', async () => {
    const { flow, calls, records } = harness(async () => MOVE, true, 'failed')
    flow.onDownloaded('/c/u.zip')
    await settle()
    flow.onQuitCommitted()
    expect(calls).toEqual([
      'keychain:/tmp/slz-bundle-move-a/SlayZone.app',
      'swap:/tmp/slz-bundle-move-a:false'
    ])
    expect(records).toContainEqual({ result: 'swap-on-quit', keychain: 'failed' })
  })

  test('quit before the zip is checked: nothing half-done', async () => {
    let release: (d: MacUpdateDecision) => void = () => {}
    const { flow, calls } = harness(() => new Promise((r) => (release = r)))
    flow.onDownloaded('/c/u.zip')
    flow.onQuitCommitted()
    expect(calls).toEqual([])
    release(MOVE)
  })

  test("folder the app can't write: asks for a manual reinstall, no swap, no quit", async () => {
    const { flow, calls } = harness(async () => MOVE, false)
    flow.onDownloaded('/c/u.zip')
    await flow.restart()
    flow.onQuitCommitted()
    expect(calls).toEqual(['manual'])
  })

  test('refused update (wrong id / bad signature): error, never installed', async () => {
    const { flow, calls } = harness(async () => ({ kind: 'refuse', reason: 'bad' }))
    flow.onDownloaded('/c/u.zip')
    await settle()
    await flow.restart()
    flow.onQuitCommitted()
    expect(calls).toEqual(['error:bad', 'error:bad'])
  })

  test('a failing check falls back to Squirrel (it validates on its own)', async () => {
    const { flow, calls } = harness(() => Promise.reject(new Error('unzip')))
    flow.onDownloaded('/c/u.zip')
    await settle()
    expect(calls).toEqual(['squirrel'])
  })

  test('a newer download replaces a staged move (old stage removed)', async () => {
    const second = {
      ...MOVE,
      stageDir: '/tmp/slz-bundle-move-b',
      stagedApp: '/tmp/slz-bundle-move-b/SlayZone.app'
    }
    let n = 0
    const { flow, calls } = harness(async () => (n++ === 0 ? MOVE : second))
    flow.onDownloaded('/c/u1.zip')
    await settle()
    flow.onDownloaded('/c/u1.zip')
    await settle()
    expect(n).toBe(1)
    flow.onDownloaded('/c/u2.zip')
    await flow.restart()
    expect(calls).toEqual([
      'discard:/tmp/slz-bundle-move-a',
      'keychain:/tmp/slz-bundle-move-b/SlayZone.app',
      'swap:/tmp/slz-bundle-move-b:true',
      'quit'
    ])
  })

  test('Restart with nothing downloaded keeps the old path', async () => {
    const { flow, calls } = harness(async () => MOVE)
    await flow.restart()
    expect(calls).toEqual(['quitAndInstall'])
  })
})
