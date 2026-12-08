import type { ReactNode } from 'react'
import { AlarmClockOff, Ban, ChevronDown, Clock, Pin } from 'lucide-react'
import { cn, getColumnStatusStyle, PriorityIcon } from '@slayzone/ui'
import { PRIORITY_LABELS } from '@slayzone/tasks'
import type { Task } from '@slayzone/task-contracts'
import type { TasksGroupBy } from '@slayzone/tabs-state'
import type { TaskSection } from '../taskLists'
import { TaskRow } from './rows'
import type { TaskBranchCtx } from './tree-view.types'

export interface SectionHeader {
  label: string
  icon?: ReactNode
}

/** A section's header: the status / priority / project / agent / day it stands for. */
export function sectionHeader(s: TaskSection): SectionHeader | null {
  if (s.label === null) return null
  const g = s.group
  if (g?.isPinned)
    return {
      label: 'Pinned',
      icon: <Pin className="size-3 -rotate-45 fill-current text-muted-foreground/60" />
    }
  if (g?.isTemp)
    return { label: 'Temporary', icon: <Clock className="size-3 text-muted-foreground/60" /> }
  if (g?.isBlocked)
    return { label: 'Blocked', icon: <Ban className="size-3 text-muted-foreground/60" /> }
  if (g?.isSnoozed)
    return {
      label: 'Snoozed',
      icon: <AlarmClockOff className="size-3 text-muted-foreground/60" />
    }
  if (s.kind === 'status') {
    const style = getColumnStatusStyle(s.key, null)
    const Icon = style?.icon
    return {
      label: style?.label ?? s.key,
      icon: Icon ? <Icon className={cn('size-3', style?.iconClass)} /> : undefined
    }
  }
  if (s.kind === 'priority') {
    const p = Number(s.key.slice(1))
    return {
      label: PRIORITY_LABELS[p as keyof typeof PRIORITY_LABELS] ?? s.key,
      icon: <PriorityIcon priority={p} className="size-3" />
    }
  }
  if (s.kind === 'project')
    return {
      label: s.label,
      icon: (
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: s.color }}
        />
      )
    }
  return { label: s.label }
}

/**
 * A Tasks block's rows in their sections (one headerless section when ungrouped). Rows
 * are the tree's own task rows, outside drag-and-drop, each led by its project's color
 * dot. Which sections are folded is the host's (kept across reloads and space switches).
 * A nested section (`roots`, see `nestSections`) draws its sub-tasks under their parents
 * as the tree does, from `ctx.childrenByParent` (folded parents left out of it).
 */
export function TaskSections({
  sections,
  groupBy,
  ctx,
  collapsed,
  onToggle
}: {
  sections: TaskSection[]
  groupBy: TasksGroupBy
  ctx: TaskBranchCtx
  /** The keys of the folded sections. */
  collapsed: ReadonlySet<string>
  onToggle: (sectionKey: string, collapsed: boolean) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-testid="space-task-list" data-group-by={groupBy}>
      {sections.map((s) => {
        const header = sectionHeader(s)
        const isCollapsed = header !== null && collapsed.has(s.key)
        return (
          <section key={s.key} data-testid="space-task-group" data-group-key={s.key}>
            {header && (
              <ListHeader
                label={header.label}
                count={s.tasks.length}
                icon={header.icon}
                tone={s.tone}
                collapsed={isCollapsed}
                onToggle={() => onToggle(s.key, !isCollapsed)}
              />
            )}
            {!isCollapsed &&
              sectionRows(s, ctx.childrenByParent).map((row) => (
                <TaskRow
                  key={row.task.id}
                  task={row.task}
                  depth={row.depth}
                  ancestorFlags={row.ancestorFlags}
                  inTempGroup
                  inPinnedGroup={s.group?.isPinned === true}
                  ctx={ctx}
                />
              ))}
          </section>
        )
      })}
    </div>
  )
}

interface SectionRow {
  task: Task
  depth: number
  ancestorFlags: boolean[]
}

/**
 * A section's rows top to bottom: flat at depth 0, or (nested) each top-level row at
 * depth 1 with its sub-tasks walked under it, as the tree lays them out.
 */
export function sectionRows(
  section: TaskSection,
  childrenByParent: ReadonlyMap<string, Task[]>
): SectionRow[] {
  if (!section.roots) return section.tasks.map((task) => ({ task, depth: 0, ancestorFlags: [] }))
  const rows: SectionRow[] = []
  const walk = (task: Task, depth: number, ancestorFlags: boolean[]): void => {
    rows.push({ task, depth, ancestorFlags })
    const kids = childrenByParent.get(task.id) ?? []
    kids.forEach((k, i) => walk(k, depth + 1, [...ancestorFlags, i < kids.length - 1]))
  }
  // Top-level rows have no guide between them (`guideRootDepth`).
  for (const t of section.roots) walk(t, 1, [false])
  return rows
}

function ListHeader({
  label,
  count,
  icon,
  tone,
  collapsed,
  onToggle
}: {
  label: string
  count: number
  icon?: ReactNode
  tone?: 'warning'
  collapsed: boolean
  onToggle: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      className={cn(
        'flex w-full items-center gap-1.5 px-2 pt-2 pb-1 text-left text-[11px] font-medium uppercase tracking-wider transition-colors hover:text-foreground',
        tone === 'warning' ? 'text-warning-foreground' : 'text-muted-foreground/60'
      )}
    >
      <ChevronDown className={cn('size-3 transition-transform', collapsed && '-rotate-90')} />
      {icon}
      <span className="truncate">
        {label} · {count}
      </span>
    </button>
  )
}
