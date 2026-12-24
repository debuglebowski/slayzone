/**
 * A terminal opened while its computer is not connected (the app just started: tabs
 * restore before the local computer is up). The start is refused as unavailable
 * — nothing was sent — so the pane can start again by itself once the computer is there,
 * instead of ending on a raw transport error.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { SlayzoneDb } from '@slayzone/platform'
import { createPtyOps, setPtySpawnLookups } from './pty-store'
import { createPty } from './pty-manager'
import type { PtySpawnLookups } from './pty-data-ops'
import { createFakeTaskSessionStore } from './fake-task-session-store'

vi.mock('@slayzone/diagnostics/server', async (orig) => ({
  ...(await orig<typeof import('@slayzone/diagnostics/server')>()),
  recordDiagnosticEvent: vi.fn()
}))
vi.mock('./pty-manager', async (orig) => ({
  ...(await orig<typeof import('./pty-manager')>()),
  createPty: vi.fn(async () => ({ success: true }))
}))
vi.mock('../pty-host', async (orig) => ({
  ...(await orig<typeof import('../pty-host')>()),
  getPtyHostBridge: () => ({
    getFocusedWindow: () => ({ isDestroyed: () => false, webContents: { send: () => undefined } })
  })
}))

const db = {
  get: async () => ({ live: 1 }),
  all: async () => [],
  run: async () => ({ changes: 0, lastInsertRowid: 0 }),
  prepare: () => ({ get: async () => undefined, all: async () => [], run: async () => ({}) }),
  batchTxn: async (ops: unknown[]) => ops.map(() => undefined)
} as unknown as SlayzoneDb

const rpcError = (code: number, message: string): Error =>
  Object.assign(new Error(message), { name: 'RpcError', code })

const resolveComputerId = vi.fn(async (): Promise<string | null> => 'pc')
let ops: ReturnType<typeof createPtyOps>
beforeEach(() => {
  setPtySpawnLookups({
    getAgent: async () => null,
    getTaskProjectId: async () => null,
    resolveComputerId
  } as unknown as PtySpawnLookups)
  ops = createPtyOps(db, createFakeTaskSessionStore())
})
afterEach(() => {
  ops.dispose()
  setPtySpawnLookups(null)
  vi.clearAllMocks()
})

const start = () => ops.ptyCreate({ sessionId: 'task:task', cwd: '/repo', mode: 'terminal' })

test('not connected: refused as computer-offline, and the same start works once it is', async () => {
  resolveComputerId.mockRejectedValueOnce(rpcError(-32004, "computer 'pc' is not connected"))
  expect(await start()).toEqual({
    success: false,
    unavailable: 'computer-offline',
    error: "computer 'pc' is not connected"
  })
  expect(createPty).not.toHaveBeenCalled()
  expect(await start()).toEqual({ success: true })
})

test('any other failure of a lookup still fails the start', async () => {
  resolveComputerId.mockRejectedValueOnce(rpcError(-32603, 'the ledger is broken'))
  await expect(start()).rejects.toThrow('the ledger is broken')
})
