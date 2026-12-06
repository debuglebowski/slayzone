import { useState } from 'react'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useNow } from '@slayzone/ui'
import { useSidebarSnapshot } from '../views/sidebar-snapshot'
import type { SidebarViewContext } from '../views/types'
import {
  MOCK_OPEN_ASKS,
  MOCK_PROJECTS,
  MOCK_REVIEW_ROWS,
  MOCK_REVIEW_VIEWER,
  MOCK_STATUS_LINES,
  mockTasks
} from './mock-data'

const NOOP = (): void => {
  // Read-only preview: no action does anything.
}

export const MOCK_AGENT_STATES: Record<string, TerminalState> = {
  'mock-a:mock-a': 'running',
  'mock-e:mock-e': 'running',
  'mock-c:mock-c': 'idle'
}

function mockContext(now: number): SidebarViewContext {
  const tasks = mockTasks(now)
  return {
    projects: MOCK_PROJECTS,
    tasks,
    selectedProjectId: MOCK_PROJECTS[0].id,
    sessionTaskIds: new Set(['mock-a', 'mock-e']),
    doneTaskIds: new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id)),
    blockedTaskIds: new Set(tasks.filter((t) => t.is_blocked).map((t) => t.id)),
    taskStatusLines: MOCK_STATUS_LINES,
    taskOpenAsks: MOCK_OPEN_ASKS,
    reviewsPreview: { rows: MOCK_REVIEW_ROWS, viewer: MOCK_REVIEW_VIEWER },
    openAsks: tasks
      .filter((t) => MOCK_OPEN_ASKS.has(t.id))
      .map((t) => ({ taskId: t.id, projectId: t.project_id })),
    onSelectProject: NOOP,
    onProjectSettings: NOOP,
    onReorderProjects: NOOP
  }
}

/** The real sidebar's data with every action stripped: the preview never changes data. */
function readOnly(ctx: SidebarViewContext): SidebarViewContext {
  return {
    projects: ctx.projects,
    tasks: ctx.tasks,
    selectedProjectId: ctx.selectedProjectId,
    sessionTaskIds: ctx.sessionTaskIds,
    taskProgress: ctx.taskProgress,
    doneTaskIds: ctx.doneTaskIds,
    columnsByProjectId: ctx.columnsByProjectId,
    tags: ctx.tags,
    taskTags: ctx.taskTags,
    blockedTaskIds: ctx.blockedTaskIds,
    taskStatusLines: ctx.taskStatusLines,
    taskOpenAsks: ctx.taskOpenAsks,
    openAsks: ctx.openAsks,
    onSelectProject: NOOP,
    onProjectSettings: NOOP,
    onReorderProjects: NOOP
  }
}

export type PreviewSource = 'mock' | 'real'

/**
 * What the builder's previews draw: sample data, or the real sidebar's last data (from
 * the live tree; null until the tree sidebar has rendered once) with every action
 * stripped. `agentStates` is set for mock data only (real data reads the live ones).
 */
export function usePreviewData(source: PreviewSource): {
  ctx: SidebarViewContext | null
  agentStates: Record<string, TerminalState> | undefined
  /** The real sidebar's data, for the block settings' project and tag lists. */
  real: SidebarViewContext | null
} {
  const snapshot = useSidebarSnapshot()
  const now = useNow(60_000)
  const [mock] = useState(() => mockContext(now))
  if (source === 'mock') return { ctx: mock, agentStates: MOCK_AGENT_STATES, real: snapshot }
  return { ctx: snapshot ? readOnly(snapshot) : null, agentStates: undefined, real: snapshot }
}
