import { describe, expect, test, vi } from 'vitest'
import { recordClientError, recordClientEvent } from './index'

/** A client whose hub answers `hub.describe` with `scopes` (null: a full session). */
function client(scopes: string[] | null) {
  return {
    hub: { describe: { query: vi.fn(async () => ({ scopes })) } },
    diagnostics: {
      recordClientEvent: { mutate: vi.fn(async () => undefined) },
      recordClientError: { mutate: vi.fn(async () => undefined) }
    }
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('diagnostics client recording', () => {
  test('a full session records the event and the error', async () => {
    const c = client(null)
    recordClientEvent(c, { event: 'x', level: 'info' })
    recordClientError(c, { type: 'window.error', message: 'boom' })
    await settle()
    expect(c.diagnostics.recordClientEvent.mutate).toHaveBeenCalledWith({
      event: 'x',
      level: 'info'
    })
    expect(c.diagnostics.recordClientError.mutate).toHaveBeenCalledTimes(1)
  })

  // A web session's scopes never include `diagnostics.*` (scopes.ts): the call would
  // only be refused, one `authz.denied` line in the hub's log per call.
  test('a scoped (web) session does not call the hub at all', async () => {
    const c = client(['read', 'tasks', 'agent'])
    recordClientEvent(c, { event: 'x' })
    recordClientError(c, { type: 'window.error', message: 'boom' })
    await settle()
    expect(c.diagnostics.recordClientEvent.mutate).not.toHaveBeenCalled()
    expect(c.diagnostics.recordClientError.mutate).not.toHaveBeenCalled()
  })

  test('never throws: a failing call or a client without the router', async () => {
    const c = client(null)
    c.diagnostics.recordClientEvent.mutate.mockRejectedValueOnce(new Error('down'))
    expect(() => recordClientEvent(c, { event: 'x' })).not.toThrow()
    expect(() => recordClientEvent({ hub: c.hub }, { event: 'x' })).not.toThrow()
    await settle()
  })
})
