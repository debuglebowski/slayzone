/**
 * Slay Mode's panels: the queue, the task being slain, an agent, the Timeline — laid out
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

/** Slay Mode's panels: the queue, the task's page, an agent, the Timeline, the history. */
export type SlayModePanel = 'queue' | 'task' | 'agent' | 'timeline' | 'history'
export const SLAY_MODE_PANELS: readonly SlayModePanel[] = [
  'queue',
  'task',
  'agent',
  'timeline',
  'history'
]

/** The least a panel is dragged down to. */
export const SLAY_MODE_PANEL_MIN_WIDTH = 220

/** The kind each panel's instance renders as; the Timeline is a view's Timeline panel. */
export const SLAY_MODE_PANEL_KINDS: { readonly [P in SlayModePanel]: PanelKind } = {
  queue: 'slay-mode-queue',
  task: 'slay-mode-task',
  agent: 'slay-mode-agent',
  timeline: 'timeline',
  history: 'slay-mode-history'
}

/** The `layoutId` of Slay Mode's layout. */
export const SLAY_MODE_LAYOUT_ID = 'slay-mode'

/** A panel's instance id in Slay Mode's layout (its column's and group's at first, too). */
export const slayModeInstanceId = (panel: SlayModePanel): string => `slay-mode:${panel}`

/** The panel an instance of Slay Mode's layout is; null for any other instance. */
export function slayModePanelOf(instanceId: string): SlayModePanel | null {
  return SLAY_MODE_PANELS.find((p) => slayModeInstanceId(p) === instanceId) ?? null
}

/** Each panel's width when not dragged; the task takes the room the others leave. */
const DEFAULT_WIDTHS: { readonly [P in SlayModePanel]?: number } = {
  queue: 300,
  agent: 480,
  timeline: 420,
  history: 320
}

const MIN = { unit: 'px', value: SLAY_MODE_PANEL_MIN_WIDTH } as const

/** A panel's column size: px, but the task's, which takes the room left (fr). */
function columnSize(panel: SlayModePanel): PanelLayout {
  const px = DEFAULT_WIDTHS[panel]
  return px === undefined
    ? { unit: 'fr', value: 1, min: MIN, align: 'left' }
    : { unit: 'px', value: px, min: MIN, align: 'left' }
}

/** A column of its own holding `panel` alone; `width`: a dragged width (px). */
function panelColumn(panel: SlayModePanel, hidden: boolean, width?: number): LayoutColumn {
  const id = slayModeInstanceId(panel)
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

function panelInstance(panel: SlayModePanel, settings: Record<string, unknown>): PanelInstance {
  return { id: slayModeInstanceId(panel), kind: SLAY_MODE_PANEL_KINDS[panel], settings }
}

/**
 * How Slay Mode kept its panels before they were a layout: left to right, which were
 * shown, and the fixed ones' widths (the task, else the last shown, took the rest).
 */
export interface LegacySlayModePanels {
  order: SlayModePanel[]
  shown: SlayModePanel[]
  widths: Partial<Record<SlayModePanel, number>>
}

const DEFAULT_SHOWN: readonly SlayModePanel[] = ['queue', 'task', 'agent']

const isPanel = (v: unknown): v is SlayModePanel =>
  typeof v === 'string' && SLAY_MODE_PANELS.includes(v as SlayModePanel)

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The panels as kept before they were a layout, checked; settings from before panels
 * keep the Timeline as switched (`legacyTimeline`).
 */
export function parseLegacySlayModePanels(
  value: unknown,
  legacyTimeline: unknown
): LegacySlayModePanels {
  const raw = isRecord(value) ? value : {}
  const list = (v: unknown): SlayModePanel[] | null =>
    Array.isArray(v) ? [...new Set(v.filter(isPanel))] : null
  const known = list(raw.order) ?? []
  const order = [...known, ...SLAY_MODE_PANELS.filter((p) => !known.includes(p))]
  let shown = list(raw.shown)
  if (!shown && typeof legacyTimeline === 'boolean')
    shown = legacyTimeline ? [...DEFAULT_SHOWN, 'timeline'] : [...DEFAULT_SHOWN]
  if (!shown?.length) shown = [...DEFAULT_SHOWN]
  const storedWidths = isRecord(raw.widths) ? raw.widths : {}
  const widths: Partial<Record<SlayModePanel, number>> = {}
  for (const p of SLAY_MODE_PANELS) {
    const w = storedWidths[p]
    if (typeof w === 'number' && Number.isFinite(w))
      widths[p] = Math.max(SLAY_MODE_PANEL_MIN_WIDTH, Math.round(w))
  }
  return { order, shown: order.filter((p) => shown.includes(p)), widths }
}

/**
 * The layout of panels kept the old way: each in a column of its own, in their order,
 * the ones not shown hidden, dragged widths kept. The Timeline's settings go to its
 * instance.
 */
export function slayModeLayoutFromLegacy(
  panels: LegacySlayModePanels,
  timelineSettings: Record<string, unknown> = {}
): TaskLayout {
  const instances: Record<string, PanelInstance> = {}
  for (const p of SLAY_MODE_PANELS)
    instances[slayModeInstanceId(p)] = panelInstance(p, p === 'timeline' ? timelineSettings : {})
  const layout = parseTaskLayout({
    v: 1,
    rev: 0,
    layoutId: SLAY_MODE_LAYOUT_ID,
    columns: panels.order.map((p) => panelColumn(p, !panels.shown.includes(p), panels.widths[p])),
    instances
  })
  // Built from columns the parser keeps as they are: never null.
  if (!layout) throw new Error('slayModeLayoutFromLegacy: unparseable layout')
  return layout
}

/** What Slay Mode starts with: the queue, the task and the agent; the Timeline and history hidden. */
export const DEFAULT_SLAY_MODE_LAYOUT: TaskLayout = slayModeLayoutFromLegacy({
  order: [...SLAY_MODE_PANELS],
  shown: [...DEFAULT_SHOWN],
  widths: {}
})

/**
 * A stored layout, checked; null when it is not a layout at all. Exactly Slay Mode's
 * panels: anything else out, a missing panel back (hidden, in a column of its own at
 * the end), and never none on screen (the task back).
 */
export function parseSlayModeLayout(raw: unknown): TaskLayout | null {
  const parsed = parseTaskLayout(raw)
  if (!parsed) return null
  const instances: Record<string, PanelInstance> = {}
  for (const [id, inst] of Object.entries(parsed.instances)) {
    const panel = slayModePanelOf(id)
    if (panel && inst.kind === SLAY_MODE_PANEL_KINDS[panel]) instances[id] = inst
  }
  const columns = parsed.columns
    .map((c) => ({
      ...c,
      slots: c.slots
        .map((s) => ({ ...s, tabs: s.tabs.filter((t) => t.instanceId in instances) }))
        .filter((s) => s.tabs.length > 0)
    }))
    .filter((c) => c.slots.length > 0)
  for (const p of SLAY_MODE_PANELS) {
    const id = slayModeInstanceId(p)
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
export function slayModePanelsOnScreen(layout: TaskLayout): SlayModePanel[] {
  return SLAY_MODE_PANELS.filter((p) => isInstanceOnScreen(layout, slayModeInstanceId(p)))
}

/**
 * `panel` on screen: shown in place, its group too, and its group's shown tab — at the
 * width its column was dragged to (a panel here is only ever hidden, never closed).
 */
function showPanel(layout: TaskLayout, panel: SlayModePanel): TaskLayout {
  const id = slayModeInstanceId(panel)
  const at = findTab(layout, id)
  if (!at) return layout
  const slotId = layout.columns[at.columnIndex].slots[at.slotIndex].id
  return setSlotHidden(setActiveTab(layout, id), slotId, false, { keepSize: true })
}

/** `panel` hidden in place; the same layout back when that would leave none shown. */
export function hideSlayModePanel(layout: TaskLayout, panel: SlayModePanel): TaskLayout {
  const id = slayModeInstanceId(panel)
  if (!findTab(layout, id)) return layout
  const next = hideTab(layout, id)
  return next.columns.some(isColumnVisible) ? next : layout
}

/** `panel` on screen: the same layout back when it already is. */
export function showSlayModePanel(layout: TaskLayout, panel: SlayModePanel): TaskLayout {
  return isInstanceOnScreen(layout, slayModeInstanceId(panel)) ? layout : showPanel(layout, panel)
}

/**
 * `panel` off when on screen (the last one stays: the same layout back), else on
 * screen: shown in place, or brought to the front of its group.
 */
export function toggleSlayModePanel(layout: TaskLayout, panel: SlayModePanel): TaskLayout {
  return isInstanceOnScreen(layout, slayModeInstanceId(panel))
    ? hideSlayModePanel(layout, panel)
    : showPanel(layout, panel)
}

/**
 * Spotlight (S): the layout as shown while the task is in the spotlight — the task's
 * panel alone, its column filling the row, every other panel hidden in place (none
 * unmounts). Shown only: the stored layout stays as it is, back as the spotlight goes.
 */
export function slayModeSpotlightLayout(layout: TaskLayout): TaskLayout {
  const taskId = slayModeInstanceId('task')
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
