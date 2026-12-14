import { beforeEach, describe, expect, it } from 'vitest'
import { seedHubRegistry, useHubRegistryStore } from './hubRegistryStore'

const LOCAL = { id: 'local', kind: 'local' as const, label: 'Local', url: 'ws://127.0.0.1:1/trpc' }
const REMOTE_A = {
  id: 'remote-a',
  kind: 'remote' as const,
  label: 'A',
  url: 'wss://a.example/trpc'
}

describe('hubRegistryStore', () => {
  beforeEach(() => {
    useHubRegistryStore.setState({ hubs: [], defaultHubId: 'local', tokens: {} })
  })

  it('seed replaces the whole registry (the boot path)', () => {
    useHubRegistryStore.getState().seed([LOCAL], 'local', {})
    expect(useHubRegistryStore.getState().hubs).toEqual([LOCAL])
    expect(useHubRegistryStore.getState().defaultHubId).toBe('local')

    useHubRegistryStore.getState().seed([LOCAL, REMOTE_A], 'local', { 'remote-a': 'tok' })
    expect(useHubRegistryStore.getState().hubs).toEqual([LOCAL, REMOTE_A])
    expect(useHubRegistryStore.getState().tokens).toEqual({ 'remote-a': 'tok' })
  })

  it('setTokens replaces the token map wholesale (the sign-in path)', () => {
    useHubRegistryStore.getState().seed([LOCAL, REMOTE_A], 'local', { 'remote-a': 'old' })
    useHubRegistryStore.getState().setTokens({ 'remote-a': 'new', 'remote-b': 'tok-b' })
    expect(useHubRegistryStore.getState().tokens).toEqual({
      'remote-a': 'new',
      'remote-b': 'tok-b'
    })
  })

  it("every window follows main's token changes after the seed; the latest read wins", async () => {
    let stored: Record<string, string> = { 'remote-a': 'old' }
    const listeners = new Set<(hubId: string) => void>()
    const reads: Array<(t: Record<string, string>) => void> = []
    let slow = false
    const bootstrap = {
      getHubRegistry: async () => ({ hubs: [LOCAL, REMOTE_A], defaultHubId: 'local' }),
      getHubTokens: () =>
        slow ? new Promise<Record<string, string>>((r) => reads.push(r)) : Promise.resolve(stored),
      onHubTokensChanged: (l: (hubId: string) => void) => {
        listeners.add(l)
        return () => listeners.delete(l)
      }
    }
    await seedHubRegistry({ url: LOCAL.url }, bootstrap)
    expect(useHubRegistryStore.getState().tokens).toEqual({ 'remote-a': 'old' })
    stored = { 'remote-a': 'new' }
    for (const l of listeners) l('remote-a')
    await new Promise((r) => setTimeout(r, 0))
    expect(useHubRegistryStore.getState().tokens).toEqual({ 'remote-a': 'new' })
    // Two changes in a row: an earlier read answering last never wins.
    slow = true
    for (const l of listeners) l('remote-a')
    for (const l of listeners) l('remote-a')
    reads[1]({ 'remote-a': 'newest' })
    reads[0]({ 'remote-a': 'stale' })
    await new Promise((r) => setTimeout(r, 0))
    expect(useHubRegistryStore.getState().tokens).toEqual({ 'remote-a': 'newest' })
    // A second seed (a reload of the store) follows once, not twice.
    await seedHubRegistry({ url: LOCAL.url }, { ...bootstrap, getHubTokens: async () => stored })
    expect(listeners.size).toBe(1)
  })
})
