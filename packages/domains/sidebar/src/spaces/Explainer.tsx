import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronDownIcon, Info, Pin } from 'lucide-react'
import { buildStatusOptions, cn, Switch } from '@slayzone/ui'

/**
 * A setting's explainer: an info icon beside its label that, while pointed at, opens a
 * card beside the settings with what the setting does and a preview — the setting's
 * control stepping through its values, and a small sidebar list changing with it.
 */

const STATUS = new Map(buildStatusOptions(null).map((o) => [o.value, o]))

/** A row's look: a task (its status), a group header, the block's title row, or "no tasks". */
interface Row {
  /** Stable across a scene's states: the row moves rather than being replaced. */
  k: string
  t: string
  kind?: 'task' | 'header' | 'title' | 'empty'
  status?: 'in_progress' | 'todo' | 'done'
  /** Indent level (a sub-task under its parent). */
  i?: number
  /** Struck through. */
  x?: boolean
  /** Highlighted: the row the setting just placed. */
  hl?: boolean
  /** What sits at the row's end (a priority, a time, a pin). */
  meta?: ReactNode
}

interface State {
  /** The control's value in this state ("Priority · Desc": an order and its direction). */
  l: string
  rows: Row[]
}

type Control =
  | { kind: 'select'; label: string; values?: Record<string, string> }
  | { kind: 'switch'; label: string }
  | { kind: 'sort'; label: string }
  | { kind: 'conditions'; label: string; chips: string[][] }

interface Scene {
  control: Control
  text: string
  /** What the preview assumes ("Condition: Task status is In progress"). */
  ctx?: string
  states: State[]
}

const task = (
  k: string,
  t: string,
  status: Row['status'],
  more: Omit<Row, 'k' | 't' | 'status'> = {}
): Row => ({ k, t, status, kind: 'task', ...more })
const header = (k: string, t: string): Row => ({ k, t, kind: 'header' })
const titleRow = (k: string, t: string): Row => ({ k, t, kind: 'title' })
const none = (k: string, t: string): Row => ({ k, t, kind: 'empty' })
const pill = (label: string): ReactNode => (
  <span className="rounded-sm border border-border px-1">{label}</span>
)
const pinned = <Pin className="size-3" />

export const EXPLAINERS = {
  conditions: {
    control: {
      kind: 'conditions',
      label: 'Show tasks where',
      chips: [[], ['Task status is In progress'], ['Task status is In progress', 'or', 'Is pinned']]
    },
    text: 'Only tasks that meet these conditions show in this block. No conditions = every task shows.',
    states: [
      {
        l: 'No conditions',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Write docs', 'done'),
          task('c', 'Plan launch', 'todo', { meta: pinned }),
          task('d', 'Ship v2', 'in_progress'),
          task('e', 'Update deps', 'todo')
        ]
      },
      {
        l: 'Task status is In progress',
        rows: [task('a', 'Fix login', 'in_progress'), task('d', 'Ship v2', 'in_progress')]
      },
      {
        l: '… or Is pinned',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('c', 'Plan launch', 'todo', { meta: pinned, hl: true }),
          task('d', 'Ship v2', 'in_progress')
        ]
      }
    ]
  },
  subtasks: {
    control: { kind: 'select', label: 'Show sub-tasks' },
    ctx: 'Condition: Task status is In progress',
    text: 'When a task shows, which of its sub-tasks show with it. Matching the conditions = only sub-tasks that meet the conditions themselves.',
    states: [
      { l: 'None', rows: [task('p', 'Ship v2', 'in_progress')] },
      {
        l: 'Matching the conditions',
        rows: [
          task('p', 'Ship v2', 'in_progress'),
          task('s2', 'Fix crash', 'in_progress', { i: 1 })
        ]
      },
      {
        l: 'Not done',
        rows: [
          task('p', 'Ship v2', 'in_progress'),
          task('s2', 'Fix crash', 'in_progress', { i: 1 }),
          task('s3', 'Polish UI', 'todo', { i: 1 })
        ]
      },
      {
        l: 'All',
        rows: [
          task('p', 'Ship v2', 'in_progress'),
          task('s1', 'Write docs', 'done', { i: 1, x: true }),
          task('s2', 'Fix crash', 'in_progress', { i: 1 }),
          task('s3', 'Polish UI', 'todo', { i: 1 })
        ]
      }
    ]
  },
  nest: {
    control: { kind: 'switch', label: 'Indent under their parent' },
    text: 'A sub-task sits indented under its parent when both show in the same group. Off = every task at the same level.',
    states: [
      {
        l: 'Off',
        rows: [
          task('p', 'Ship v2', 'in_progress'),
          task('s1', 'Fix crash', 'in_progress'),
          task('s2', 'Polish UI', 'todo'),
          task('q', 'Plan launch', 'todo')
        ]
      },
      {
        l: 'On',
        rows: [
          task('p', 'Ship v2', 'in_progress'),
          task('s1', 'Fix crash', 'in_progress', { i: 1 }),
          task('s2', 'Polish UI', 'todo', { i: 1 }),
          task('q', 'Plan launch', 'todo')
        ]
      }
    ]
  },
  groupBy: {
    control: { kind: 'select', label: 'Group by' },
    text: 'Splits the list into groups, each with a header.',
    states: [
      {
        l: 'None',
        rows: [
          task('a', 'Fix login', 'in_progress', { meta: pill('High') }),
          task('b', 'Plan launch', 'todo', { meta: pill('High') }),
          task('c', 'Ship v2', 'in_progress', { meta: pill('Low') }),
          task('d', 'Update deps', 'todo', { meta: pill('Low') })
        ]
      },
      {
        l: 'Status',
        rows: [
          header('hs1', 'In progress'),
          task('a', 'Fix login', 'in_progress', { meta: pill('High') }),
          task('c', 'Ship v2', 'in_progress', { meta: pill('Low') }),
          header('hs2', 'Todo'),
          task('b', 'Plan launch', 'todo', { meta: pill('High') }),
          task('d', 'Update deps', 'todo', { meta: pill('Low') })
        ]
      },
      {
        l: 'Priority',
        rows: [
          header('hp1', 'High'),
          task('a', 'Fix login', 'in_progress', { meta: pill('High') }),
          task('b', 'Plan launch', 'todo', { meta: pill('High') }),
          header('hp2', 'Low'),
          task('c', 'Ship v2', 'in_progress', { meta: pill('Low') }),
          task('d', 'Update deps', 'todo', { meta: pill('Low') })
        ]
      }
    ]
  },
  sort: {
    control: { kind: 'sort', label: 'Order by' },
    text: "The order of tasks inside each group. Manual = the project tree's order; drag tasks to change it.",
    states: [
      {
        l: 'Manual',
        rows: [
          task('a', 'Fix login', 'in_progress', { meta: pill('Low') }),
          task('b', 'Plan launch', 'todo', { meta: pill('High') }),
          task('c', 'Ship v2', 'in_progress', { meta: pill('Medium') })
        ]
      },
      {
        l: 'Priority · Asc',
        rows: [
          task('b', 'Plan launch', 'todo', { meta: pill('High') }),
          task('c', 'Ship v2', 'in_progress', { meta: pill('Medium') }),
          task('a', 'Fix login', 'in_progress', { meta: pill('Low') })
        ]
      },
      {
        l: 'Priority · Desc',
        rows: [
          task('a', 'Fix login', 'in_progress', { meta: pill('Low') }),
          task('c', 'Ship v2', 'in_progress', { meta: pill('Medium') }),
          task('b', 'Plan launch', 'todo', { meta: pill('High') })
        ]
      }
    ]
  },
  arrivals: {
    control: {
      kind: 'select',
      label: 'New tasks go to',
      values: { 'Its spot': 'Its spot in the order' }
    },
    text: 'Where a task lands when it enters the list or a group, e.g. when its agent starts or needs you. Its spot = its place in your manual order.',
    states: [
      {
        l: 'Top',
        rows: [
          task('n', 'Fix CI', 'in_progress', { hl: true }),
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo'),
          task('c', 'Ship v2', 'in_progress')
        ]
      },
      {
        l: 'Bottom',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo'),
          task('c', 'Ship v2', 'in_progress'),
          task('n', 'Fix CI', 'in_progress', { hl: true })
        ]
      },
      {
        l: 'Its spot',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('n', 'Fix CI', 'in_progress', { hl: true }),
          task('b', 'Plan launch', 'todo'),
          task('c', 'Ship v2', 'in_progress')
        ]
      }
    ]
  },
  limit: {
    control: {
      kind: 'select',
      label: 'Show at most',
      values: { All: 'All tasks', '3': '3 tasks' }
    },
    text: "Lists only the first tasks, in the order set above. The rest don't show.",
    states: [
      {
        l: 'All',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo'),
          task('c', 'Ship v2', 'in_progress'),
          task('d', 'Update deps', 'todo'),
          task('e', 'Fix CI', 'in_progress')
        ]
      },
      {
        l: '3',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo'),
          task('c', 'Ship v2', 'in_progress')
        ]
      }
    ]
  },
  own: {
    control: { kind: 'select', label: 'Own group for' },
    text: 'These tasks get a group of their own instead of mixing into the others.',
    states: [
      {
        l: 'None',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('x', 'Deploy API', 'todo', { meta: pill('Blocked') }),
          task('b', 'Plan launch', 'todo'),
          task('y', 'Migrate DB', 'todo', { meta: pill('Blocked') })
        ]
      },
      {
        l: 'Blocked',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo'),
          header('hb', 'Blocked'),
          task('x', 'Deploy API', 'todo', { meta: pill('Blocked') }),
          task('y', 'Migrate DB', 'todo', { meta: pill('Blocked') })
        ]
      }
    ]
  },
  emptyGroups: {
    control: { kind: 'switch', label: 'Show empty groups' },
    text: "Shows a group's header even when no task is in it. Only for Status and Priority groups.",
    states: [
      {
        l: 'Off',
        rows: [
          header('h1', 'High'),
          task('a', 'Fix login', 'in_progress'),
          header('h3', 'Low'),
          task('b', 'Update deps', 'todo')
        ]
      },
      {
        l: 'On',
        rows: [
          header('h1', 'High'),
          task('a', 'Fix login', 'in_progress'),
          header('h2', 'Medium'),
          none('z', 'None'),
          header('h3', 'Low'),
          task('b', 'Update deps', 'todo')
        ]
      }
    ]
  },
  groupOrder: {
    control: {
      kind: 'select',
      label: 'Group order',
      values: { Custom: 'Todo, In progress, Done' }
    },
    text: "The order the groups show in. Drag them in the menu; Default = each grouping's natural order.",
    states: [
      {
        l: 'Default',
        rows: [
          header('g1', 'In progress'),
          task('a', 'Fix login', 'in_progress'),
          header('g2', 'Todo'),
          task('b', 'Plan launch', 'todo'),
          header('g3', 'Done'),
          task('c', 'Write docs', 'done', { x: true })
        ]
      },
      {
        l: 'Custom',
        rows: [
          header('g2', 'Todo'),
          task('b', 'Plan launch', 'todo'),
          header('g1', 'In progress'),
          task('a', 'Fix login', 'in_progress'),
          header('g3', 'Done'),
          task('c', 'Write docs', 'done', { x: true })
        ]
      }
    ]
  },
  rows: {
    control: { kind: 'select', label: 'Row details' },
    text: 'What each row shows besides the title.',
    states: [
      {
        l: 'None',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo'),
          task('c', 'Ship v2', 'in_progress')
        ]
      },
      {
        l: 'Time · Priority · Worktree',
        rows: [
          task('a', 'Fix login', 'in_progress', {
            meta: (
              <>
                {pill('High')}
                {pill('wt')}
                <span>12m</span>
              </>
            )
          }),
          task('b', 'Plan launch', 'todo', {
            meta: (
              <>
                {pill('Low')}
                <span>1d</span>
              </>
            )
          }),
          task('c', 'Ship v2', 'in_progress', {
            meta: (
              <>
                {pill('Medium')}
                {pill('wt')}
                <span>3m</span>
              </>
            )
          })
        ]
      }
    ]
  },
  crossOut: {
    control: { kind: 'switch', label: 'Strike through done' },
    text: 'Done tasks get a line through their title.',
    states: [
      {
        l: 'Off',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Write docs', 'done'),
          task('c', 'Ship v2', 'in_progress')
        ]
      },
      {
        l: 'On',
        rows: [
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Write docs', 'done', { x: true }),
          task('c', 'Ship v2', 'in_progress')
        ]
      }
    ]
  },
  showTitle: {
    control: { kind: 'switch', label: 'Title row' },
    text: "Shows the block's title above its tasks. Off = the tasks start right away.",
    states: [
      {
        l: 'On',
        rows: [
          titleRow('t', 'By agent'),
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo')
        ]
      },
      { l: 'Off', rows: [task('a', 'Fix login', 'in_progress'), task('b', 'Plan launch', 'todo')] }
    ]
  },
  collapsible: {
    control: { kind: 'switch', label: 'Collapsible' },
    text: 'Click the title row to fold the block away, and again to open it.',
    states: [
      {
        l: 'Off',
        rows: [
          titleRow('t', 'By agent'),
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo')
        ]
      },
      {
        l: 'On',
        rows: [
          titleRow('t', '▾  By agent'),
          task('a', 'Fix login', 'in_progress'),
          task('b', 'Plan launch', 'todo')
        ]
      },
      { l: 'On · folded', rows: [titleRow('t', '▸  By agent')] }
    ]
  },
  hideWhenEmpty: {
    control: { kind: 'switch', label: 'Hide when empty' },
    text: 'When no task shows, the whole block disappears instead of saying "No tasks".',
    states: [
      {
        l: 'Off',
        rows: [
          titleRow('t', 'By agent'),
          none('z', 'No tasks'),
          titleRow('t2', 'Triage'),
          task('b', 'Plan launch', 'todo')
        ]
      },
      { l: 'On', rows: [titleRow('t2', 'Triage'), task('b', 'Plan launch', 'todo')] }
    ]
  },
  whichProjects: {
    control: {
      kind: 'select',
      label: 'Which projects',
      values: { Active: 'Active & starred', Pick: 'Pick…' }
    },
    text: 'Active = a project with an open tab or a live agent, or one you starred. Pick… = only the projects you choose.',
    states: [
      {
        l: 'Active',
        rows: [
          titleRow('p1', 'SlayZone'),
          task('a', 'Fix login', 'in_progress'),
          titleRow('p2', 'Website'),
          task('b', 'New pricing page', 'in_progress')
        ]
      },
      {
        l: 'All',
        rows: [
          titleRow('p1', 'SlayZone'),
          task('a', 'Fix login', 'in_progress'),
          titleRow('p2', 'Website'),
          task('b', 'New pricing page', 'in_progress'),
          titleRow('p3', 'Docs'),
          task('c', 'Write guides', 'todo')
        ]
      },
      {
        l: 'Pick',
        rows: [titleRow('p3', 'Docs'), task('c', 'Write guides', 'todo')]
      }
    ]
  },
  viewCounts: {
    control: { kind: 'switch', label: 'Show counts' },
    text: "Each view's badge: how many tasks it holds. A view's own settings say what it counts.",
    states: [
      {
        l: 'On',
        rows: [
          task('v1', 'This week', undefined, { meta: pill('4') }),
          task('v2', 'Bugs', undefined, { meta: pill('12') })
        ]
      },
      { l: 'Off', rows: [task('v1', 'This week', undefined), task('v2', 'Bugs', undefined)] }
    ]
  },
  prShow: {
    control: {
      kind: 'select',
      label: 'Show',
      values: { 'Needs me': 'Needs me', All: 'All my PRs' }
    },
    text: 'Needs me = review requests, and your own PRs returned to you. All = every one of your pull requests.',
    states: [
      {
        l: 'Needs me',
        rows: [
          task('r1', 'Add billing API', undefined, { meta: pill('Review') }),
          task('r2', 'Fix sync', undefined, { meta: pill('Changes') })
        ]
      },
      {
        l: 'All',
        rows: [
          task('r1', 'Add billing API', undefined, { meta: pill('Review') }),
          task('r2', 'Fix sync', undefined, { meta: pill('Changes') }),
          task('r3', 'Bump deps', undefined, { meta: pill('Open') })
        ]
      }
    ]
  }
} satisfies Record<string, Scene>

export type ExplainerKey = keyof typeof EXPLAINERS

const ROW_H = 22
const HEADER_H = 20
const PAD = 4
const STEP_MS = 1700
const CARD_W = 300
const rowHeight = (r: Row): number => (r.kind === 'header' ? HEADER_H : ROW_H)

/** The info icon; pointing at it opens the explainer card. */
export function InfoIcon({ k }: { k: ExplainerKey }): React.JSX.Element {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <span
      data-testid={`explainer-${k}`}
      aria-label={`About ${EXPLAINERS[k].control.label}`}
      role="img"
      className="ml-1 inline-grid size-4 shrink-0 cursor-help place-items-center rounded text-muted-foreground/70 hover:text-foreground"
      onMouseEnter={(e) => setAnchor(e.currentTarget)}
      onMouseLeave={() => setAnchor(null)}
    >
      <Info className="size-3.5" />
      {anchor && createPortal(<ExplainerCard k={k} anchor={anchor} />, document.body)}
    </span>
  )
}

/** Where the card goes: left of the settings (else right), top level with the icon. */
function cardPosition(anchor: HTMLElement, height: number): { left: number; top: number } {
  const icon = anchor.getBoundingClientRect()
  const settings = (
    anchor.closest('[data-slot="popover-content"]') ??
    anchor.closest('[data-testid="block-settings"]') ??
    anchor
  ).getBoundingClientRect()
  let left = settings.left - CARD_W - 12
  if (left < 8) left = settings.right + 12
  if (left + CARD_W > window.innerWidth - 8) left = Math.max(8, window.innerWidth - CARD_W - 8)
  let top = icon.top - 14
  if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - 8 - height)
  return { left, top }
}

/** Every row's place in a state: its top, or absent when it isn't in the list then. */
function layout(state: State): Map<string, number> {
  const tops = new Map<string, number>()
  let y = PAD
  for (const r of state.rows) {
    tops.set(r.k, y)
    y += rowHeight(r)
  }
  return tops
}
const listHeight = (state: State): number => state.rows.reduce((h, r) => h + rowHeight(r), PAD * 2)

function ExplainerCard({ k, anchor }: { k: ExplainerKey; anchor: HTMLElement }): React.JSX.Element {
  const scene: Scene = EXPLAINERS[k]
  const [step, setStep] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setStep((i) => (i + 1) % scene.states.length), STEP_MS)
    return () => window.clearInterval(id)
  }, [scene])
  const state = scene.states[step]
  // Every row any state shows, once, in first-seen order; each keeps its element.
  const rows = new Map<string, Row>()
  for (const st of scene.states) for (const r of st.rows) if (!rows.has(r.k)) rows.set(r.k, r)
  const current = new Map(state.rows.map((r) => [r.k, r]))
  const tops = layout(state)
  // The card's height with the tallest list (it doesn't jump while it steps).
  const tallest = Math.max(...scene.states.map(listHeight))
  const textLines = Math.ceil(scene.text.length / 46)
  const estimated = 110 + textLines * 17 + tallest + (scene.ctx ? 18 : 0)
  const { left, top } = cardPosition(anchor, estimated)
  return (
    <div
      role="tooltip"
      data-testid="explainer-card"
      className="pointer-events-none fixed z-[100] rounded-lg border border-border bg-popover p-2.5 shadow-lg animate-in fade-in-0 slide-in-from-bottom-1"
      style={{ left, top, width: CARD_W }}
    >
      <div className="mx-0.5 mt-0.5 mb-1 text-[13px] font-semibold text-foreground">
        {scene.control.label}
      </div>
      <p className="mx-0.5 mb-2.5 text-xs leading-relaxed text-muted-foreground">{scene.text}</p>
      <div className="-mx-2.5 -mb-2.5 rounded-b-lg border-t border-border bg-background p-2.5">
        <ControlReplica control={scene.control} state={state} step={step} />
        {scene.ctx && <div className="mb-1.5 text-[11px] text-muted-foreground">{scene.ctx}</div>}
        <div
          className="relative overflow-hidden rounded-md border border-border bg-sidebar transition-[height] duration-400 ease-out"
          style={{ height: listHeight(state) }}
        >
          {[...rows.values()].map((first) => {
            const r = current.get(first.k) ?? first
            const shown = current.has(first.k)
            return <PreviewRow key={first.k} row={r} top={tops.get(first.k) ?? PAD} shown={shown} />
          })}
        </div>
      </div>
    </div>
  )
}

function PreviewRow({ row, top, shown }: { row: Row; top: number; shown: boolean }) {
  const status = row.status ? STATUS.get(row.status) : undefined
  const Icon = status?.icon
  return (
    <div
      className={cn(
        'absolute inset-x-0 flex items-center gap-1.5 px-2 text-xs text-foreground transition-[top,opacity,padding-left,background-color] duration-500 ease-[cubic-bezier(.3,.7,.2,1)]',
        row.kind === 'header'
          ? 'h-5 text-[9.5px] font-semibold tracking-wider text-muted-foreground uppercase'
          : 'h-[22px]',
        row.kind === 'title' && 'font-semibold',
        row.hl && 'bg-accent',
        !shown && 'opacity-0'
      )}
      style={{ top, paddingLeft: 8 + (row.i ?? 0) * 16 }}
    >
      {row.kind === 'task' && Icon && <Icon className={cn('size-3 shrink-0', status?.iconClass)} />}
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          row.x && 'text-muted-foreground line-through',
          row.kind === 'empty' && 'text-[11px] text-muted-foreground italic'
        )}
      >
        {row.t}
      </span>
      {row.meta && (
        <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
          {row.meta}
        </span>
      )}
    </div>
  )
}

/** The setting's control, showing the value of the preview's state. */
function ControlReplica({
  control,
  state,
  step
}: {
  control: Control
  state: State
  step: number
}): React.JSX.Element {
  const label = (
    <span className="text-[9.5px] font-semibold tracking-wider text-muted-foreground uppercase">
      Preview
    </span>
  )
  if (control.kind === 'conditions') {
    const chips = control.chips[step] ?? []
    return (
      <div className="mb-2 flex flex-col gap-1.5">
        {label}
        <div key={step} className="flex min-h-6 flex-wrap items-center gap-1 animate-in fade-in-0">
          {chips.length === 0 ? (
            <span className="inline-flex h-[22px] items-center rounded border border-dashed border-border px-1.5 text-[11px] text-muted-foreground">
              No conditions
            </span>
          ) : (
            chips.map((c, i) =>
              c === 'or' ? (
                <span key={i} className="text-[11px] text-muted-foreground">
                  or
                </span>
              ) : (
                <span
                  key={i}
                  className="inline-flex h-[22px] items-center rounded border border-border bg-input/30 px-1.5 text-[11px]"
                >
                  {c}
                </span>
              )
            )
          )}
        </div>
      </div>
    )
  }
  const [value, dir] = state.l.split(' · ')
  const text = ('values' in control && control.values?.[value]) || value
  return (
    <div className="mb-2 flex min-h-[26px] items-center justify-between gap-2">
      {label}
      <span className="flex min-w-0 items-center gap-1">
        {control.kind === 'switch' ? (
          <Switch checked={state.l.startsWith('On')} tabIndex={-1} className="scale-[.85]" />
        ) : (
          <>
            <span
              key={`v${step}`}
              className="flex h-6 max-w-[200px] items-center gap-1.5 rounded-md border border-border bg-input/30 px-2 text-[11.5px] whitespace-nowrap animate-in fade-in-0"
            >
              <span className="truncate">{text}</span>
              <ChevronDownIcon className="size-3 opacity-60" />
            </span>
            {control.kind === 'sort' && (
              <span
                key={`d${step}`}
                className="grid size-6 place-items-center rounded-md border border-border bg-input/30 animate-in fade-in-0"
              >
                {(dir ?? 'Asc') === 'Asc' ? (
                  <ArrowUpNarrowWide className="size-3.5" />
                ) : (
                  <ArrowDownWideNarrow className="size-3.5" />
                )}
              </span>
            )}
          </>
        )}
      </span>
    </div>
  )
}
