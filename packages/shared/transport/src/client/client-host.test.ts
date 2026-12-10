/**
 * @vitest-environment jsdom
 *
 * The renderer's typed client for THIS device's client host (task 557ebb72).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ElectronClientHost } from '@slayzone/platform/client-host'
import { __resetClientHostForTests, clientHostShortcutBackend, getClientHost } from './client-host'

type Listener = (event: string, payload: unknown) => void
const fakeRaw = () => {
  const listeners = new Set<Listener>()
  const raw: ElectronClientHost & { emit: Listener; subscribes: number } = {
    subscribes: 0,
    invoke: vi.fn(async (method: string, args: unknown[]) => ({ method, args })),
    on: (l) => {
      if (listeners.size === 0) raw.subscribes++
      listeners.add(l)
      return () => listeners.delete(l)
    },
    emit: (e, p) => {
      for (const l of [...listeners]) l(e, p)
    }
  }
  return raw
}

const install = (raw: ElectronClientHost | undefined) => {
  ;(window as unknown as { api?: { clientHost?: ElectronClientHost } }).api = raw
    ? { clientHost: raw }
    : undefined
}

beforeEach(() => __resetClientHostForTests())
afterEach(() => install(undefined))

describe('getClientHost', () => {
  it('calls the shell-installed host', async () => {
    const raw = fakeRaw()
    install(raw)
    expect(await getClientHost().call('zoom.adjust', 'in')).toEqual({
      method: 'zoom.adjust',
      args: ['in']
    })
  })

  it('strips the IPC prefix from a host error', async () => {
    const raw = fakeRaw()
    raw.invoke = async () => {
      throw new Error("Error invoking remote method 'client-host:invoke': Error: nope")
    }
    install(raw)
    await expect(getClientHost().call('update.check')).rejects.toThrow(/^nope$/)
  })

  it('delivers only the named event to a listener', () => {
    const raw = fakeRaw()
    install(raw)
    const got: unknown[] = []
    const off = getClientHost().on('zoom-factor-changed', (f) => got.push(f))
    raw.emit('open-settings', undefined)
    raw.emit('zoom-factor-changed', 1.5)
    off()
    raw.emit('zoom-factor-changed', 2)
    expect(got).toEqual([1.5])
  })

  it('replays the last update-status to a listener that attaches later', () => {
    const raw = fakeRaw()
    install(raw)
    const host = getClientHost()
    const early = vi.fn()
    host.on('open-settings', early)
    raw.emit('update-status', { type: 'downloaded', version: '1.2.3' })
    const late = vi.fn()
    host.on('update-status', late)
    expect(late).toHaveBeenCalledWith({ type: 'downloaded', version: '1.2.3' })
  })

  it('falls back to an in-memory host where the shell installed none', async () => {
    install(undefined)
    const host = getClientHost()
    expect(await host.call('settings.snapshot')).toMatchObject({ theme: 'system' })
    await host.call('labs.set', 'loopMode', true)
    expect(await host.call('settings.snapshot')).toMatchObject({
      labs: { testsPanel: false, loopMode: true, superSlay: false }
    })
  })
})

describe('clientHostShortcutBackend', () => {
  it('loads from the snapshot, saves through the host, and mirrors a user edit to the hub', async () => {
    install(undefined)
    const host = getClientHost()
    const mirror = vi.fn(async (_json: string) => undefined)
    const b = clientHostShortcutBackend({ host, mirror })
    expect(await b.load()).toEqual({})
    await b.save({ 'go-home': 'mod+k' }, { userEdit: true })
    expect(await b.load()).toEqual({ 'go-home': 'mod+k' })
    expect(mirror).toHaveBeenCalledWith(JSON.stringify({ 'go-home': 'mod+k' }))
  })

  it('a failing mirror never fails the save', async () => {
    install(undefined)
    const b = clientHostShortcutBackend({
      host: getClientHost(),
      mirror: async () => {
        throw new Error('hub down')
      }
    })
    await expect(b.save({ search: null })).resolves.toBeUndefined()
  })

  it('load waits for the one-time adoption to settle first', async () => {
    install(undefined)
    const host = getClientHost()
    let release!: () => void
    const ready = new Promise<void>((r) => {
      release = r
    })
    const b = clientHostShortcutBackend({ host, ready })
    let loaded = false
    const p = b.load().then(() => {
      loaded = true
    })
    await Promise.resolve()
    expect(loaded).toBe(false)
    await host.call('shortcuts.set', { search: 'mod+p' }, { adoptedFromHub: true })
    release()
    await p
    expect(await b.load()).toEqual({ search: 'mod+p' })
  })

  it('reports another window’s change', async () => {
    const raw = fakeRaw()
    install(raw)
    const b = clientHostShortcutBackend({ host: getClientHost() })
    const seen = vi.fn()
    b.onChanged?.(seen)
    raw.emit('settings-changed', { shortcuts: { a: 'mod+a' } })
    expect(seen).toHaveBeenCalledWith({ a: 'mod+a' })
  })
})

describe('a local shortcut edit is never overwritten by the hub (orders-2 Q1)', () => {
  it('edit while the hub is unreachable, then adoption succeeds: the local edit stays', async () => {
    const { adoptShortcutsFromHub } = await import('@slayzone/shortcuts')
    install(undefined)
    const host = getClientHost()
    const backend = clientHostShortcutBackend({ host })
    const adopt = async (readHub: () => Promise<string | null>) =>
      adoptShortcutsFromHub({
        alreadyAdopted: (await host.call('settings.snapshot')).shortcutsOwnedByDevice,
        readHub,
        write: (o) => host.call('shortcuts.set', o, { adoptedFromHub: true })
      })
    // Boot 1: the hub is down — no adoption.
    expect(
      await adopt(async () => {
        throw new Error('hub down')
      })
    ).toBe('failed')
    // The user rebinds locally.
    await backend.save({ 'go-home': 'mod+l' }, { userEdit: true })
    // Boot 2: the hub answers with its older map — it must not win.
    expect(await adopt(async () => JSON.stringify({ 'go-home': 'mod+k' }))).toBe('skipped')
    expect(await backend.load()).toEqual({ 'go-home': 'mod+l' })
  })

  it('a non-user save (load-time normalization) does not claim the map for the device', async () => {
    install(undefined)
    const host = getClientHost()
    await clientHostShortcutBackend({ host }).save({}, { userEdit: false })
    expect((await host.call('settings.snapshot')).shortcutsOwnedByDevice).toBe(false)
  })
})

describe('review 1 F1: the hub mirror runs on user edits only', () => {
  it('adoption failed, then a load-time normalization save: nothing is mirrored', async () => {
    const { adoptShortcutsFromHub } = await import('@slayzone/shortcuts')
    install(undefined)
    const host = getClientHost()
    const mirror = vi.fn(async (_json: string) => undefined)
    const backend = clientHostShortcutBackend({ host, mirror })
    expect(
      await adoptShortcutsFromHub({
        alreadyAdopted: false,
        readHub: async () => {
          throw new Error('hub not connected yet')
        },
        write: (o) => host.call('shortcuts.set', o, { adoptedFromHub: true })
      })
    ).toBe('failed')
    // The store normalizes the stale file and writes it back — not the person's edit.
    await backend.save({ 'global-agent-panel': 'mod+k' }, { userEdit: false })
    expect(mirror).not.toHaveBeenCalled()
    // A real edit is mirrored.
    await backend.save({ 'global-agent-panel': 'mod+l' }, { userEdit: true })
    expect(mirror).toHaveBeenCalledWith(JSON.stringify({ 'global-agent-panel': 'mod+l' }))
  })
})

describe('review 1 F2: only a downloaded update is replayed', () => {
  it('a later listener gets the last downloaded status, never an error or not-available', () => {
    const raw = fakeRaw()
    install(raw)
    const host = getClientHost()
    host.on('open-settings', () => undefined)
    raw.emit('update-status', { type: 'error', message: 'offline' })
    const a = vi.fn()
    host.on('update-status', a)
    expect(a).not.toHaveBeenCalled()
    raw.emit('update-status', { type: 'not-available' })
    const b = vi.fn()
    host.on('update-status', b)
    expect(b).not.toHaveBeenCalled()
  })

  it('downloaded survives a later transient error, and a new download clears it', () => {
    const raw = fakeRaw()
    install(raw)
    const host = getClientHost()
    host.on('open-settings', () => undefined)
    raw.emit('update-status', { type: 'downloaded', version: '2.0.0' })
    raw.emit('update-status', { type: 'error', message: 'offline' })
    const a = vi.fn()
    host.on('update-status', a)
    expect(a).toHaveBeenCalledWith({ type: 'downloaded', version: '2.0.0' })
    raw.emit('update-status', { type: 'downloading', percent: 3 })
    const b = vi.fn()
    host.on('update-status', b)
    expect(b).not.toHaveBeenCalled()
  })
})

describe('a user edit before the one-time adoption never discards the hub’s map', () => {
  // The device file is the stale pre-0.36 copy until adoption succeeds. An edit on top
  // of it must not make that stale map the device's (and the hub's) for good.
  const hubMap = { 'go-home': 'mod+k', search: 'mod+p', 'new-task': null }

  it('the hub answers after the edit: hub map + the edit, owned, mirrored', async () => {
    install(undefined)
    const host = getClientHost()
    await host.call('shortcuts.set', { 'go-home': 'mod+0', stale: 'mod+9' })
    let answer!: (m: typeof hubMap) => void
    const readHubMap = vi.fn(
      () =>
        new Promise<typeof hubMap>((r) => {
          answer = r
        })
    )
    const mirror = vi.fn(async (_json: string) => undefined)
    const b = clientHostShortcutBackend({ host, mirror, readHubMap, retryMs: 10 })
    // Rebind one key on top of the stale file.
    await b.save({ 'go-home': 'mod+0', stale: 'mod+9', search: 'mod+j' }, { userEdit: true })
    // Shown at once, but not yet the device's for good, and nothing sent to the hub.
    expect(await b.load()).toMatchObject({ search: 'mod+j' })
    expect((await host.call('settings.snapshot')).shortcutsOwnedByDevice).toBe(false)
    expect(mirror).not.toHaveBeenCalled()
    answer(hubMap)
    await vi.waitFor(async () =>
      expect((await host.call('settings.snapshot')).shortcutsOwnedByDevice).toBe(true)
    )
    const merged = { 'go-home': 'mod+k', search: 'mod+j', 'new-task': null }
    expect(await b.load()).toEqual(merged)
    expect(mirror).toHaveBeenCalledWith(JSON.stringify(merged))
  })

  it('the hub fails first: retried until it answers; a removal is kept too', async () => {
    install(undefined)
    const host = getClientHost()
    await host.call('shortcuts.set', { search: 'mod+9' })
    let calls = 0
    const readHubMap = async () => {
      calls++
      if (calls < 3) throw new Error('not signed in yet')
      return hubMap
    }
    const b = clientHostShortcutBackend({ host, readHubMap, retryMs: 5 })
    await b.save({}, { userEdit: true }) // reset `search` to its default
    await vi.waitFor(async () =>
      expect((await host.call('settings.snapshot')).shortcutsOwnedByDevice).toBe(true)
    )
    expect(calls).toBe(3)
    expect(await b.load()).toEqual({ 'go-home': 'mod+k', 'new-task': null })
  })

  it('a second edit while the hub is being read is not overwritten by the first merge', async () => {
    install(undefined)
    const host = getClientHost()
    let answer!: (m: typeof hubMap) => void
    const readHubMap = () =>
      new Promise<typeof hubMap>((r) => {
        answer = r
      })
    const b = clientHostShortcutBackend({ host, readHubMap, retryMs: 5 })
    await b.save({ search: 'mod+j' }, { userEdit: true })
    await b.save({ search: 'mod+j', 'go-home': 'mod+1' }, { userEdit: true })
    answer(hubMap)
    await vi.waitFor(async () =>
      expect(await b.load()).toEqual({ 'go-home': 'mod+1', search: 'mod+j', 'new-task': null })
    )
    expect((await host.call('settings.snapshot')).shortcutsOwnedByDevice).toBe(true)
  })

  it('already owned: an edit is saved and mirrored at once, the hub never read', async () => {
    install(undefined)
    const host = getClientHost()
    await host.call('shortcuts.set', { search: 'mod+p' }, { adoptedFromHub: true })
    const readHubMap = vi.fn(async () => hubMap)
    const mirror = vi.fn(async (_json: string) => undefined)
    const b = clientHostShortcutBackend({ host, mirror, readHubMap })
    await b.save({ search: 'mod+j' }, { userEdit: true })
    expect(readHubMap).not.toHaveBeenCalled()
    expect(mirror).toHaveBeenCalledWith(JSON.stringify({ search: 'mod+j' }))
  })
})
