import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Platform } from './platform'

/** Load definitions as they resolve on `platform` (defaults are picked at module load). */
async function defaultsOn(platform: Platform): Promise<Record<string, string | null>> {
  vi.resetModules()
  vi.doMock('./platform', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./platform')>()),
    detectPlatform: () => platform
  }))
  const { shortcutDefinitions } = await import('./definitions')
  return Object.fromEntries(shortcutDefinitions.map((d) => [d.id, d.defaultKeys]))
}

afterEach(() => {
  vi.doUnmock('./platform')
  vi.resetModules()
})

describe('space switching never collides with tab switching', () => {
  it('macOS: ⌃1–9 (⌘1–9 switches tabs)', async () => {
    const d = await defaultsOn('mac')
    expect(d['switch-space-1-9']).toBe('ctrl+1-9')
  })

  it('Windows/Linux: Alt+1–9 (mod is Ctrl there)', async () => {
    const d = await defaultsOn('other')
    expect(d['switch-space-1-9']).toBe('alt+1-9')
    expect(d['switch-tab-1-9']).toBe('mod+1-9')
  })
})

describe('space switching (⌃1–9 / Alt+1–9) collides with no other default', () => {
  /** Every key a default binds: `1-9` ranges expanded, `mod` as the platform's key. */
  async function boundKeys(platform: Platform): Promise<Array<[string, string]>> {
    vi.resetModules()
    vi.doMock('./platform', async (importOriginal) => ({
      ...(await importOriginal<typeof import('./platform')>()),
      detectPlatform: () => platform
    }))
    const { shortcutDefinitions } = await import('./definitions')
    const canonical = (keys: string): string => {
      const parts = keys
        .split('+')
        .map((p) => (p === 'mod' ? (platform === 'mac' ? 'meta' : 'ctrl') : p))
      const key = parts.pop() as string
      return [...parts.sort(), key].join('+')
    }
    return shortcutDefinitions.flatMap((d) => {
      if (!d.defaultKeys) return []
      const range = d.defaultKeys.match(/^(.*)1-9$/)
      const all = range
        ? Array.from({ length: 9 }, (_, i) => `${range[1]}${i + 1}`)
        : [d.defaultKeys]
      return all.map((k): [string, string] => [d.id, canonical(k)])
    })
  }

  for (const platform of ['mac', 'other'] as const) {
    it(`${platform}: none of the nine keys is bound to anything else`, async () => {
      const bound = await boundKeys(platform)
      const spaceKeys = new Set(bound.filter(([id]) => id === 'switch-space-1-9').map(([, k]) => k))
      expect(spaceKeys.size).toBe(9)
      expect(bound.filter(([id, k]) => id !== 'switch-space-1-9' && spaceKeys.has(k))).toEqual([])
    })
  }

  it('not customizable, so renaming it from switch-lens-1-9 left no saved binding behind', async () => {
    // Were it customizable, a binding saved under the old id would need a
    // SHORTCUT_ID_RENAMES entry `{ from: 'switch-lens-1-9', to: 'switch-space-1-9' }`.
    const { shortcutDefinitions } = await import('./definitions')
    expect(shortcutDefinitions.find((d) => d.id === 'switch-space-1-9')?.customizable).toBe(false)
  })
})

describe('layout switching (⌃⌥1–9) collides with nothing', () => {
  for (const platform of ['mac', 'other'] as const) {
    it(`${platform}: ctrl+alt+N for layouts 1–9, no other default uses it`, async () => {
      const d = await defaultsOn(platform)
      for (let n = 1; n <= 9; n++) expect(d[`switch-layout-${n}`]).toBe(`ctrl+alt+${n}`)
      const layoutKeys = new Set(Array.from({ length: 9 }, (_, i) => `ctrl+alt+${i + 1}`))
      const others = Object.entries(d).filter(([id]) => !id.startsWith('switch-layout-'))
      expect(others.filter(([, keys]) => keys && layoutKeys.has(keys))).toEqual([])
      expect(d['switch-space-1-9']?.startsWith('ctrl+alt')).toBe(false)
    })
  }
})

describe('task-tab shortcut defaults follow the platform convention', () => {
  it('macOS: ⌘⌥← / ⌘⌥→', async () => {
    const d = await defaultsOn('mac')
    expect(d['next-task-tab']).toBe('mod+alt+arrowright')
    expect(d['prev-task-tab']).toBe('mod+alt+arrowleft')
  })

  it('Windows/Linux: Ctrl+PgDn / Ctrl+PgUp', async () => {
    const d = await defaultsOn('other')
    expect(d['next-task-tab']).toBe('mod+pagedown')
    expect(d['prev-task-tab']).toBe('mod+pageup')
  })
})

describe('back/forward shortcut defaults follow the platform convention', () => {
  it('macOS: ⌘← / ⌘→, like a browser', async () => {
    const d = await defaultsOn('mac')
    expect(d['nav-back']).toBe('mod+arrowleft')
    expect(d['nav-forward']).toBe('mod+arrowright')
  })

  it('Windows/Linux: Alt+← / Alt+→, like a browser', async () => {
    const d = await defaultsOn('other')
    expect(d['nav-back']).toBe('alt+arrowleft')
    expect(d['nav-forward']).toBe('alt+arrowright')
  })

  it('no other default takes the same keys', async () => {
    for (const platform of ['mac', 'other'] as const) {
      const d = await defaultsOn(platform)
      const nav = new Set([d['nav-back'], d['nav-forward']])
      const clash = Object.entries(d).filter(([id, k]) => !id.startsWith('nav-') && nav.has(k))
      expect(clash).toEqual([])
    }
  })
})

describe('Slay Mode shortcuts', () => {
  it('entering Slay Mode (⇧⌘S) and the Artifacts sidebar (⇧⌘X) take keys no other default has', async () => {
    for (const platform of ['mac', 'other'] as const) {
      const d = await defaultsOn(platform)
      expect(d['slay-mode']).toBe('mod+shift+s')
      expect(d['artifacts-toggle-sidebar']).toBe('mod+shift+x')
      for (const own of ['slay-mode', 'artifacts-toggle-sidebar']) {
        const clash = Object.entries(d).filter(([id, k]) => id !== own && k === d[own])
        expect(clash).toEqual([])
      }
    }
  })

  it('previous / next task and open task inside Slay Mode: ⌘[ ⌘] ⌘⇧O', async () => {
    const d = await defaultsOn('mac')
    expect([d['slay-mode-prev'], d['slay-mode-next'], d['slay-mode-open-task']]).toEqual([
      'mod+bracketleft',
      'mod+bracketright',
      'mod+shift+o'
    ])
  })

  it('leaves ⌘O to the terminal panel and has no default modifier shortcut for messaging', async () => {
    const d = await defaultsOn('mac')
    expect(d['slay-mode-message']).toBeNull()
    expect(Object.keys(d).filter((id) => d[id] === 'mod+o')).toEqual(['panel-terminal'])
  })

  it('open task (⌘⇧O) is taken by nothing else', async () => {
    const d = await defaultsOn('mac')
    expect(
      Object.entries(d).filter(([id, k]) => id !== 'slay-mode-open-task' && k === 'mod+shift+o')
    ).toEqual([])
  })
})
