import { createContext, use, type ReactNode } from 'react'
import {
  AutomationEditHost,
  AutomationRefChip,
  requestAutomationEdit
} from '@slayzone/automations/client/refs'
import { isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import {
  refHref,
  resolveIdRef,
  RefOpenerContext,
  RefRendererContext,
  RefSuggestContext,
  type RefOpener,
  type RefSuggester,
  type RefSuggestion,
  type RefRenderer,
  type RefRendererProps
} from '@slayzone/refs/client'
import { useTabStore } from '@slayzone/tabs-state'
import type { Tag } from '@slayzone/tags/shared'
import { ArtifactRefChip } from '@slayzone/task-artifacts/client/refs'
import type { Task } from '@slayzone/task-contracts'
import {
  PanelRef,
  ProcessRef,
  ProjectRefChip,
  resolveTaskRef,
  TagRefChip,
  TaskRefChip,
  ViewRefChip
} from '@slayzone/task/client/refs'
import { sendTaskPaneEvent } from '@slayzone/task/client/taskPaneEvents'
import { useFilterStore } from '@slayzone/tasks/client'
import { CommitRefChip, focusCommit, PrRefChip } from '@slayzone/worktrees/client/refs'
import { openReviewsView } from '@slayzone/worktrees/client/reviews'
import { useStableCallback } from '@slayzone/ui'

/**
 * The app's references (`@slayzone/refs`): one renderer and one opener for every kind,
 * composed from each domain's chip, over every hub's tasks, projects and tags (a chat on
 * one hub names a task on another). Text surfaces (chat, Inbox, artifacts, terminal) only
 * find references; this decides what they show and where a click goes.
 */

export interface AppRefData {
  tasks: readonly Task[]
  projects: readonly Project[]
  tags: readonly Tag[]
  hubIdByTask: ReadonlyMap<string, string>
}

const AppRefDataContext = createContext<AppRefData>({
  tasks: [],
  projects: [],
  tags: [],
  hubIdByTask: new Map()
})

function byRef<T extends { id: string }>(ref: string, rows: readonly T[]): T | undefined {
  const id = resolveIdRef(
    ref.toLowerCase(),
    rows.map((r) => r.id)
  )
  return id ? rows.find((r) => r.id === id) : undefined
}

function AppRef(props: RefRendererProps): ReactNode {
  const { target, label, fallback } = props
  const data = use(AppRefDataContext)
  const views = useTabStore((s) => s.views)
  switch (target.kind) {
    case 'task': {
      const task = resolveTaskRef(target.ref, data.tasks)
      if (!task) return fallback
      return (
        <TaskRefChip
          task={task}
          projects={data.projects}
          tasks={data.tasks}
          hubId={data.hubIdByTask.get(task.id) ?? null}
          label={label}
        />
      )
    }
    case 'project': {
      const project = byRef(target.ref, data.projects)
      return project ? (
        <ProjectRefChip project={project} tasks={data.tasks} label={label} />
      ) : (
        fallback
      )
    }
    case 'tag': {
      const tag = byRef(target.ref, data.tags)
      return tag ? <TagRefChip tag={tag} projects={data.projects} label={label} /> : fallback
    }
    case 'view': {
      const ref = target.ref.toLowerCase()
      const view = views.find((v) => v.id === ref || v.id === `view-${ref}`) ?? byRef(ref, views)
      return view ? <ViewRefChip view={view} label={label} /> : fallback
    }
    case 'panel':
      return <PanelRef {...props} />
    case 'process':
      return <ProcessRef {...props} />
    case 'artifact':
      return <ArtifactRefChip {...props} />
    case 'automation':
      return <AutomationRefChip {...props} />
    case 'pr':
      return <PrRefChip target={target} label={label} />
    case 'commit':
      return <CommitRefChip target={target} label={label} />
  }
}

const renderRef: RefRenderer = (props) => <AppRef {...props} />

/** How well a name matches what was typed: a prefix, a word's start, anywhere; 0: no match. */
function matchScore(name: string, query: string): number {
  const n = name.toLowerCase()
  if (n.startsWith(query)) return 3
  if (n.includes(` ${query}`)) return 2
  return n.includes(query) ? 1 : 0
}

/** The composer's `@`: tasks first (open before done), then projects and views. */
export function suggestRefs(
  data: AppRefData,
  views: readonly { id: string; name: string }[],
  rawQuery: string,
  limit: number
): RefSuggestion[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return []
  const projectById = new Map(data.projects.map((p) => [p.id, p]))
  const scored: { s: RefSuggestion; score: number }[] = []
  for (const t of data.tasks) {
    if (t.archived_at) continue
    const score = matchScore(t.title, query)
    if (score)
      scored.push({
        s: {
          target: { kind: 'task', ref: t.id },
          label: t.title,
          detail: projectById.get(t.project_id)?.name
        },
        score:
          score * 10 +
          (isCompletedStatus(t.status, projectById.get(t.project_id)?.columns_config) ? 0 : 1)
      })
  }
  for (const p of data.projects) {
    const score = matchScore(p.name, query)
    if (score)
      scored.push({
        s: { target: { kind: 'project', ref: p.id }, label: p.name, detail: 'Project' },
        score: score * 10
      })
  }
  for (const v of views) {
    const score = matchScore(v.name, query)
    if (score)
      scored.push({
        s: { target: { kind: 'view', ref: v.id }, label: v.name, detail: 'View' },
        score: score * 10
      })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.s.label.localeCompare(b.s.label))
    .slice(0, limit)
    .map((x) => x.s)
}

export interface AppRefsProps {
  data: AppRefData
  openTask: (taskId: string) => void
  openTaskInBackground: (taskId: string) => void
  openExternal: (url: string) => void
  children: ReactNode
}

export function AppRefs({
  data,
  openTask,
  openTaskInBackground,
  openExternal,
  children
}: AppRefsProps): React.JSX.Element {
  const openProject = (projectId: string): void => {
    useTabStore.getState().selectProject(projectId)
    useTabStore.getState().openProjectView(projectId)
  }
  /** Show a task's tab, then hand its page an event (held until the page mounts). */
  const inTask = (taskId: string, send: () => void): void => {
    openTask(taskId)
    send()
  }
  // The opener and suggester read the newest board, but stay the same functions: every
  // task page reads them (its terminal, its editor, each chip), so a new identity per
  // board change re-rendered the terminal and editor of every open tab.
  const open: RefOpener = useStableCallback((target, opts = {}) => {
    switch (target.kind) {
      case 'task': {
        const id = resolveTaskRef(target.ref, data.tasks)?.id ?? target.ref
        if (opts.background) openTaskInBackground(id)
        else openTask(id)
        return
      }
      case 'project': {
        const project = byRef(target.ref, data.projects)
        if (project) openProject(project.id)
        return
      }
      case 'tag': {
        const tag = byRef(target.ref, data.tags)
        if (!tag) return
        const filters = useFilterStore.getState()
        const current = filters.filters[tag.project_id]
        if (current) filters.setFilter(tag.project_id, { ...current, tagIds: [tag.id] })
        openProject(tag.project_id)
        return
      }
      case 'view': {
        const ref = target.ref.toLowerCase()
        const views = useTabStore.getState().views
        const view = views.find((v) => v.id === ref || v.id === `view-${ref}`) ?? byRef(ref, views)
        if (view) useTabStore.getState().openView(view.id)
        return
      }
      case 'panel': {
        const taskId = opts.taskId
        if (!taskId) return
        inTask(taskId, () =>
          sendTaskPaneEvent({
            kind: 'open-panel',
            payload: { taskId, panelId: target.ref }
          })
        )
        return
      }
      case 'process': {
        const taskId = opts.taskId
        if (!taskId) return
        inTask(taskId, () =>
          sendTaskPaneEvent({ kind: 'focus-process', payload: { taskId, processId: target.ref } })
        )
        return
      }
      case 'artifact': {
        const taskId = opts.taskId
        if (!taskId) return
        inTask(taskId, () =>
          sendTaskPaneEvent({ kind: 'open-artifact', payload: { taskId, artifactId: target.ref } })
        )
        return
      }
      case 'automation':
        requestAutomationEdit(target.ref, opts.hubId ?? null)
        return
      case 'pr':
        if (target.repo) openReviewsView(refHref(target))
        return
      case 'commit': {
        const taskId = opts.taskId
        if (taskId) {
          focusCommit(taskId, target.ref)
          inTask(taskId, () =>
            sendTaskPaneEvent({ kind: 'open-panel', payload: { taskId, panelId: 'diff' } })
          )
        } else if (target.repo) openExternal(refHref(target))
      }
    }
  })
  const suggest: RefSuggester = useStableCallback((query, limit) =>
    suggestRefs(data, useTabStore.getState().views, query, limit)
  )
  return (
    <AppRefDataContext value={data}>
      <RefRendererContext value={renderRef}>
        <RefOpenerContext value={open}>
          <RefSuggestContext value={suggest}>
            {children}
            <AutomationEditHost />
          </RefSuggestContext>
        </RefOpenerContext>
      </RefRendererContext>
    </AppRefDataContext>
  )
}
