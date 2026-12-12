import type { RecordActivityEventInput } from '@slayzone/history/server'
import { taskAssignedEvent } from '@slayzone/history/recorder'
import type { PrStatusCause, Task } from '@slayzone/task-contracts'
import { formatEstimate, type EstimateScale } from '@slayzone/projects-contracts'

function toTitleCase(value: string): string {
  return value
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function buildTaskEvent(
  task: Pick<Task, 'id' | 'project_id'>,
  kind: RecordActivityEventInput['kind'],
  summary: string,
  payload?: Record<string, unknown> | null,
  actorType: RecordActivityEventInput['actorType'] = 'user'
): RecordActivityEventInput {
  return {
    entityType: 'task',
    entityId: task.id,
    projectId: task.project_id,
    taskId: task.id,
    kind,
    actorType,
    source: 'task',
    summary,
    payload
  }
}

export function buildTaskCreatedEvents(task: Task): RecordActivityEventInput[] {
  return [
    buildTaskEvent(task, 'task.created', 'Task created', {
      title: task.title,
      status: task.status,
      priority: task.priority
    })
  ]
}

/** An estimate as its entry names it: on the scale, else its points. */
function estimateText(scale: EstimateScale | null, value: number): string {
  return formatEstimate(scale, value) || String(value)
}

/**
 * The entries a task update writes. `statusCause`: the status was moved by something
 * other than a person (the hub's PR watcher) — its entry says so ("Moved by PR #N").
 * `estimateScale`: the task's project's scale, which an estimate entry is worded on
 * (and records, so it reads the same after the project switches scale).
 */
export function buildTaskUpdatedEvents(
  before: Task,
  after: Task,
  statusCause?: PrStatusCause,
  estimateScale: EstimateScale | null = null
): RecordActivityEventInput[] {
  const events: RecordActivityEventInput[] = []

  if (before.title !== after.title) {
    events.push(
      buildTaskEvent(after, 'task.title_changed', 'Title changed', {
        from: before.title,
        to: after.title
      })
    )
  }

  if (before.description !== after.description) {
    events.push(
      buildTaskEvent(after, 'task.description_changed', 'Description updated', {
        beforeLength: before.description?.length ?? 0,
        afterLength: after.description?.length ?? 0,
        beforeFormat: before.description_format,
        afterFormat: after.description_format
      })
    )
  }

  if (before.status !== after.status && statusCause) {
    events.push(
      buildTaskEvent(
        after,
        'task.status_changed',
        `Moved by PR #${statusCause.prNumber}: ${toTitleCase(before.status)} → ${toTitleCase(after.status)}`,
        {
          from: before.status,
          to: after.status,
          pr: { number: statusCause.prNumber, url: statusCause.prUrl }
        },
        'system'
      )
    )
  } else if (before.status !== after.status) {
    events.push(
      buildTaskEvent(
        after,
        'task.status_changed',
        `Status changed from ${toTitleCase(before.status)} to ${toTitleCase(after.status)}`,
        {
          from: before.status,
          to: after.status
        }
      )
    )
  }

  if (before.priority !== after.priority) {
    events.push(
      buildTaskEvent(after, 'task.priority_changed', 'Priority changed', {
        from: before.priority,
        to: after.priority
      })
    )
  }

  const estimateBefore = before.task_size_estimate ?? null
  const estimateAfter = after.task_size_estimate ?? null
  if (estimateBefore !== estimateAfter) {
    const summary =
      estimateAfter === null
        ? 'Task size estimate cleared'
        : estimateBefore === null
          ? `Task size estimate set to ${estimateText(estimateScale, estimateAfter)}`
          : `Task size estimate changed from ${estimateText(estimateScale, estimateBefore)} to ${estimateText(estimateScale, estimateAfter)}`
    events.push(
      buildTaskEvent(after, 'task.estimate_changed', summary, {
        from: estimateBefore,
        to: estimateAfter,
        scale: estimateScale
      })
    )
  }

  if (before.assignee !== after.assignee) {
    events.push(
      buildTaskEvent(after, 'task.assignee_changed', 'Assignee changed', {
        from: before.assignee,
        to: after.assignee
      })
    )
  }

  const assignedBefore = before.assignee_user_id ?? null
  const assignedAfter = after.assignee_user_id ?? null
  if (assignedBefore !== assignedAfter) {
    events.push(
      taskAssignedEvent(
        { id: after.id, projectId: after.project_id },
        { from: assignedBefore, to: assignedAfter }
      )
    )
  }

  if (before.due_date !== after.due_date) {
    events.push(
      buildTaskEvent(after, 'task.due_date_changed', 'Due date changed', {
        from: before.due_date,
        to: after.due_date
      })
    )
  }

  return events
}

/** A move to another project: one entry, filed under the project it moved to. */
export function buildTaskProjectChangedEvents(
  before: Pick<Task, 'id' | 'project_id'>,
  target: { id: string; name: string },
  sourceName: string
): RecordActivityEventInput[] {
  return [
    buildTaskEvent(
      { id: before.id, project_id: target.id },
      'task.project_changed',
      `Moved from ${sourceName} to ${target.name}`,
      { from: before.project_id, to: target.id }
    )
  ]
}

/**
 * A follow-up duplicate: an entry on the copy naming its source, and one on the
 * source naming the copy and where it went.
 */
export function buildTaskDuplicatedEvents(
  source: Pick<Task, 'id' | 'project_id' | 'title'>,
  copy: Pick<Task, 'id' | 'project_id' | 'title'>,
  copyProjectName: string
): RecordActivityEventInput[] {
  return [
    buildTaskEvent(copy, 'task.duplicated', `Duplicated from “${source.title}”`, {
      sourceTaskId: source.id
    }),
    buildTaskEvent(
      source,
      'task.duplicate_created',
      `Duplicated to “${copy.title}” in ${copyProjectName}`,
      { taskId: copy.id, projectId: copy.project_id }
    )
  ]
}

export function buildTaskArchivedEvents(tasks: Task[]): RecordActivityEventInput[] {
  return tasks.map((task) => buildTaskEvent(task, 'task.archived', 'Task archived'))
}

export function buildTaskUnarchivedEvents(task: Task): RecordActivityEventInput[] {
  return [buildTaskEvent(task, 'task.unarchived', 'Task restored from archive')]
}

export function buildTaskDeletedEvents(task: Task): RecordActivityEventInput[] {
  return [buildTaskEvent(task, 'task.deleted', 'Task deleted')]
}

export function buildTaskRestoredEvents(task: Task): RecordActivityEventInput[] {
  return [buildTaskEvent(task, 'task.restored', 'Task restored')]
}

export function buildTaskTagsChangedEvents(
  task: Pick<Task, 'id' | 'project_id'>,
  previousTagIds: string[],
  nextTagIds: string[]
): RecordActivityEventInput[] {
  const previousSet = new Set(previousTagIds)
  const nextSet = new Set(nextTagIds)
  const addedTagIds = nextTagIds.filter((tagId) => !previousSet.has(tagId))
  const removedTagIds = previousTagIds.filter((tagId) => !nextSet.has(tagId))

  if (addedTagIds.length === 0 && removedTagIds.length === 0) {
    return []
  }

  return [
    buildTaskEvent(task, 'task.tags_changed', 'Tags updated', {
      addedTagIds,
      removedTagIds
    })
  ]
}
