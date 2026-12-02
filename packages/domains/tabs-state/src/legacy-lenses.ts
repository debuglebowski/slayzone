/**
 * Lenses, as saved by releases before spaces (plans/layout-redesign.md, phase 2): named
 * presets of the tree sidebar, plus the "live" `tree*` fields the sidebar showed. Kept
 * only to read them: `spaces.ts` turns them into spaces on the upgrade, and nothing
 * writes them any more.
 *
 * A lens held how the sidebar was grouped (by project, agent state, task status or
 * recency), how project rows looked, which projects showed, whether the "Needs you"
 * strip was on, and the tree display settings (`tree-display.ts`). The sidebar showed
 * the live fields; the active lens could differ from them ("unsaved changes").
 */
import {
  DEFAULT_TREE_DISPLAY,
  parseTreeDisplay,
  pickTreeDisplay,
  type TreeDisplay
} from './tree-display'

export type LensGroup = 'project' | 'agent' | 'status' | 'recent'
export type LensLook = 'cards' | 'flat' | 'accordion' | 'dense'
export type LensIcon = 'today' | 'agent' | 'status' | 'recent' | 'accordion' | 'lens'
type BuiltinLensId = 'today' | 'agent-status' | 'task-status' | 'recent' | 'accordion'

export interface LensSpec {
  group: LensGroup
  /** Only used when `group` is 'project'. */
  look: LensLook
  projects: 'active' | 'all'
  needsYou: boolean
  display: TreeDisplay
}

export interface Lens {
  id: string
  name: string
  icon: LensIcon
  builtin: BuiltinLensId | null
  hidden: boolean
  spec: LensSpec
}

/** The tab-store fields a lens drove, as saved in the view state. */
export interface LiveLensFields extends TreeDisplay {
  treeLensGroup: LensGroup
  treeLensLook: LensLook
  treeShowAllProjects: boolean
  treeNeedsYou: boolean
}

const LENS_GROUPS: readonly LensGroup[] = ['project', 'agent', 'status', 'recent']
const LENS_LOOKS: readonly LensLook[] = ['cards', 'flat', 'accordion', 'dense']
const LENS_ICONS: readonly LensIcon[] = ['today', 'agent', 'status', 'recent', 'accordion', 'lens']

/** Statuses that are not finished, for the lenses that looked across every project. */
const OPEN_STATUSES = ['inbox', 'backlog', 'todo', 'in_progress', 'review']

export const TODAY_LENS_ID = 'today'

const BUILTINS: ReadonlyArray<{
  id: BuiltinLensId
  name: string
  icon: LensIcon
  spec: Omit<LensSpec, 'display'> & { display?: Partial<TreeDisplay> }
}> = [
  {
    id: 'today',
    name: 'Today',
    icon: 'today',
    spec: { group: 'project', look: 'cards', projects: 'active', needsYou: false }
  },
  {
    id: 'agent-status',
    name: 'Agent status',
    icon: 'agent',
    spec: {
      group: 'agent',
      look: 'cards',
      projects: 'all',
      needsYou: false,
      display: { treeStatusFilter: OPEN_STATUSES }
    }
  },
  {
    id: 'task-status',
    name: 'Task status',
    icon: 'status',
    spec: {
      group: 'status',
      look: 'cards',
      projects: 'all',
      needsYou: false,
      display: { treeStatusFilter: OPEN_STATUSES }
    }
  },
  {
    id: 'recent',
    name: 'Recent',
    icon: 'recent',
    spec: {
      group: 'recent',
      look: 'cards',
      projects: 'all',
      needsYou: false,
      display: { treeStatusFilter: OPEN_STATUSES, treeOrderBy: 'last_interaction' }
    }
  },
  {
    id: 'accordion',
    name: 'Accordion',
    icon: 'accordion',
    spec: { group: 'project', look: 'accordion', projects: 'all', needsYou: false }
  }
]

const BUILTIN_IDS = new Set<string>(BUILTINS.map((b) => b.id))

/** A built-in lens as it shipped. */
export function builtinLens(id: BuiltinLensId): Lens {
  const b = BUILTINS.find((x) => x.id === id)
  if (!b) throw new Error(`Unknown built-in lens: ${id}`)
  const { display, ...rest } = b.spec
  return {
    id: b.id,
    name: b.name,
    icon: b.icon,
    builtin: b.id,
    hidden: false,
    spec: {
      ...rest,
      display: { ...pickTreeDisplay(DEFAULT_TREE_DISPLAY), ...cloneDisplay(display) }
    }
  }
}

function defaultLenses(): Lens[] {
  return BUILTINS.map((b) => builtinLens(b.id))
}

function cloneDisplay(d: Partial<TreeDisplay> | undefined): Partial<TreeDisplay> {
  if (!d) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(d)) out[k] = Array.isArray(v) ? [...v] : v
  return out as Partial<TreeDisplay>
}

/** The lens spec the live fields showed. */
export function liveSpec(live: LiveLensFields): LensSpec {
  return {
    group: live.treeLensGroup,
    look: live.treeLensLook,
    projects: live.treeShowAllProjects ? 'all' : 'active',
    needsYou: live.treeNeedsYou,
    display: pickTreeDisplay(live)
  }
}

function parseSpec(raw: unknown): LensSpec | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  return {
    group: LENS_GROUPS.includes(s.group as LensGroup) ? (s.group as LensGroup) : 'project',
    look: LENS_LOOKS.includes(s.look as LensLook) ? (s.look as LensLook) : 'cards',
    projects: s.projects === 'all' ? 'all' : 'active',
    needsYou: s.needsYou === true,
    display: parseTreeDisplay(
      s.display && typeof s.display === 'object' ? (s.display as Record<string, unknown>) : null
    )
  }
}

function parseLens(raw: unknown): Lens | null {
  if (!raw || typeof raw !== 'object') return null
  const l = raw as Record<string, unknown>
  if (typeof l.id !== 'string' || !l.id) return null
  const spec = parseSpec(l.spec)
  if (!spec) return null
  const builtin =
    typeof l.builtin === 'string' && BUILTIN_IDS.has(l.builtin)
      ? (l.builtin as BuiltinLensId)
      : null
  const fallback = builtin ? builtinLens(builtin) : null
  return {
    id: builtin ?? l.id,
    name: typeof l.name === 'string' && l.name.trim() ? l.name : (fallback?.name ?? 'Lens'),
    icon: LENS_ICONS.includes(l.icon as LensIcon)
      ? (l.icon as LensIcon)
      : (fallback?.icon ?? 'lens'),
    builtin,
    hidden: l.hidden === true,
    spec
  }
}

/**
 * The saved lenses, or — when none were ever saved (a release from before lenses) —
 * the built-ins with the saved `tree*` settings as "Today", active. Malformed and
 * duplicate entries are dropped and built-ins missing from the list are appended, as
 * the lens release did on load; at least one lens stays visible.
 */
export function migrateLenses(
  saved: { lenses?: unknown; activeLensId?: unknown },
  legacy: LiveLensFields
): { lenses: Lens[]; activeLensId: string } {
  if (!Array.isArray(saved.lenses)) {
    const lenses = defaultLenses().map((l) =>
      l.id === TODAY_LENS_ID ? { ...l, spec: liveSpec(legacy) } : l
    )
    return { lenses, activeLensId: TODAY_LENS_ID }
  }
  const seen = new Set<string>()
  const lenses: Lens[] = []
  for (const raw of saved.lenses) {
    const lens = parseLens(raw)
    if (!lens || seen.has(lens.id)) continue
    seen.add(lens.id)
    lenses.push(lens)
  }
  for (const b of BUILTINS) if (!seen.has(b.id)) lenses.push(builtinLens(b.id))
  if (lenses.every((l) => l.hidden)) lenses[0] = { ...lenses[0], hidden: false }
  const activeLensId =
    typeof saved.activeLensId === 'string' && lenses.some((l) => l.id === saved.activeLensId)
      ? saved.activeLensId
      : (lenses.find((l) => !l.hidden) ?? lenses[0]).id
  return { lenses, activeLensId }
}

/** The live lens fields from saved view state (absent → Today's defaults). */
export function parseLiveLensFields(raw: Record<string, unknown>): LiveLensFields {
  return {
    ...parseTreeDisplay(raw),
    treeLensGroup: LENS_GROUPS.includes(raw.treeLensGroup as LensGroup)
      ? (raw.treeLensGroup as LensGroup)
      : 'project',
    treeLensLook: LENS_LOOKS.includes(raw.treeLensLook as LensLook)
      ? (raw.treeLensLook as LensLook)
      : 'cards',
    treeShowAllProjects: raw.treeShowAllProjects === true,
    treeNeedsYou: raw.treeNeedsYou === true
  }
}

/**
 * Keys the view state held for the sidebar's UI state, not lens state. `treeAccordionOpen`
 * is no longer written (the accordion look is gone) but older saved state still has it.
 */
const TREE_UI_KEYS = new Set(['treeOpenProjects', 'treeAccordionOpen'])

/**
 * Saved view state from before spaces: lenses, or the `tree*` settings every release
 * since the tree sidebar wrote (legacy names included).
 */
export function hasLegacyLensState(saved: Record<string, unknown>): boolean {
  if (Array.isArray(saved.lenses) || typeof saved.activeLensId === 'string') return true
  return Object.keys(saved).some((k) => k.startsWith('tree') && !TREE_UI_KEYS.has(k))
}
