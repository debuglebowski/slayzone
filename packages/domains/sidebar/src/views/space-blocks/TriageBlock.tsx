import { ListChecks } from 'lucide-react'
import { triageTasks, type Task } from '@slayzone/task-contracts'
import { cn, useNow } from '@slayzone/ui'
import { blockTitle, useTabStore, type TriageBlock as TriageBlockDef } from '@slayzone/tabs-state'
import {
  findTriageViewId,
  openTriageView,
  triageAge,
  useTriageSelection
} from '@slayzone/tasks/triage'
import type { SidebarViewContext } from '../types'
import { BlockFrame, type BlockHost } from './BlockFrame'

/**
 * A space's Triage block: new tasks in triage (`triageTasks`, the Triage view's rule),
 * of every project or a few, from the sidebar's board.
 *
 * - **List**: "TRIAGE · n", then a row per task (project dot, title, age), newest first,
 *   at most `limit`, then "N more".
 * - **One row**: like a Views block row: the icon, the title, the count.
 *
 * A row opens the Triage view at that task; "N more" and the one row open it as it is
 * (`openTriageView`).
 */
export function TriageBlock({
  block,
  host,
  ctx
}: {
  block: TriageBlockDef
  host: BlockHost
  ctx: SidebarViewContext
}): React.JSX.Element | null {
  // A minute's clock: a lapsed snooze brings its task back.
  const now = useNow(60_000)
  const selected = useTriageSelection()
  const views = useTabStore((s) => s.views)
  const viewShown = useTabStore((s) =>
    s.activeView === 'tabs' && s.tabs[s.activeTabIndex]?.type === 'home' ? s.activeViewId : null
  )
  const { style, limit, projectIds } = block.config
  const rows: Task[] = triageTasks(
    ctx.tasks,
    ctx.columnsByProjectId ?? new Map(),
    new Date(now),
    projectIds ?? []
  )
  const colorOf = new Map(ctx.projects.map((p) => [p.id, p.color]))
  const inView = viewShown !== null && viewShown === findTriageViewId(views)
  const open = (taskId?: string): void => {
    if (!host.preview) openTriageView(taskId)
  }

  if (style === 'row')
    return (
      <BlockFrame
        block={{ ...block, showTitle: false }}
        host={host}
        empty={rows.length === 0 && block.hideWhenEmpty}
        emptyText="Triage is clear"
        className="mb-3"
      >
        <button
          type="button"
          data-testid="sidebar-triage-open"
          data-active={inView}
          onClick={() => open()}
          className={cn(
            'mx-1 flex h-8 w-[calc(100%-0.5rem)] items-center gap-2 rounded-md px-2 text-left text-sm text-foreground transition-colors',
            inView ? 'bg-accent' : 'hover:bg-accent/50'
          )}
        >
          <ListChecks className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{blockTitle(block)}</span>
          {rows.length > 0 && (
            <span
              data-testid="sidebar-triage-count"
              data-count={rows.length}
              className="shrink-0 rounded-full bg-warning/15 px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-warning-foreground"
            >
              {rows.length}
            </span>
          )}
        </button>
      </BlockFrame>
    )

  const shown = rows.slice(0, limit)
  const more = rows.length - shown.length
  return (
    <BlockFrame
      block={block}
      host={host}
      count={rows.length}
      empty={rows.length === 0}
      emptyText="Triage is clear"
      tone="warning"
      className="mb-3 rounded-lg bg-surface-1 pb-1"
    >
      <div data-testid="sidebar-triage" className="flex flex-col">
        {shown.map((task) => (
          <button
            key={task.id}
            type="button"
            data-testid="sidebar-triage-row"
            data-task-id={task.id}
            data-active={inView && selected === task.id}
            title={task.title}
            onClick={() => open(task.id)}
            className={cn(
              'mx-1 flex h-8 w-[calc(100%-0.5rem)] items-center gap-2 rounded-md px-2 text-left text-sm text-foreground transition-colors',
              inView && selected === task.id ? 'bg-accent' : 'hover:bg-accent/50'
            )}
          >
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: colorOf.get(task.project_id) }}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate">{task.title}</span>
            <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
              {triageAge(task.created_at, now)}
            </span>
          </button>
        ))}
        {more > 0 && (
          <button
            type="button"
            data-testid="sidebar-triage-more"
            onClick={() => open()}
            className="mx-1 flex h-7 w-[calc(100%-0.5rem)] items-center rounded-md pr-2 pl-[26px] text-left text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
          >
            {more} more
          </button>
        )}
      </div>
    </BlockFrame>
  )
}
