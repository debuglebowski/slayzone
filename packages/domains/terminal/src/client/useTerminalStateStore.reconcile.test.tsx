// @vitest-environment jsdom
// A reconcile asked for while an earlier read is still in flight: that read may have
// left the hub before the change the new request is about (a session made since, a
// stream started again), so it runs once more when the first is done.
import { afterEach, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'

type Row = { sessionId: string; state: string }
const reads: Array<{ resolve: (rows: Row[]) => void; reject: (e: Error) => void }> = []
const sessionList = vi.fn(
  () => new Promise<Row[]>((resolve, reject) => reads.push({ resolve, reject }))
)
let selfHeal: () => void = () => {}

vi.mock('./trpc', async (original) => ({
  ...(await original<object>()),
  listHubClients: () => [{ id: 'h1', client: { pty: { sessionList: { query: sessionList } } } }]
}))
vi.mock('./terminal-state-wiring', async (original) => ({
  ...(await original<object>()),
  startTerminalSelfHeal: ({ reconcile }: { reconcile: () => void }) => {
    selfHeal = reconcile
  }
}))

const { useTerminalStateStore } = await import('./useTerminalStateStore')
const byId = () => useTerminalStateStore.getState().byId

afterEach(() => {
  reads.length = 0
  sessionList.mockClear()
})

it('reads again once for the requests made during a read', async () => {
  selfHeal()
  await waitFor(() => expect(reads).toHaveLength(1))
  selfHeal()
  selfHeal()
  expect(sessionList).toHaveBeenCalledTimes(1)
  reads[0].resolve([])
  await waitFor(() => expect(reads).toHaveLength(2))
  reads[1].resolve([{ sessionId: 't1:t1', state: 'idle' }])
  await waitFor(() => expect(byId()['t1:t1']).toBe('idle'))
  expect(sessionList).toHaveBeenCalledTimes(2)
})
