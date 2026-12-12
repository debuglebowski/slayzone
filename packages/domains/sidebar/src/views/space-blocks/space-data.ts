import { useMemo } from 'react'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { useTabStore } from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../types'

/**
 * What every block of a space derives from the sidebar's data the same way: which
 * tasks have open tabs (and in what order), the active task, pinned / collapsed tasks,
 * the active projects. Computed once per sidebar and handed to each block.
 */
export interface SpaceData {
  sortedProjects: Project[]
  /** Projects with an open task tab or a live agent, or starred (the tree's "active"). */
  activeProjectIds: Set<string>
  openTabTaskIds: Set<string>
  /** Open task tabs in tab-bar order. */
  openTabOrder: string[]
  activeTaskId: string | null
  pinnedSet: Set<string>
  collapsedSet: Set<string>
  tasksById: Map<string, Task>
  projectsById: Map<string, { name: string; color: string }>
}

const EMPTY_SESSION_TASK_IDS = new Set<string>()

export function useSpaceData(ctx: SidebarViewContext): SpaceData {
  const { projects, tasks } = ctx
  const sessionTaskIds = ctx.sessionTaskIds ?? EMPTY_SESSION_TASK_IDS
  const tabs = useTabStore((s) => s.tabs)
  const activeTaskId = useTabStore((s) => {
    const tab = s.tabs[s.activeTabIndex]
    return tab?.type === 'task' ? tab.taskId : null
  })
  const openTabOrder = useMemo(
    () => tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : [])),
    [tabs]
  )
  const openTabTaskIds = useMemo(() => new Set(openTabOrder), [openTabOrder])
  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [projects]
  )
  const tasksById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  // Pinned / collapsed are task-intrinsic columns (tasks.pinned / tree_collapsed) —
  // derived straight from the task list so optimistic updates flow through.
  const pinnedSet = useMemo(() => new Set(tasks.filter((t) => t.pinned).map((t) => t.id)), [tasks])
  const collapsedSet = useMemo(
    () => new Set(tasks.filter((t) => t.tree_collapsed).map((t) => t.id)),
    [tasks]
  )
  const activeProjectIds = useMemo(() => {
    const set = new Set<string>()
    for (const id of openTabTaskIds) {
      const pid = tasksById.get(id)?.project_id
      if (pid) set.add(pid)
    }
    for (const id of sessionTaskIds) {
      const pid = tasksById.get(id)?.project_id
      if (pid) set.add(pid)
    }
    for (const p of projects) if (p.starred) set.add(p.id)
    return set
  }, [tasksById, openTabTaskIds, sessionTaskIds, projects])
  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, { name: p.name, color: p.color }])),
    [projects]
  )
  return {
    sortedProjects,
    activeProjectIds,
    openTabTaskIds,
    openTabOrder,
    activeTaskId,
    pinnedSet,
    collapsedSet,
    tasksById,
    projectsById
  }
}

/** Task id → resolved tags in tag order; empty when tags aren't shown, so rows skip it. */
export function useTagsByTaskId(
  show: boolean,
  tags: Tag[] | undefined,
  taskTags: Map<string, string[]> | undefined
): Map<string, Tag[]> {
  return useMemo(() => {
    const out = new Map<string, Tag[]>()
    if (!show || !tags || !taskTags) return out
    for (const [taskId, tagIds] of taskTags) {
      if (tagIds.length === 0) continue
      const idSet = new Set(tagIds)
      const resolved = tags.filter((t) => idSet.has(t.id))
      if (resolved.length > 0) out.set(taskId, resolved)
    }
    return out
  }, [show, tags, taskTags])
}

/** The main agent session state of a task (`taskId:taskId`). */
export const mainStateOf =
  (states: Record<string, TerminalState>) =>
  (taskId: string, tabId = taskId): TerminalState | undefined =>
    states[`${taskId}:${tabId}`]
