export type ActivityEntityType = 'task' | 'automation_run'
export type ActivityActorType = 'user' | 'automation' | 'system'
export type ActivitySource = 'task' | 'automations'

/**
 * Every kind of activity event, newest last. Append a kind here AND leave it out of
 * LEGACY_ACTIVITY_EVENT_KINDS: an app from before `ListTaskHistoryOptions.kinds` throws
 * on a kind it does not know, so the hub never sends it one.
 */
export const ACTIVITY_EVENT_KINDS = [
  'task.created',
  'task.title_changed',
  'task.description_changed',
  'task.status_changed',
  'task.priority_changed',
  'task.estimate_changed',
  'task.assignee_changed',
  'task.assigned',
  'task.due_date_changed',
  'task.tags_changed',
  'task.project_changed',
  'task.duplicated',
  'task.duplicate_created',
  'task.archived',
  'task.unarchived',
  'task.deleted',
  'task.restored',
  'task.triaged',
  'automation.run_succeeded',
  'automation.run_failed'
] as const

export type ActivityEventKind = (typeof ACTIVITY_EVENT_KINDS)[number]

/**
 * The kinds an app from before `ListTaskHistoryOptions.kinds` can draw. Its History
 * panel switches over exactly these and throws on any other, so `history.listForTask`
 * without `kinds` answers only these. Frozen: a new kind never goes here.
 */
export const LEGACY_ACTIVITY_EVENT_KINDS: readonly ActivityEventKind[] = [
  'task.created',
  'task.title_changed',
  'task.description_changed',
  'task.status_changed',
  'task.priority_changed',
  'task.assignee_changed',
  'task.assigned',
  'task.due_date_changed',
  'task.tags_changed',
  'task.project_changed',
  'task.duplicated',
  'task.duplicate_created',
  'task.archived',
  'task.unarchived',
  'task.deleted',
  'task.restored',
  'automation.run_succeeded',
  'automation.run_failed'
]

/**
 * Why a `task.assigned` entry was written by the hub rather than by someone choosing:
 * the person left the project, or the task moved to a project they are not in.
 */
export type TaskAssignedReason = 'removed_from_project' | 'moved'

/** `task.assigned` payload: hub user ids (null: nobody). */
export interface TaskAssignedPayload {
  from: string | null
  to: string | null
  reason?: TaskAssignedReason
}

export interface ActivityEvent {
  id: string
  entityType: ActivityEntityType
  entityId: string
  projectId: string | null
  taskId: string | null
  kind: ActivityEventKind
  actorType: ActivityActorType
  source: ActivitySource
  summary: string
  payload: Record<string, unknown> | null
  createdAt: string
}

export interface ActivityEventCursor {
  createdAt: string
  id: string
}

export interface ListTaskHistoryOptions {
  limit?: number
  before?: ActivityEventCursor | null
  /**
   * The kinds the caller can draw (send ACTIVITY_EVENT_KINDS). Unset: only
   * LEGACY_ACTIVITY_EVENT_KINDS, what an app from before this option draws. A kind the
   * hub does not know matches nothing.
   */
  kinds?: readonly string[]
}

export interface ListTaskHistoryResult {
  events: ActivityEvent[]
  nextCursor: ActivityEventCursor | null
}

export interface AutomationActionRun {
  id: string
  runId: string
  automationId: string
  taskId: string | null
  projectId: string | null
  actionIndex: number
  actionType: string
  command: string
  status: 'running' | 'success' | 'error'
  outputTail: string | null
  error: string | null
  startedAt: string
  completedAt: string | null
  durationMs: number | null
}
