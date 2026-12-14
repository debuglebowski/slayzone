/**
 * Pure layout operations (docs/plans/panel-model.md §1.1).
 *
 * Every op takes a layout tree (a TaskLayout, or a LayoutDefinition in the editor),
 * returns a NEW object, never mutates its input, bumps `rev` when the tree has one,
 * and leaves the tree normalized (see `normalizeLayoutTree`). Unknown ids are
 * no-ops apart from the rev bump. Tabs are addressed by instance id (unique in a
 * layout), slots and columns by their own ids.
 */
import type { PanelConfig, PanelLayout, PanelSizeOverride } from '../types'
import { coerceBound, panelLayoutFallback } from '../types'
import { normalizeLayoutTree, parseInstanceSettings, parseSizeOverride } from './settings'
import {
  MAX_LAYOUT_COLUMNS,
  PRIMARY_INSTANCE_IDS,
  type InstancePlacement,
  type LayoutColumn,
  type LayoutSlot,
  type LayoutTab,
  type LayoutTree,
  type PanelInstance,
  type PanelInstanceSettings,
  type PanelKind,
  type SplitZone,
  type TabDropTarget
} from './types'

/** Source of fresh 8-hex-char ids; injectable so tests are deterministic. */
export interface OpContext {
  newId?: () => string
}

function randomId8(): string {
  return globalThis.crypto.randomUUID().slice(0, 8)
}

// ── Identity ─────────────────────────────────────────────────────────────────

const LEGACY_ID_KINDS: Record<string, PanelKind> = Object.fromEntries(
  Object.entries(PRIMARY_INSTANCE_IDS).map(([kind, id]) => [id, kind as PanelKind])
)

/** The kind a legacy panel id (`panel_visibility` key) maps to, or null (`tests`, junk). */
export function legacyKindOf(legacyId: string): PanelKind | null {
  if (legacyId.startsWith('web:') && legacyId.length > 4) return 'web'
  return LEGACY_ID_KINDS[legacyId] ?? null
}

/** The legacy panel id this instance stands for, or null when it is not a primary instance. */
export function legacyIdOf(inst: PanelInstance): string | null {
  if (inst.kind === 'web') return inst.settings.panelId === inst.id ? inst.id : null
  const primary = PRIMARY_INSTANCE_IDS[inst.kind]
  return primary !== undefined && primary === inst.id ? inst.id : null
}

export function isPrimaryInstance(inst: PanelInstance): boolean {
  return legacyIdOf(inst) !== null
}

/**
 * The id for a new instance of `kind`: its legacy id while no instance holds it
 * (for `web`, the `settings.panelId` web panel id), else — or when `secondary` —
 * `<kind>:<uuid8>`.
 */
export function newInstanceId(
  tree: LayoutTree,
  kind: PanelKind,
  settings: PanelInstanceSettings = {},
  ctx: OpContext & { secondary?: boolean } = {}
): string {
  const primary = ctx.secondary
    ? undefined
    : kind === 'web'
      ? typeof settings.panelId === 'string' && settings.panelId.startsWith('web:')
        ? settings.panelId
        : undefined
      : PRIMARY_INSTANCE_IDS[kind]
  if (primary !== undefined && !(primary in tree.instances)) return primary
  const gen = ctx.newId ?? randomId8
  for (;;) {
    const id = `${kind}:${gen()}`
    if (!(id in tree.instances)) return id
  }
}

// ── Sizes ────────────────────────────────────────────────────────────────────

/** The panel_config `order`/`layout` id whose default size a kind uses. */
const KIND_SIZE_IDS: Record<PanelKind, string> = {
  agent: 'terminal',
  terminal: 'terminal',
  browser: 'browser',
  web: 'web',
  editor: 'editor',
  artifacts: 'artifacts',
  artifact: 'artifacts',
  git: 'git',
  processes: 'processes',
  settings: 'settings',
  activity: 'settings',
  tasks: 'settings',
  timeline: 'settings',
  orchestrator: 'terminal',
  // A task's whole page: as wide as a page gets.
  portal: 'browser',
  automations: 'settings',
  prs: 'git',
  triage: 'git',
  // Slay Mode sizes its own columns (`slayModeLayout` in @slayzone/tabs-state).
  'slay-mode-queue': 'settings',
  'slay-mode-task': 'browser',
  'slay-mode-agent': 'terminal',
  'slay-mode-history': 'settings'
}

/**
 * Default layout for a panel_config order id: hardcoded fallback ◀
 * `panel_config.layout[orderId]`, bounds coerced — the base of `effectiveLayout`.
 */
export function panelDefaultLayout(orderId: string, config?: PanelConfig | null): PanelLayout {
  const base: PanelLayout = {
    ...panelLayoutFallback(orderId),
    ...(config?.layout?.[orderId] ?? {})
  }
  const min = coerceBound(base.min)
  const max = coerceBound(base.max)
  delete base.min
  delete base.max
  if (min) base.min = min
  if (max) base.max = max
  return base
}

/** Default column size for an instance (web panels use their own layout entry). */
export function instanceDefaultLayout(
  kind: PanelKind,
  settings: PanelInstanceSettings = {},
  config?: PanelConfig | null
): PanelLayout {
  const webId = kind === 'web' && typeof settings.panelId === 'string' ? settings.panelId : null
  return panelDefaultLayout(webId ?? KIND_SIZE_IDS[kind], config)
}

/** A column's rendered layout = `size` with the override's unit/value, like `effectiveLayout`. */
export function columnEffectiveLayout(column: LayoutColumn): PanelLayout {
  const ov = column.sizeOverride
  return ov ? { ...column.size, unit: ov.unit, value: ov.value } : column.size
}

// ── Queries ──────────────────────────────────────────────────────────────────

export interface TabLocation {
  columnIndex: number
  slotIndex: number
  tabIndex: number
}

export function findTab(tree: LayoutTree, instanceId: string): TabLocation | null {
  for (const [columnIndex, column] of tree.columns.entries())
    for (const [slotIndex, slot] of column.slots.entries()) {
      const tabIndex = slot.tabs.findIndex((t) => t.instanceId === instanceId)
      if (tabIndex >= 0) return { columnIndex, slotIndex, tabIndex }
    }
  return null
}

export function findSlot(
  tree: LayoutTree,
  slotId: string
): { columnIndex: number; slotIndex: number } | null {
  for (const [columnIndex, column] of tree.columns.entries()) {
    const slotIndex = column.slots.findIndex((s) => s.id === slotId)
    if (slotIndex >= 0) return { columnIndex, slotIndex }
  }
  return null
}

/** A slot shows something: not hidden and at least one visible tab. */
export function isSlotVisible(slot: LayoutSlot): boolean {
  return !slot.hidden && slot.tabs.some((t) => !t.hidden)
}

/** A column takes width when any of its slots is visible. */
export function isColumnVisible(column: LayoutColumn): boolean {
  return column.slots.some(isSlotVisible)
}

/** An instance is shown (or one click away in its tab strip): its slot and tab are not hidden. */
export function isInstanceVisible(tree: LayoutTree, instanceId: string): boolean {
  const loc = findTab(tree, instanceId)
  if (!loc) return false
  const slot = tree.columns[loc.columnIndex].slots[loc.slotIndex]
  return !slot.hidden && !slot.tabs[loc.tabIndex].hidden
}

/**
 * An instance is on screen: visible (`isInstanceVisible`) and its group's shown tab,
 * or in the shown tab's split (one pill shows a whole run of joined tabs).
 */
export function isInstanceOnScreen(tree: LayoutTree, instanceId: string): boolean {
  if (!isInstanceVisible(tree, instanceId)) return false
  const loc = findTab(tree, instanceId)
  if (!loc) return false
  const slot = tree.columns[loc.columnIndex].slots[loc.slotIndex]
  const run = tabRuns(slot.tabs).find((r) => r.some((t) => t.instanceId === instanceId))
  return !!run && run.some((t) => t.instanceId === slot.activeInstanceId)
}

// ── Draft helpers (mutate a private clone) ───────────────────────────────────

function edit<T extends LayoutTree>(tree: T, fn: (draft: T) => void): T {
  const draft = structuredClone(tree)
  fn(draft)
  return finish(draft)
}

/** Normalize a draft in place and bump its rev (when it has one). */
function finish<T extends LayoutTree>(draft: T): T {
  const { columns, instances } = normalizeLayoutTree(draft.columns, draft.instances)
  draft.columns = columns
  draft.instances = instances
  const withRev = draft as T & { rev?: unknown }
  if (typeof withRev.rev === 'number') withRev.rev += 1
  return draft
}

/** Point `slot` at a visible neighbour of the tab at `index` (called before removing/hiding it). */
function activateNeighbour(slot: LayoutSlot, index: number): void {
  const others = slot.tabs.filter((_, i) => i !== index)
  const after = slot.tabs.slice(index + 1).find((t) => !t.hidden)
  const before = slot.tabs
    .slice(0, index)
    .reverse()
    .find((t) => !t.hidden)
  slot.activeInstanceId = (after ?? before ?? others[0])?.instanceId ?? null
}

/**
 * A group's tabs as its pills, in order: each run of tabs shown side by side (a
 * split: every tab after the first is `joined`), or a single tab.
 */
export function tabRuns<T extends LayoutTab>(tabs: readonly T[]): T[][] {
  const runs: T[][] = []
  for (const t of tabs) {
    const last = runs.at(-1)
    if (t.joined && last) last.push(t)
    else runs.push([t])
  }
  return runs
}

/**
 * Take the tab at `index` out of `slot`. A split it led stays together, led by its
 * next tab (which must not join the pill before). The tab comes out unjoined.
 */
function spliceTab(slot: LayoutSlot, index: number): LayoutTab {
  const [tab] = slot.tabs.splice(index, 1)
  const next = slot.tabs[index]
  if (!tab.joined && next?.joined) delete next.joined
  const { joined: _joined, ...out } = tab
  return out
}

/** Put `tab` at `at` in `slot`: inside a split (the tab after it is joined) it joins that split. */
function insertTab(slot: LayoutSlot, tab: LayoutTab, at: number): void {
  const { joined: _joined, ...out } = tab
  slot.tabs.splice(at, 0, slot.tabs[at]?.joined ? { ...out, joined: true } : out)
}

/** Remove a tab (not its instance); empty slots stay until `finish` prunes them. */
function takeTab(draft: LayoutTree, instanceId: string): LayoutTab | null {
  const loc = findTab(draft, instanceId)
  if (!loc) return null
  const slot = draft.columns[loc.columnIndex].slots[loc.slotIndex]
  if (slot.activeInstanceId === instanceId) activateNeighbour(slot, loc.tabIndex)
  return spliceTab(slot, loc.tabIndex)
}

/**
 * The columns that count toward MAX_LAYOUT_COLUMNS: the shown ones. A hidden column
 * takes no width (Classic keeps every hidden panel as one), so it never forces a
 * side split to stack.
 */
function shownColumns(columns: readonly LayoutColumn[]): LayoutColumn[] {
  return columns.filter(isColumnVisible)
}

function newSlot(tab: LayoutTab, ctx: OpContext, weight = 1): LayoutSlot {
  return {
    id: `slot:${(ctx.newId ?? randomId8)()}`,
    weight,
    activeInstanceId: tab.instanceId,
    tabs: [tab]
  }
}

/**
 * A column's size for what moves into a new one: its base size and, when the column
 * it leaves held nothing else, that column's dragged width (a moved panel keeps it).
 */
interface MovedSize {
  size: PanelLayout
  sizeOverride?: PanelSizeOverride
}

function newColumn(tab: LayoutTab, moved: MovedSize, ctx: OpContext): LayoutColumn {
  return {
    id: `column:${(ctx.newId ?? randomId8)()}`,
    size: { ...moved.size },
    ...(moved.sizeOverride ? { sizeOverride: { ...moved.sizeOverride } } : {}),
    slots: [newSlot(tab, ctx)]
  }
}

/** Insert `tab` beside `slotId` (a sibling column or a stacked slot). False when the slot is unknown. */
function insertSplit(
  draft: LayoutTree,
  tab: LayoutTab,
  slotId: string,
  zone: SplitZone,
  size: MovedSize,
  ctx: OpContext,
  maxColumns: number
): boolean {
  const loc = findSlot(draft, slotId)
  if (!loc) return false
  let z = zone
  if ((z === 'left' || z === 'right') && shownColumns(draft.columns).length >= maxColumns)
    z = z === 'left' ? 'before' : 'after'
  if (z === 'left' || z === 'right') {
    draft.columns.splice(loc.columnIndex + (z === 'right' ? 1 : 0), 0, newColumn(tab, size, ctx))
    return true
  }
  const column = draft.columns[loc.columnIndex]
  const target = column.slots[loc.slotIndex]
  const half = target.weight / 2
  target.weight = half
  column.slots.splice(loc.slotIndex + (z === 'after' ? 1 : 0), 0, newSlot(tab, ctx, half))
  return true
}

/** Insert `tab` into an existing slot and show it. False when the slot is unknown. */
function insertIntoSlot(
  draft: LayoutTree,
  tab: LayoutTab,
  slotId: string,
  index?: number
): boolean {
  const loc = findSlot(draft, slotId)
  if (!loc) return false
  const slot = draft.columns[loc.columnIndex].slots[loc.slotIndex]
  const at = index === undefined ? slot.tabs.length : Math.max(0, Math.min(index, slot.tabs.length))
  insertTab(slot, tab, at)
  slot.activeInstanceId = tab.instanceId
  return true
}

/** Append `tab` as a new column at `index`; beyond `maxColumns`, as a new slot in the last column. */
function insertColumn(
  draft: LayoutTree,
  tab: LayoutTab,
  size: PanelLayout,
  ctx: OpContext,
  index: number | undefined,
  maxColumns: number
): void {
  const shown = shownColumns(draft.columns)
  if (shown.length >= maxColumns) {
    shown[shown.length - 1].slots.push(newSlot(tab, ctx))
    return
  }
  const at =
    index === undefined ? draft.columns.length : Math.max(0, Math.min(index, draft.columns.length))
  draft.columns.splice(at, 0, newColumn(tab, { size }, ctx))
}

/** Size for a column a moved tab opens: its old column's when it leaves that column empty. */
function movedTabSize(draft: LayoutTree, instanceId: string): MovedSize {
  const loc = findTab(draft, instanceId)
  const inst = draft.instances[instanceId]
  if (loc) {
    const column = draft.columns[loc.columnIndex]
    const tabs = column.slots.reduce((n, s) => n + s.tabs.length, 0)
    if (tabs === 1) return columnSizeOf(column)
  }
  return { size: inst ? instanceDefaultLayout(inst.kind, inst.settings) : { unit: 'fr', value: 1 } }
}

/** A column's whole size: its base and its dragged width. */
function columnSizeOf(column: LayoutColumn): MovedSize {
  return column.sizeOverride
    ? { size: column.size, sizeOverride: column.sizeOverride }
    : { size: column.size }
}

// ── Ops ──────────────────────────────────────────────────────────────────────

/** Move a tab into `slotId` at `index` (default end) and show it there. Same slot = reorder. */
export function mergeInto<T extends LayoutTree>(
  tree: T,
  instanceId: string,
  slotId: string,
  index?: number
): T {
  return edit(tree, (d) => {
    const loc = findTab(d, instanceId)
    const target = findSlot(d, slotId)
    if (!loc || !target) return
    let at = index
    // Indices address the slot as it is now; removing an earlier tab of the same slot shifts them.
    if (
      at !== undefined &&
      loc.columnIndex === target.columnIndex &&
      loc.slotIndex === target.slotIndex
    )
      at = at > loc.tabIndex ? at - 1 : at
    const tab = takeTab(d, instanceId)
    if (tab) insertIntoSlot(d, tab, slotId, at)
  })
}

/**
 * Split a tab off as its own group beside `slotId`: `left`/`right` = a new column,
 * `before`/`after` = a new slot above/below (halving the target's weight). At the
 * column limit, `left`/`right` become `before`/`after`.
 */
export function splitAt<T extends LayoutTree>(
  tree: T,
  instanceId: string,
  slotId: string,
  zone: SplitZone,
  ctx: OpContext = {}
): T {
  return edit(tree, (d) => {
    if (!findTab(d, instanceId) || !findSlot(d, slotId)) return
    const size = movedTabSize(d, instanceId)
    const tab = takeTab(d, instanceId)
    if (tab) insertSplit(d, tab, slotId, zone, size, ctx, MAX_LAYOUT_COLUMNS)
  })
}

/** A tab drop: merge into a group, or split beside it. */
export function moveTab<T extends LayoutTree>(
  tree: T,
  instanceId: string,
  target: TabDropTarget,
  ctx: OpContext = {}
): T {
  return target.type === 'merge'
    ? mergeInto(tree, instanceId, target.slotId, target.index)
    : splitAt(tree, instanceId, target.slotId, target.zone, ctx)
}

/**
 * Move a whole group (with its hidden tabs, name and active tab): `merge` appends
 * its tabs to another group at `index` (default end) and shows its active tab
 * there; `split` places it beside another group like `splitAt`. A target in the
 * group itself is a no-op (apart from the rev bump).
 */
export function moveSlot<T extends LayoutTree>(
  tree: T,
  slotId: string,
  target: TabDropTarget,
  ctx: OpContext = {}
): T {
  return edit(tree, (d) => {
    const from = findSlot(d, slotId)
    if (!from || target.slotId === slotId || !findSlot(d, target.slotId)) return
    const column = d.columns[from.columnIndex]
    const slot = column.slots[from.slotIndex]
    if (target.type === 'merge') {
      const to = findSlot(d, target.slotId)
      if (!to) return
      const dest = d.columns[to.columnIndex].slots[to.slotIndex]
      let at =
        target.index === undefined
          ? dest.tabs.length
          : Math.max(0, Math.min(target.index, dest.tabs.length))
      // A whole group goes after a split it lands in, never into it.
      while (dest.tabs[at]?.joined) at += 1
      dest.tabs.splice(at, 0, ...slot.tabs)
      const shown = slot.tabs.find((t) => t.instanceId === slot.activeInstanceId && !t.hidden)
      if (shown && !slot.hidden) dest.activeInstanceId = shown.instanceId
      slot.tabs = []
      return
    }
    // The group leaves its column; a column it empties lends its size to the new one.
    const size: MovedSize =
      column.slots.length === 1
        ? columnSizeOf(column)
        : (() => {
            const inst = slot.activeInstanceId ? d.instances[slot.activeInstanceId] : undefined
            return { size: inst ? instanceDefaultLayout(inst.kind, inst.settings) : column.size }
          })()
    column.slots.splice(from.slotIndex, 1)
    insertSlotSplit(d, { ...slot, weight: 1 }, target.slotId, target.zone, size, ctx)
  })
}

/**
 * Move a whole column (its groups, sizes and hidden state) to `toIndex` among the
 * columns (clamped): the title row's group toggles reorder columns by drag.
 */
export function moveColumn<T extends LayoutTree>(tree: T, columnId: string, toIndex: number): T {
  return edit(tree, (d) => {
    const from = d.columns.findIndex((c) => c.id === columnId)
    if (from < 0) return
    const [column] = d.columns.splice(from, 1)
    d.columns.splice(Math.max(0, Math.min(toIndex, d.columns.length)), 0, column)
  })
}

/** Place an existing group beside `slotId` (a sibling column or a stacked slot). */
function insertSlotSplit(
  draft: LayoutTree,
  slot: LayoutSlot,
  slotId: string,
  zone: SplitZone,
  moved: MovedSize,
  ctx: OpContext
): void {
  const loc = findSlot(draft, slotId)
  if (!loc) return
  let z = zone
  if ((z === 'left' || z === 'right') && shownColumns(draft.columns).length >= MAX_LAYOUT_COLUMNS)
    z = z === 'left' ? 'before' : 'after'
  if (z === 'left' || z === 'right') {
    draft.columns.splice(loc.columnIndex + (z === 'right' ? 1 : 0), 0, {
      id: `column:${(ctx.newId ?? randomId8)()}`,
      size: { ...moved.size },
      ...(moved.sizeOverride ? { sizeOverride: { ...moved.sizeOverride } } : {}),
      slots: [slot]
    })
    return
  }
  const column = draft.columns[loc.columnIndex]
  const targetSlot = column.slots[loc.slotIndex]
  const half = targetSlot.weight / 2
  targetSlot.weight = half
  column.slots.splice(loc.slotIndex + (z === 'after' ? 1 : 0), 0, { ...slot, weight: half })
}

/** Move a tab to `toIndex` within its own slot (clamped). */
export function reorderTab<T extends LayoutTree>(tree: T, instanceId: string, toIndex: number): T {
  return edit(tree, (d) => {
    const loc = findTab(d, instanceId)
    if (!loc) return
    const slot = d.columns[loc.columnIndex].slots[loc.slotIndex]
    const tab = spliceTab(slot, loc.tabIndex)
    insertTab(slot, tab, Math.max(0, Math.min(toIndex, slot.tabs.length)))
  })
}

/**
 * Show tab `instanceId` beside `besideId`, in its pill (a split, like the agent's
 * split terminals): it moves to the end of that split, from wherever it was, and
 * the group shows the split.
 */
export function joinTab<T extends LayoutTree>(tree: T, instanceId: string, besideId: string): T {
  return edit(tree, (d) => {
    if (instanceId === besideId || !findTab(d, besideId)) return
    const tab = takeTab(d, instanceId)
    const loc = findTab(d, besideId)
    if (!tab || !loc) return
    const slot = d.columns[loc.columnIndex].slots[loc.slotIndex]
    let at = loc.tabIndex + 1
    while (slot.tabs[at]?.joined) at += 1
    const { hidden: _hidden, ...shown } = tab
    slot.tabs.splice(at, 0, { ...shown, joined: true })
    slot.activeInstanceId = besideId
  })
}

/**
 * Give a tab of a split its own pill again, right after the split; the group keeps
 * showing the split. A tab in no split stays as it is.
 */
export function unjoinTab<T extends LayoutTree>(tree: T, instanceId: string): T {
  return edit(tree, (d) => {
    const loc = findTab(d, instanceId)
    if (!loc) return
    const slot = d.columns[loc.columnIndex].slots[loc.slotIndex]
    let start = loc.tabIndex
    while (start > 0 && slot.tabs[start].joined) start -= 1
    let end = loc.tabIndex
    while (slot.tabs[end + 1]?.joined) end += 1
    if (start === end) return
    const tab = spliceTab(slot, loc.tabIndex)
    // The split now ends at `end - 1`: the tab goes right after it.
    slot.tabs.splice(end, 0, tab)
    if (slot.activeInstanceId === instanceId) slot.activeInstanceId = slot.tabs[start].instanceId
  })
}

/** Show a tab in its slot (unhiding the tab). */
export function setActiveTab<T extends LayoutTree>(tree: T, instanceId: string): T {
  return edit(tree, (d) => {
    const loc = findTab(d, instanceId)
    if (!loc) return
    const slot = d.columns[loc.columnIndex].slots[loc.slotIndex]
    delete slot.tabs[loc.tabIndex].hidden
    slot.activeInstanceId = instanceId
  })
}

/**
 * Hide or show a group in place. Showing a hidden group clears its column's size
 * override, like opening a panel resets its size today — unless `keepSize` (a layout
 * whose panels are only ever hidden, never closed: Slay Mode's, where a panel switched
 * on comes back at the width it was dragged to).
 */
export function setSlotHidden<T extends LayoutTree>(
  tree: T,
  slotId: string,
  hidden: boolean,
  opts: { keepSize?: boolean } = {}
): T {
  return edit(tree, (d) => {
    const loc = findSlot(d, slotId)
    if (!loc) return
    const column = d.columns[loc.columnIndex]
    const slot = column.slots[loc.slotIndex]
    if (hidden) slot.hidden = true
    else if (slot.hidden) {
      delete slot.hidden
      if (!opts.keepSize) delete column.sizeOverride
    }
  })
}

/** Hide or show a tab in place. Hiding the active tab shows a neighbour; showing a tab activates it. */
export function setTabHidden<T extends LayoutTree>(
  tree: T,
  instanceId: string,
  hidden: boolean
): T {
  return edit(tree, (d) => {
    const loc = findTab(d, instanceId)
    if (!loc) return
    const slot = d.columns[loc.columnIndex].slots[loc.slotIndex]
    const tab = slot.tabs[loc.tabIndex]
    if (hidden) {
      tab.hidden = true
      if (slot.activeInstanceId === instanceId) activateNeighbour(slot, loc.tabIndex)
    } else {
      delete tab.hidden
      slot.activeInstanceId = instanceId
    }
  })
}

/** Remove an instance and its tab; empty groups and columns go with it. */
export function closeInstance<T extends LayoutTree>(tree: T, instanceId: string): T {
  return edit(tree, (d) => {
    takeTab(d, instanceId)
    delete d.instances[instanceId]
  })
}

/**
 * Hide a tab, keeping its place: the last shown tab of a group hides the whole
 * group instead (what `panel_visibility` maps to), so showing the panel again
 * brings its group back as it was.
 */
export function hideTab<T extends LayoutTree>(tree: T, instanceId: string): T {
  const loc = findTab(tree, instanceId)
  if (!loc) return normalizeLayout(tree)
  const slot = tree.columns[loc.columnIndex].slots[loc.slotIndex]
  const othersShown = slot.tabs.some((t) => t.instanceId !== instanceId && !t.hidden)
  return othersShown ? setTabHidden(tree, instanceId, true) : setSlotHidden(tree, slot.id, true)
}

/**
 * Close a tab: its instance is removed (`closeInstance`), a primary one too (a new
 * instance of its kind takes the free legacy id again). A task layout that loses a
 * primary is marked `panelsEdited`, so Classic stops bringing it back.
 */
export function closeTab<T extends LayoutTree>(tree: T, instanceId: string): T {
  const inst = tree.instances[instanceId]
  const next = closeInstance(tree, instanceId)
  if (!inst || !isPrimaryInstance(inst) || !('layoutId' in next)) return next
  return { ...next, panelsEdited: true }
}

/** Name an instance (its tab label); blank or undefined = the kind's label. */
export function renameInstance<T extends LayoutTree>(
  tree: T,
  instanceId: string,
  name: string | undefined
): T {
  return edit(tree, (d) => {
    const inst = d.instances[instanceId]
    if (!inst) return
    const trimmed = name?.trim()
    if (trimmed) inst.name = trimmed
    else delete inst.name
  })
}

/**
 * Merge `patch` into an instance's settings (undefined values delete keys), then
 * re-validate them for its kind like a parsed layout would.
 */
export function updateInstanceSettings<T extends LayoutTree>(
  tree: T,
  instanceId: string,
  patch: Record<string, unknown>
): T {
  return edit(tree, (d) => {
    const inst = d.instances[instanceId]
    if (!inst) return
    const next: Record<string, unknown> = { ...inst.settings }
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k]
      else next[k] = v
    }
    inst.settings = parseInstanceSettings(inst.kind, next)
  })
}

/** Name a group; blank or undefined = unnamed. */
export function renameSlot<T extends LayoutTree>(
  tree: T,
  slotId: string,
  name: string | undefined
): T {
  return edit(tree, (d) => {
    const loc = findSlot(d, slotId)
    if (!loc) return
    const slot = d.columns[loc.columnIndex].slots[loc.slotIndex]
    const trimmed = name?.trim()
    if (trimmed) slot.name = trimmed
    else delete slot.name
  })
}

/** Set (or clear with null) column size overrides, keyed by column id. Invalid sizes are ignored. */
export function resizeColumns<T extends LayoutTree>(
  tree: T,
  overrides: Record<string, PanelSizeOverride | null>
): T {
  return edit(tree, (d) => {
    for (const column of d.columns) {
      if (!Object.prototype.hasOwnProperty.call(overrides, column.id)) continue
      const next = overrides[column.id]
      if (next === null) delete column.sizeOverride
      else {
        const parsed = parseSizeOverride(next)
        if (parsed) column.sizeOverride = parsed
      }
    }
  })
}

/** Set slot weights within a column; only positive finite weights apply. */
export function resizeSlots<T extends LayoutTree>(
  tree: T,
  columnId: string,
  weights: Record<string, number>
): T {
  return edit(tree, (d) => {
    const column = d.columns.find((c) => c.id === columnId)
    if (!column) return
    for (const slot of column.slots) {
      const w = weights[slot.id]
      if (typeof w === 'number' && Number.isFinite(w) && w > 0) slot.weight = w
    }
  })
}

export interface AddInstanceOptions extends OpContext {
  /** Use this id if no instance holds it (else the primary rule applies). */
  id?: string
  /**
   * Never the kind's free legacy id: the panel must not stand for the primary (an
   * agent panel with a terminal of its own while the main agent's panel is closed).
   */
  secondary?: boolean
  name?: string
  settings?: unknown
  /** Size of a new column (default: the kind's default layout). */
  size?: PanelLayout
}

/**
 * Add a new instance of `kind` as a tab, a column or a split, and show it. An
 * unknown slot target falls back to a new column; a column beyond the limit
 * becomes a new slot in the last column.
 */
export function addInstance<T extends LayoutTree>(
  tree: T,
  kind: PanelKind,
  placement: InstancePlacement,
  opts: AddInstanceOptions = {}
): { layout: T; instanceId: string } {
  const settings = parseInstanceSettings(kind, opts.settings)
  const id =
    opts.id && !(opts.id in tree.instances) ? opts.id : newInstanceId(tree, kind, settings, opts)
  const layout = edit(tree, (d) => {
    const inst: PanelInstance = { id, kind, settings }
    const name = opts.name?.trim()
    if (name) inst.name = name
    d.instances[id] = inst
    placeTab(
      d,
      { instanceId: id },
      opts.size ?? instanceDefaultLayout(kind, settings),
      placement,
      opts
    )
  })
  return { layout, instanceId: id }
}

function placeTab(
  d: LayoutTree,
  tab: LayoutTab,
  size: PanelLayout,
  placement: InstancePlacement,
  ctx: OpContext
): void {
  const max = MAX_LAYOUT_COLUMNS
  if (placement.type === 'tab' && insertIntoSlot(d, tab, placement.slotId, placement.index)) return
  if (
    placement.type === 'split' &&
    insertSplit(d, tab, placement.slotId, placement.zone, { size }, ctx, max)
  )
    return
  insertColumn(d, tab, size, ctx, placement.type === 'column' ? placement.index : undefined, max)
}

/**
 * Append a new primary-or-not instance as a column without the drag limit — for
 * adapters mirroring the flat legacy strip (Classic may exceed 8 columns).
 * Mutates `draft`; callers own the clone.
 */
export function appendColumnDraft(
  draft: LayoutTree,
  inst: PanelInstance,
  size: PanelLayout,
  ctx: OpContext = {}
): void {
  draft.instances[inst.id] = inst
  const column = newColumn({ instanceId: inst.id }, { size }, ctx)
  if (!draft.columns.some((c) => c.id === inst.id)) column.id = inst.id
  if (!draft.columns.some((c) => c.slots.some((s) => s.id === inst.id)))
    column.slots[0].id = inst.id
  draft.columns.push(column)
}

/** Drop empty slots and columns (hidden ones stay). */
export function pruneLayout<T extends LayoutTree>(tree: T): T {
  return finish(structuredClone(tree))
}

/** Repair the tree (see `normalizeLayoutTree`). */
export function normalizeLayout<T extends LayoutTree>(tree: T): T {
  return finish(structuredClone(tree))
}

/** Normalize a draft the caller already cloned and bump its rev (for adapters batching several edits). */
export function finishDraft<T extends LayoutTree>(draft: T): T {
  return finish(draft)
}
