/**
 * SuperSlay's panels: the queue, the task being slain, an agent, the Timeline — laid out
 * like a task's panels (`TaskLayout`, @slayzone/task-contracts), so they move, stack as
 * tabs, split and resize by the same drag and drop. Each panel is one instance of the
 * layout, always there: switched off, it is hidden in place, never closed.
 */
import {
  findTab,
  hideTab,
  isColumnVisible,
  isInstanceOnScreen,
  parseTaskLayout,
  setActiveTab,
  setSlotHidden,
  type LayoutColumn,
  type PanelInstance,
  type PanelKind,
  type PanelLayout,
  type TaskLayout
} from '@slayzone/task-contracts'

/** SuperSlay's panels: the queue, the task's page, an agent, the Timeline, the history. */
export type SuperSlayPanel = 'queue' | 'task' | 'agent' | 'timeline' | 'history'
export const SUPERSLAY_PANELS: readonly SuperSlayPanel[] = [
  'queue',
  'task',
  'agent',
  'timeline',
  'history'
]

/** The least a panel is dragged down to. */
export const SUPERSLAY_PANEL_MIN_WIDTH = 220

/** The kind each panel's instance renders as; the Timeline is a view's Timeline panel. */
export const SUPERSLAY_PANEL_KINDS: { readonly [P in SuperSlayPanel]: PanelKind } = {
  queue: 'superslay-queue',
  task: 'superslay-task',
  agent: 'superslay-agent',
  timeline: 'timeline',
  history: 'superslay-history'
}

/** The `layoutId` of SuperSlay's layout. */
export const SUPERSLAY_LAYOUT_ID = 'superslay'

/** A panel's instance id in SuperSlay's layout (its column's and group's at first, too). */
export const superSlayInstanceId = (panel: SuperSlayPanel): string => `superslay:${panel}`

/** The panel an instance of SuperSlay's layout is; null for any other instance. */
export function superSlayPanelOf(instanceId: string): SuperSlayPanel | null {
  return SUPERSLAY_PANELS.find((p) => superSlayInstanceId(p) === instanceId) ?? null
}

/** Each panel's width when not dragged; the task takes the room the others leave. */
const DEFAULT_WIDTHS: { readonly [P in SuperSlayPanel]?: number } = {
  queue: 300,
  agent: 480,
  timeline: 420,
  history: 320
}

const MIN = { unit: 'px', value: SUPERSLAY_PANEL_MIN_WIDTH } as const

/** A panel's column size: px, but the task's, which takes the room left (fr). */
function columnSize(panel: SuperSlayPanel): PanelLayout {
  const px = DEFAULT_WIDTHS[panel]
  return px === undefined
    ? { unit: 'fr', value: 1, min: MIN, align: 'left' }
    : { unit: 'px', value: px, min: MIN, align: 'left' }
}

/** A column of its own holding `panel` alone; `width`: a dragged width (px). */
function panelColumn(panel: SuperSlayPanel, hidden: boolean, width?: number): LayoutColumn {
  const id = superSlayInstanceId(panel)
  const size = columnSize(panel)
  return {
    id,
    size,
    ...(size.unit === 'px' && width !== undefined && width !== size.value
      ? { sizeOverride: { unit: 'px', value: width } }
      : {}),
    slots: [
      {
        id,
        weight: 1,
        activeInstanceId: id,
        tabs: [{ instanceId: id }],
        ...(hidden ? { hidden: true } : {})
      }
    ]
  }
}

function panelInstance(panel: SuperSlayPanel, settings: Record<string, unknown>): PanelInstance {
  return { id: superSlayInstanceId(panel), kind: SUPERSLAY_PANEL_KINDS[panel], settings }
}

/**
 * How SuperSlay kept its panels before they were a layout: left to right, which were
 * shown, and the fixed ones' widths (the task, else the last shown, took the rest).
 */
export interface LegacySuperSlayPanels {
  order: SuperSlayPanel[]
  shown: SuperSlayPanel[]
  widths: Partial<Record<SuperSlayPanel, number>>
}

const DEFAULT_SHOWN: readonly SuperSlayPanel[] = ['queue', 'task', 'agent']

const isPanel = (v: unknown): v is SuperSlayPanel =>
  typeof v === 'string' && SUPERSLAY_PANELS.includes(v as SuperSlayPanel)

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The panels as kept before they were a layout, checked; settings from before panels
 * keep the Timeline as switched (`legacyTimeline`).
 */
export function parseLegacySuperSlayPanels(
  value: unknown,
  legacyTimeline: unknown
): LegacySuperSlayPanels {
  const raw = isRecord(value) ? value : {}
  const list = (v: unknown): SuperSlayPanel[] | null =>
    Array.isArray(v) ? [...new Set(v.filter(isPanel))] : null
  const known = list(raw.order) ?? []
  const order = [...known, ...SUPERSLAY_PANELS.filter((p) => !known.includes(p))]
  let shown = list(raw.shown)
  if (!shown && typeof legacyTimeline === 'boolean')
    shown = legacyTimeline ? [...DEFAULT_SHOWN, 'timeline'] : [...DEFAULT_SHOWN]
  if (!shown?.length) shown = [...DEFAULT_SHOWN]
  const storedWidths = isRecord(raw.widths) ? raw.widths : {}
  const widths: Partial<Record<SuperSlayPanel, number>> = {}
  for (const p of SUPERSLAY_PANELS) {
    const w = storedWidths[p]
    if (typeof w === 'number' && Number.isFinite(w))
      widths[p] = Math.max(SUPERSLAY_PANEL_MIN_WIDTH, Math.round(w))
  }
  return { order, shown: order.filter((p) => shown.includes(p)), widths }
}

/**
 * The layout of panels kept the old way: each in a column of its own, in their order,
 * the ones not shown hidden, dragged widths kept. The Timeline's settings go to its
 * instance.
 */
export function superSlayLayoutFromLegacy(
  panels: LegacySuperSlayPanels,
  timelineSettings: Record<string, unknown> = {}
): TaskLayout {
  const instances: Record<string, PanelInstance> = {}
  for (const p of SUPERSLAY_PANELS)
    instances[superSlayInstanceId(p)] = panelInstance(p, p === 'timeline' ? timelineSettings : {})
  const layout = parseTaskLayout({
    v: 1,
    rev: 0,
    layoutId: SUPERSLAY_LAYOUT_ID,
    columns: panels.order.map((p) => panelColumn(p, !panels.shown.includes(p), panels.widths[p])),
    instances
  })
  // Built from columns the parser keeps as they are: never null.
  if (!layout) throw new Error('superSlayLayoutFromLegacy: unparseable layout')
  return layout
}

/** What SuperSlay starts with: the queue, the task and the agent; the Timeline and history hidden. */
export const DEFAULT_SUPERSLAY_LAYOUT: TaskLayout = superSlayLayoutFromLegacy({
  order: [...SUPERSLAY_PANELS],
  shown: [...DEFAULT_SHOWN],
  widths: {}
})

/**
 * A stored layout, checked; null when it is not a layout at all. Exactly SuperSlay's
 * panels: anything else out, a missing panel back (hidden, in a column of its own at
 * the end), and never none on screen (the task back).
 */
export function parseSuperSlayLayout(raw: unknown): TaskLayout | null {
  const parsed = parseTaskLayout(raw)
  if (!parsed) return null
  const instances: Record<string, PanelInstance> = {}
  for (const [id, inst] of Object.entries(parsed.instances)) {
    const panel = superSlayPanelOf(id)
    if (panel && inst.kind === SUPERSLAY_PANEL_KINDS[panel]) instances[id] = inst
  }
  const columns = parsed.columns
    .map((c) => ({
      ...c,
      slots: c.slots
        .map((s) => ({ ...s, tabs: s.tabs.filter((t) => t.instanceId in instances) }))
        .filter((s) => s.tabs.length > 0)
    }))
    .filter((c) => c.slots.length > 0)
  for (const p of SUPERSLAY_PANELS) {
    const id = superSlayInstanceId(p)
    if (id in instances) continue
    instances[id] = panelInstance(p, {})
    columns.push(panelColumn(p, true))
  }
  // Through the parser again: ids made unique, active tabs and joins set right.
  const layout = parseTaskLayout({ ...parsed, columns, instances })
  if (!layout) return null
  return layout.columns.some(isColumnVisible) ? layout : showPanel(layout, 'task')
}

/** The panels on screen: shown, and their group's shown tab (or in its split). */
export function superSlayPanelsOnScreen(layout: TaskLayout): SuperSlayPanel[] {
  return SUPERSLAY_PANELS.filter((p) => isInstanceOnScreen(layout, superSlayInstanceId(p)))
}

/** `panel` on screen: shown in place, its group too, and its group's shown tab. */
function showPanel(layout: TaskLayout, panel: SuperSlayPanel): TaskLayout {
  const id = superSlayInstanceId(panel)
  const at = findTab(layout, id)
  if (!at) return layout
  const slotId = layout.columns[at.columnIndex].slots[at.slotIndex].id
  return setSlotHidden(setActiveTab(layout, id), slotId, false)
}

/** `panel` hidden in place; the same layout back when that would leave none shown. */
export function hideSuperSlayPanel(layout: TaskLayout, panel: SuperSlayPanel): TaskLayout {
  const id = superSlayInstanceId(panel)
  if (!findTab(layout, id)) return layout
  const next = hideTab(layout, id)
  return next.columns.some(isColumnVisible) ? next : layout
}

/** `panel` on screen: the same layout back when it already is. */
export function showSuperSlayPanel(layout: TaskLayout, panel: SuperSlayPanel): TaskLayout {
  return isInstanceOnScreen(layout, superSlayInstanceId(panel)) ? layout : showPanel(layout, panel)
}

/**
 * `panel` off when on screen (the last one stays: the same layout back), else on
 * screen: shown in place, or brought to the front of its group.
 */
export function toggleSuperSlayPanel(layout: TaskLayout, panel: SuperSlayPanel): TaskLayout {
  return isInstanceOnScreen(layout, superSlayInstanceId(panel))
    ? hideSuperSlayPanel(layout, panel)
    : showPanel(layout, panel)
}

/**
 * Spotlight (S): the layout as shown while the task is in the spotlight — the task's
 * panel alone, its column filling the row, every other panel hidden in place (none
 * unmounts). Shown only: the stored layout stays as it is, back as the spotlight goes.
 */
export function superSlaySpotlightLayout(layout: TaskLayout): TaskLayout {
  const taskId = superSlayInstanceId('task')
  const at = findTab(layout, taskId)
  if (!at) return layout
  const next = structuredClone(layout)
  next.columns.forEach((column, c) => {
    column.slots.forEach((slot, s) => {
      if (c !== at.columnIndex || s !== at.slotIndex) {
        slot.hidden = true
        return
      }
      delete slot.hidden
      slot.activeInstanceId = taskId
      for (const tab of slot.tabs) {
        delete tab.joined
        if (tab.instanceId === taskId) delete tab.hidden
        else tab.hidden = true
      }
    })
  })
  const column = next.columns[at.columnIndex]
  column.size = { unit: 'fr', value: 1, min: MIN, align: 'left' }
  delete column.sizeOverride
  return next
}
