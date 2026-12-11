// The layout strip resolves a Classic layout exactly like the legacy strip
// (`resolvePanels` over the visible panel ids), keeps a stable DOM order, and
// reduces a compact cell to the primary agent.
import { describe, expect, it } from 'vitest'
import type { PanelConfig, PanelSizes } from '@slayzone/task-contracts'
import {
  DEFAULT_PANEL_CONFIG,
  deriveLayoutFromLegacy,
  joinTab,
  mergeInto,
  orderIdToTaskId,
  renameSlot,
  setActiveTab,
  setSlotHidden,
  setTabHidden
} from '@slayzone/task-contracts'
import { planPanelStrip, resolvePanels } from '../usePanelSizes'
import {
  arrangementKey,
  compactColumns,
  domOrderedColumns,
  isInTabStrip,
  placePanels,
  onlyAgentOnScreen,
  resolveLayoutStrip,
  slotShares
} from './strip'

const config = (patch: Partial<PanelConfig> = {}): PanelConfig => ({
  ...structuredClone(DEFAULT_PANEL_CONFIG),
  ...patch
})

/** The legacy page: visible ids in config order → resolvePanels. */
function legacyStrip(
  cfg: PanelConfig,
  visibility: Record<string, boolean>,
  sizes: PanelSizes,
  width: number
) {
  const ids = (cfg.order ?? []).map(orderIdToTaskId).filter((id) => visibility[id])
  const resolved = resolvePanels(ids, cfg, sizes, width)
  return { resolved, plan: planPanelStrip(resolved) }
}

const CASES: {
  name: string
  cfg: PanelConfig
  vis: Record<string, boolean>
  sizes: PanelSizes
}[] = [
  { name: 'default', cfg: config(), vis: { terminal: true, settings: true }, sizes: {} },
  {
    name: 'everything',
    cfg: config(),
    vis: {
      terminal: true,
      browser: true,
      editor: true,
      artifacts: true,
      diff: true,
      settings: true,
      processes: true
    },
    sizes: {}
  },
  {
    name: 'overrides',
    cfg: config(),
    vis: { terminal: true, editor: true, settings: true },
    sizes: {
      terminal: { unit: 'fr', value: 2 },
      settings: { unit: 'pct', value: 30 },
      browser: { unit: 'px', value: 999 }
    }
  },
  {
    name: 'right-anchored',
    cfg: config({
      layout: {
        terminal: { unit: 'px', value: 300, align: 'left' },
        settings: { unit: 'px', value: 320, align: 'right' }
      }
    }),
    vis: { terminal: true, diff: true, settings: true },
    sizes: {}
  },
  {
    name: 'reordered',
    cfg: config({ order: ['settings', 'git', 'terminal', 'browser', 'editor'] }),
    vis: { terminal: true, browser: true, settings: true },
    sizes: {}
  }
]

describe('resolveLayoutStrip', () => {
  for (const c of CASES)
    for (const width of [1520, 988, 400])
      it(`matches the legacy strip: ${c.name} @ ${width}px`, () => {
        const layout = deriveLayoutFromLegacy(
          { panel_visibility: { ...c.vis }, panel_sizes: c.sizes },
          c.cfg
        )
        // deriveLayoutFromLegacy fills defaults (terminal/settings on) under the stored map.
        const vis = Object.fromEntries(layout.columns.map((col) => [col.id, !col.slots[0].hidden]))
        const strip = resolveLayoutStrip(layout, width)
        const legacy = legacyStrip(c.cfg, vis, c.sizes, width)
        expect(strip.resolved).toEqual(legacy.resolved)
        expect(strip.plan).toEqual(legacy.plan)
      })
})

describe('domOrderedColumns', () => {
  it('keeps the legacy fixed DOM order whatever the visual order', () => {
    const cfg = config({
      order: [
        'processes',
        'settings',
        'git',
        'web:b',
        'web:a',
        'artifacts',
        'editor',
        'browser',
        'terminal'
      ],
      webPanels: [
        { id: 'web:a', name: 'A', baseUrl: 'https://a.test' },
        { id: 'web:b', name: 'B', baseUrl: 'https://b.test' }
      ]
    })
    const all = Object.fromEntries(
      [
        'terminal',
        'browser',
        'editor',
        'artifacts',
        'diff',
        'settings',
        'processes',
        'web:a',
        'web:b'
      ].map((id) => [id, true])
    )
    const layout = deriveLayoutFromLegacy({ panel_visibility: all }, cfg)
    const ids = domOrderedColumns(layout, layout.columns, ['web:a', 'web:b']).map((c) => c.id)
    expect(ids.slice(0, 4)).toEqual(['terminal', 'browser', 'editor', 'artifacts'])
    expect(ids.slice(4, 6)).toEqual(['web:a', 'web:b'])
    expect(ids.slice(6)).toEqual(['diff', 'settings', 'processes'])
  })
})

describe('compactColumns', () => {
  it('is the agent column, shown even when hidden', () => {
    const layout = setSlotHidden(
      deriveLayoutFromLegacy({ panel_visibility: null }, config()),
      'terminal',
      true
    )
    const [col] = compactColumns(layout) ?? []
    expect(col.id).toBe('terminal')
    expect(col.slots).toHaveLength(1)
    expect(col.slots[0].hidden).toBeUndefined()
    expect(col.slots[0].tabs).toEqual([{ instanceId: 'terminal' }])
  })

  it('is null without a primary agent', () => {
    const layout = deriveLayoutFromLegacy({ panel_visibility: null }, config())
    expect(compactColumns({ ...layout, columns: [], instances: {} })).toBeNull()
  })
})

describe('isInTabStrip', () => {
  it('is true for shown tabs of a group with several shown tabs or a name', () => {
    const classic = deriveLayoutFromLegacy(
      { panel_visibility: { terminal: true, browser: true, settings: true } },
      config()
    )
    expect(isInTabStrip(classic, 'terminal')).toBe(false)
    const merged = mergeInto(classic, 'browser', 'terminal')
    expect(isInTabStrip(merged, 'terminal')).toBe(true)
    expect(isInTabStrip(merged, 'browser')).toBe(true)
    const oneShown = setTabHidden(merged, 'browser', true)
    expect(isInTabStrip(oneShown, 'terminal')).toBe(false)
    expect(isInTabStrip(oneShown, 'browser')).toBe(false)
    expect(isInTabStrip(renameSlot(oneShown, 'terminal', 'Work'), 'terminal')).toBe(true)
    expect(isInTabStrip(setSlotHidden(merged, 'terminal', true), 'terminal')).toBe(false)
    expect(isInTabStrip(merged, 'nope')).toBe(false)
  })
})

describe('placePanels', () => {
  const classic = deriveLayoutFromLegacy(
    { panel_visibility: { terminal: true, browser: true, settings: true } },
    config()
  )
  const place = (layout: typeof classic, compact = false) =>
    placePanels(
      layout,
      compact ? (compactColumns(layout) ?? []) : resolveLayoutStrip(layout, 1200).columns,
      compact
    ).map((p) => [p.instance.id, p.active, p.inCell, p.inStrip])

  it('Classic panels are bare strip columns', () => {
    expect(place(classic)).toEqual([
      ['terminal', true, false, false],
      ['browser', true, false, false],
      ['settings', true, false, false]
    ])
  })

  it('every shown tab of a strip renders; only the selected one is active', () => {
    const merged = mergeInto(classic, 'browser', 'terminal')
    expect(place(merged)).toEqual([
      ['terminal', false, true, true],
      ['browser', true, true, true],
      ['settings', true, false, false]
    ])
    // A hidden tab does not render; the group left with one tab drops its strip.
    expect(place(setTabHidden(merged, 'terminal', true))).toEqual([
      ['browser', true, true, false],
      ['settings', true, false, false]
    ])
  })

  it("the shown tab of a strip carries its group's tabs (they render in its frame)", () => {
    const merged = mergeInto(classic, 'browser', 'terminal')
    const placements = placePanels(merged, resolveLayoutStrip(merged, 1200).columns, false)
    const group = (id: string) => placements.find((p) => p.instance.id === id)?.group
    expect(group('browser')?.slot.tabs.map((t) => t.instanceId)).toEqual(['terminal', 'browser'])
    expect(group('browser')?.runs.map((r) => r.map((i) => i.id))).toEqual([
      ['terminal'],
      ['browser']
    ])
    expect(group('browser')?.activeId).toBe('browser')
    // The other tab of the strip, and a bare panel, have none.
    expect(group('terminal')).toBeUndefined()
    expect(group('settings')).toBeUndefined()
  })

  it('a shown split places all its tabs side by side; its group renders the strip', () => {
    const three = mergeInto(mergeInto(classic, 'browser', 'terminal'), 'settings', 'terminal')
    const split = joinTab(three, 'settings', 'terminal')
    const placements = placePanels(split, resolveLayoutStrip(split, 1200).columns, false)
    expect(placements.map((p) => [p.instance.id, p.active, p.split?.index])).toEqual([
      // Joining moved Settings beside the agent, in its pill.
      ['terminal', true, 0],
      ['settings', true, 1],
      ['browser', false, undefined]
    ])
    // A split's tabs hold no strip of their own: it spans them (TabGroup).
    expect(placements.every((p) => p.group === undefined)).toBe(true)
  })

  it('a compact cell places the agent alone', () => {
    expect(place(classic, true)).toEqual([['terminal', true, false, false]])
  })
})

describe('slotShares', () => {
  const slot = (id: string, weight: number) => ({ id, weight })
  it('shares of the shown slots always add up to 1', () => {
    expect(slotShares([slot('a', 0.75), slot('b', 0.25)])).toEqual({ a: 0.75, b: 0.25 })
    expect(slotShares([slot('a', 2), slot('b', 2)])).toEqual({ a: 0.5, b: 0.5 })
  })
  it('a slot left alone in its column fills it, whatever its stored weight', () => {
    // The column once held a 0.75 slot that moved away: 0.25 alone must still fill it.
    expect(slotShares([slot('a', 0.25)])).toEqual({ a: 1 })
  })
  it('weights of zero or less fall back to an even split', () => {
    expect(slotShares([slot('a', 0), slot('b', 0)])).toEqual({ a: 0.5, b: 0.5 })
  })
})

describe('arrangementKey', () => {
  const base = () =>
    deriveLayoutFromLegacy(
      { panel_visibility: { terminal: true, editor: true, diff: true, settings: false } },
      config()
    )
  const key = (layout: ReturnType<typeof base>) =>
    arrangementKey(layout, resolveLayoutStrip(layout, 1600).columns)

  it('changes when a group is shown or hidden, or tabs merge', () => {
    const layout = base()
    const editorSlot = layout.columns.find((c) => c.id === 'editor')!.slots[0].id
    expect(key(setSlotHidden(layout, editorSlot, true))).not.toBe(key(layout))
    expect(key(mergeInto(layout, 'diff', editorSlot))).not.toBe(key(layout))
  })

  it('ignores sizes, names and which tab is active', () => {
    const layout = base()
    const resized = {
      ...layout,
      columns: layout.columns.map((c) => ({
        ...c,
        sizeOverride: { unit: 'px' as const, value: 300 }
      }))
    }
    expect(key(resized)).toBe(key(layout))
    const merged = mergeInto(
      layout,
      'diff',
      layout.columns.find((c) => c.id === 'editor')!.slots[0].id
    )
    const slot = merged.columns.find((c) => c.id === 'editor')!.slots[0]
    const renamed = renameSlot(merged, slot.id, 'Code')
    expect(key(renamed)).toBe(key(merged))
    const switched = {
      ...merged,
      columns: merged.columns.map((c) => ({
        ...c,
        slots: c.slots.map((s) => (s.id === slot.id ? { ...s, activeInstanceId: 'diff' } : s))
      }))
    }
    expect(key(switched)).toBe(key(merged))
  })
})

describe('onlyAgentOnScreen', () => {
  const derive = (vis: Record<string, boolean>) =>
    deriveLayoutFromLegacy({ panel_visibility: vis }, config())

  it('the agent alone on screen; anything beside it, or nothing, is not', () => {
    expect(onlyAgentOnScreen(derive({ terminal: true, settings: false }))).toBe(true)
    // The default page: the agent and the task's settings.
    expect(onlyAgentOnScreen(derive({ terminal: true, settings: true }))).toBe(false)
    expect(onlyAgentOnScreen(derive({ terminal: true, editor: true, settings: false }))).toBe(false)
    expect(onlyAgentOnScreen(derive({ terminal: false, editor: true, settings: false }))).toBe(
      false
    )
  })

  it('a panel stacked behind the agent is not on screen; in front of it, the agent is not', () => {
    const both = derive({ terminal: true, editor: true, settings: false })
    const agentSlot = both.columns.find((c) => c.id === 'terminal')!.slots[0].id
    const stacked = mergeInto(both, 'editor', agentSlot)
    // Merged in: the editor in front.
    expect(onlyAgentOnScreen(stacked)).toBe(false)
    expect(onlyAgentOnScreen(setActiveTab(stacked, 'terminal'))).toBe(true)
  })
})
