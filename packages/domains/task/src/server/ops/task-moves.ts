import { assertPathSafeId } from '@slayzone/platform/safe-path'
import { emitTaskMovesChanged } from '../task-moves-events.js'
import { emitTaskAccessChanged } from '../events.js'
import {
  snapshotCopyFiles,
  copySnapshotRoot,
  dropCopySnapshot,
  copyArtifactDirectory
} from '../copy-snapshot-files'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { copiedTaskBundle, copyImportId } from '../../shared/task-copy-bundle'
import { randomUUID } from 'node:crypto'
import type { SlayzoneDb } from '@slayzone/platform'
import type { RecordActivityEventInput } from '@slayzone/history/server'
import { getDefaultStatus, isKnownStatus, parseColumnsConfig } from '@slayzone/projects-contracts'
import path from 'node:path'
import { isMachineLocalSetting, settingScope } from '@slayzone/settings-core/server'
import {
  getProjectFolderHost,
  parseProject,
  projectFolders,
  projectIconsDirOf,
  projectMovingSql,
  unlinkProjectIconFiles
} from '@slayzone/projects/server'
import {
  nextTaskMoveStep,
  TASK_MOVE_LOCKING_STATUSES,
  TASK_MOVE_STEPS,
  TASK_MOVE_TABLES,
  PROJECT_MOVE_TABLES,
  type BeginProjectMoveInput,
  type ProjectMoveBundle,
  type BeginTaskMoveInput,
  type CrossHubMovePreview,
  type ImportTaskMoveInput,
  type TaskMoveBundle,
  type TaskRemoteBlocker,
  type TaskMove,
  type TaskMoveRedirects,
  type TaskMoveScope,
  type ProjectMoveRedirects,
  type ProjectMovePreview,
  type TaskMoveStatus,
  type TaskMoveStep
} from '@slayzone/task-contracts'
import { buildTaskProjectChangedEvents, buildTaskUpdatedEvents } from '../history.js'
import { artifactsDirOf, artifactTaskDir } from '../artifact-paths.js'
import { getRuntimeAdapters, parseTask } from './shared.js'
import { taskMoveSessionsOrNull } from './task-move-sessions.js'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from '../task-txns.js'

/**
 * The source hub's side of moving tasks to another hub (slice 3a): the move's
 * journal, the lock it holds, the redirects it leaves. The app runs the steps
 * (`TASK_MOVE_STEPS`) and records each one here, so a paused or interrupted move
 * resumes from any device. Every operation is safe to repeat.
 */

/** A move operation the move's state does not allow (advance a paused move, …). */
export class TaskMoveStateError extends Error {
  override name = 'TaskMoveStateError'
}
/** No move with that id on this hub. */
export class TaskMoveNotFoundError extends Error {
  override name = 'TaskMoveNotFoundError'
  constructor(id: string) {
    super(`No task move ${id} on this hub`)
  }
}
/** A task the move names is already being moved by an unfinished move. */
export class TaskAlreadyMovingError extends Error {
  override name = 'TaskAlreadyMovingError'
}
/** The move cannot start: a task is missing, or linked to an integration. */
export class TaskMoveRefusedError extends Error {
  override name = 'TaskMoveRefusedError'
}

interface MoveRow {
  id: string
  direction: 'out' | 'in'
  mode: 'move' | 'copy'
  runner_requested: number
  runner_action: TaskMove['runnerAction']
  copy_bundle: string | null
  copy_ids: string | null
  scope: TaskMoveScope
  project_id: string | null
  peer_hub_id: string
  target_project_id: string
  root_task_ids: string
  include_subtasks: number
  include_sessions: number
  step: TaskMoveStep
  status: TaskMoveStatus
  error: string | null
  progress: string | null
  created_at: number
  updated_at: number
}

const placeholders = (n: number): string => Array(n).fill('?').join(', ')
const LOCKING_SQL = `(${TASK_MOVE_LOCKING_STATUSES.map((s) => `'${s}'`).join(', ')})`

async function toMove(db: SlayzoneDb, row: MoveRow): Promise<TaskMove> {
  const tasks = await db.all<{ task_id: string }>(
    'SELECT task_id FROM task_move_tasks WHERE move_id = ? ORDER BY rowid',
    [row.id]
  )
  return {
    id: row.id,
    direction: row.direction,
    mode: row.mode,
    runnerRequested: row.runner_requested === 1,
    runnerAction: row.runner_action,
    ...(row.copy_ids ? { copyIds: JSON.parse(row.copy_ids) as Record<string, string> } : {}),
    scope: row.scope,
    projectId: row.project_id,
    peerHubId: row.peer_hub_id,
    targetProjectId: row.target_project_id,
    rootTaskIds: JSON.parse(row.root_task_ids) as string[],
    taskIds: tasks.map((t) => t.task_id),
    includeSubtasks: row.include_subtasks === 1,
    includeSessions: row.include_sessions === 1,
    step: row.step,
    status: row.status,
    error: row.error,
    progress: row.progress ? (JSON.parse(row.progress) as TaskMove['progress']) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export async function getTaskMove(db: SlayzoneDb, id: string): Promise<TaskMove> {
  const row = await db.get<MoveRow>('SELECT * FROM task_moves WHERE id = ?', [id])
  if (!row) throw new TaskMoveNotFoundError(id)
  return toMove(db, row)
}

export async function listTaskMoves(
  db: SlayzoneDb,
  opts: { statuses?: readonly TaskMoveStatus[] } = {}
): Promise<TaskMove[]> {
  const statuses = opts.statuses ?? []
  const rows = statuses.length
    ? await db.all<MoveRow>(
        `SELECT * FROM task_moves WHERE status IN (${placeholders(statuses.length)}) ORDER BY created_at`,
        [...statuses]
      )
    : await db.all<MoveRow>('SELECT * FROM task_moves ORDER BY created_at')
  return Promise.all(rows.map((r) => toMove(db, r)))
}

/**
 * Begin moving `taskIds` (and, unless left behind, their subtrees — archived and
 * deleted subtasks too) to `targetProjectId` on `targetHubId`: the journal row, the
 * lock on every task, and every agent of those tasks stopped. The move then waits at
 * its `export` step. Refused for a task linked to an integration (its connection
 * lives on this hub) or one already being moved.
 */
export async function beginTaskMove(
  db: SlayzoneDb,
  input: BeginTaskMoveInput,
  opts: { createdBy?: string | null; dataRoot?: string } = {}
): Promise<TaskMove> {
  const id = input.id ?? randomUUID()
  const existing = await db.get<MoveRow>('SELECT * FROM task_moves WHERE id = ?', [id])
  if (existing) return toMove(db, existing)

  const rootIds = [...new Set(input.taskIds)]
  const roots = await db.all<{ id: string }>(
    `SELECT id FROM tasks WHERE id IN (${placeholders(rootIds.length)})`,
    rootIds
  )
  if (roots.length !== rootIds.length) {
    const found = new Set(roots.map((r) => r.id))
    throw new TaskMoveRefusedError(
      `Task not found: ${rootIds.filter((t) => !found.has(t)).join(', ')}`
    )
  }
  const includeSubtasks = input.includeSubtasks ?? true
  const taskIds = includeSubtasks
    ? (
        await db.all<{ id: string }>(
          `WITH RECURSIVE sub(id) AS (
             SELECT id FROM tasks WHERE id IN (${placeholders(rootIds.length)})
             UNION
             SELECT t.id FROM tasks t JOIN sub s ON t.parent_id = s.id
           )
           SELECT id FROM sub`,
          rootIds
        )
      ).map((r) => r.id)
    : rootIds

  const linked = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM external_links WHERE task_id IN (${placeholders(taskIds.length)})`,
    taskIds
  )
  if ((linked?.n ?? 0) > 0)
    throw new TaskMoveRefusedError(
      'A task is linked to an integration on this hub. Unlink it before moving it to another hub.'
    )

  const result = await db.namedTxn('task:begin-move', {
    id,
    peerHubId: input.targetHubId,
    targetProjectId: input.targetProjectId,
    rootTaskIds: rootIds,
    taskIds,
    includeSubtasks,
    mode: input.mode,
    requestRunner: input.requestRunner,
    includeSessions: input.mode === 'copy' ? false : (input.includeSessions ?? true),
    scope: 'task',
    projectId: null,
    createdBy: opts.createdBy ?? null,
    now: Date.now()
  })
  emitTaskMovesChanged()
  if (result.outcome === 'conflict')
    throw new TaskAlreadyMovingError(
      `Already being moved to another hub: ${result.taskIds.join(', ')}`
    )
  if (input.mode !== 'copy') await stopMovingTasks(taskIds)
  if (!(await finishLockStep(db, id))) return getTaskMove(db, id)
  if (input.mode === 'copy')
    await snapshotCopy(db, id, { title: input.title }, opts.dataRoot, opts.createdBy ?? null)
  return getTaskMove(db, id)
}

/**
 * Finish a just-begun move's lock step. The move is announced before it (its runner,
 * the app, hears of it at once), so the runner may already have failed, paused or
 * canceled it: then false, and begin answers with the move as it is — its status and
 * error — instead of a bare "The move is failed".
 */
async function finishLockStep(db: SlayzoneDb, id: string): Promise<boolean> {
  try {
    await advanceTaskMove(db, { id, completed: 'lock' })
    return true
  } catch (error) {
    if (error instanceof TaskMoveStateError) return false
    throw error
  }
}

/** The lock step: nothing of these tasks may keep running here while they move. */
async function stopMovingTasks(taskIds: readonly string[]): Promise<void> {
  const runtime = getRuntimeAdapters()
  for (const taskId of taskIds) {
    runtime.killPtysByTaskId(taskId)
    await runtime.stopTaskAgents(taskId).catch((error: unknown) => {
      console.warn(`[task] agents of moving task ${taskId} not stopped:`, error)
    })
  }
}

/** Why a project cannot move to another hub now, or null when it can. */
async function projectMoveRefusal(
  db: SlayzoneDb,
  projectId: string
): Promise<{ reason: 'integration' | 'deleting'; message: string } | null> {
  const linked = await db.get(
    `SELECT 1 FROM integration_project_mappings WHERE project_id = ?
     UNION ALL
     SELECT 1 FROM external_links l JOIN tasks t ON t.id = l.task_id WHERE t.project_id = ?
     LIMIT 1`,
    [projectId, projectId]
  )
  if (linked)
    return {
      reason: 'integration',
      message:
        'The project is linked to an integration on this hub. Unlink it before moving it to another hub.'
    }
  // Deleting a task erases it for good; until that finishes its rows are fenced, not gone.
  const erasing = await db.get(
    `SELECT 1 FROM tasks t WHERE t.project_id = ?
       AND (t.deleted_at IS NOT NULL
            OR EXISTS (SELECT 1 FROM content_erasure_tasks e WHERE e.task_id = t.id))
     LIMIT 1`,
    [projectId]
  )
  if (erasing)
    return {
      reason: 'deleting',
      message: 'A task of this project is still being deleted. Wait for the deletion to finish.'
    }
  return null
}

/**
 * Begin moving project `projectId` — every task in it, archived ones too, and the
 * project's own rows — to `targetHubId`, where it keeps its id. The journal row, the
 * lock on the project and every task, and every agent stopped; then the move waits at
 * its `export` step. Refused for a project linked to an integration, one with a
 * deletion still running, or one (or a task of it) already moving.
 */
export async function beginProjectMove(
  db: SlayzoneDb,
  input: BeginProjectMoveInput,
  opts: { createdBy?: string | null; dataRoot?: string } = {}
): Promise<TaskMove> {
  const id = input.id ?? randomUUID()
  const existing = await db.get<MoveRow>('SELECT * FROM task_moves WHERE id = ?', [id])
  if (existing) return toMove(db, existing)
  const project = await db.get('SELECT 1 FROM projects WHERE id = ?', [input.projectId])
  if (!project) throw new TaskMoveRefusedError(`Project not found: ${input.projectId}`)
  const refusal = await projectMoveRefusal(db, input.projectId)
  if (refusal) throw new TaskMoveRefusedError(refusal.message)

  const tasks = await db.all<{ id: string; parent_id: string | null }>(
    'SELECT id, parent_id FROM tasks WHERE project_id = ?',
    [input.projectId]
  )
  const taskIds = tasks.map((t) => t.id)
  const inside = new Set(taskIds)
  // A root: no parent, or one in another project (the move detaches it).
  const rootTaskIds = tasks.filter((t) => !t.parent_id || !inside.has(t.parent_id)).map((t) => t.id)

  const result = await db.namedTxn('task:begin-move', {
    id,
    peerHubId: input.targetHubId,
    targetProjectId: input.mode === 'copy' ? randomUUID() : input.projectId,
    rootTaskIds,
    taskIds,
    includeSubtasks: true,
    mode: input.mode,
    requestRunner: input.requestRunner,
    includeSessions: input.mode === 'copy' ? false : (input.includeSessions ?? true),
    scope: 'project',
    projectId: input.projectId,
    createdBy: opts.createdBy ?? null,
    now: Date.now()
  })
  emitTaskMovesChanged()
  if (result.outcome === 'conflict')
    throw new TaskAlreadyMovingError(
      result.taskIds.length > 0
        ? `Already being moved to another hub: ${result.taskIds.join(', ')}`
        : 'The project is already being moved'
    )
  if (input.mode !== 'copy') await stopMovingTasks(taskIds)
  if (!(await finishLockStep(db, id))) return getTaskMove(db, id)
  if (input.mode === 'copy')
    await snapshotCopy(db, id, { name: input.name }, opts.dataRoot, opts.createdBy ?? null)
  return getTaskMove(db, id)
}

async function setMove(
  db: SlayzoneDb,
  id: string,
  sets: Record<string, unknown>,
  where: { status?: readonly TaskMoveStatus[]; step?: TaskMoveStep } = {}
): Promise<number> {
  const keys = Object.keys(sets)
  const clauses = ['id = ?']
  const params: unknown[] = [...Object.values(sets), Date.now(), id]
  if (where.status) {
    clauses.push(`status IN (${placeholders(where.status.length)})`)
    params.push(...where.status)
  }
  if (where.step) {
    clauses.push('step = ?')
    params.push(where.step)
  }
  const res = await db.run(
    `UPDATE task_moves SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?
      WHERE ${clauses.join(' AND ')}`,
    params
  )
  if (res.changes > 0) emitTaskMovesChanged()
  return res.changes
}

/**
 * `completed` is done: the move goes on to the next step. Repeating a step already
 * passed changes nothing (a retried call); a step not reached yet, or a move not
 * running, is refused.
 */
export async function advanceTaskMove(
  db: SlayzoneDb,
  input: { id: string; completed: TaskMoveStep }
): Promise<TaskMove> {
  const move = await getTaskMove(db, input.id)
  if (move.direction !== 'out')
    throw new TaskMoveStateError('Only outgoing transfers advance their journal')
  const at = TASK_MOVE_STEPS.indexOf(move.step)
  const done = TASK_MOVE_STEPS.indexOf(input.completed)
  if (done < at) return move
  if (done > at)
    throw new TaskMoveStateError(`The move is at "${move.step}", not "${input.completed}"`)
  if (move.status !== 'running') throw new TaskMoveStateError(`The move is ${move.status}`)
  const next = nextTaskMoveStep(move.step)
  if (!next)
    throw new TaskMoveStateError(
      'The last step is finished by releasing the move (taskMoves.release)'
    )
  // Guarded on the step: when another device's call won the race, nothing is written
  // twice and the journal answers what it holds now.
  await setMove(
    db,
    move.id,
    { step: next, progress: null },
    { status: ['running'], step: move.step }
  )
  return getTaskMove(db, move.id)
}

/** How far the running step got (bytes copied, rows written). */
export async function reportTaskMoveProgress(
  db: SlayzoneDb,
  input: { id: string; step: TaskMoveStep; done: number; total: number }
): Promise<TaskMove> {
  await getTaskMove(db, input.id)
  await setMove(
    db,
    input.id,
    { progress: JSON.stringify({ step: input.step, done: input.done, total: input.total }) },
    { step: input.step }
  )
  return getTaskMove(db, input.id)
}

/** Pause after the step that is running: the move waits, its tasks stay locked. */
export async function pauseTaskMove(db: SlayzoneDb, id: string): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.status === 'paused') return move
  if (move.status !== 'running') throw new TaskMoveStateError(`The move is ${move.status}`)
  await setMove(db, id, { status: 'paused' }, { status: ['running'] })
  return getTaskMove(db, id)
}

/** Resume a paused or failed move from the step it stopped at. */
/**
 * The tasks' sessions are left behind after all (their computer is away, the user would
 * rather start fresh): a paused or failed move that has not copied them yet no longer
 * will. The move then resumes without them — the tasks arrive with fresh sessions, and
 * the source keeps the old ones.
 */
export async function skipTaskMoveSessions(db: SlayzoneDb, id: string): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.direction !== 'out') throw new TaskMoveStateError('Not a move out of this hub')
  if (!move.includeSessions) return move
  if (move.status !== 'paused' && move.status !== 'failed')
    throw new TaskMoveStateError(`The move is ${move.status}: pause it first`)
  if (TASK_MOVE_STEPS.indexOf(move.step) > TASK_MOVE_STEPS.indexOf('copy-sessions'))
    throw new TaskMoveStateError('The sessions are copied already')
  await setMove(db, id, { include_sessions: 0 }, { status: ['paused', 'failed'] })
  return getTaskMove(db, id)
}

export async function resumeTaskMove(db: SlayzoneDb, id: string): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.status === 'running') return move
  if (move.status !== 'paused' && move.status !== 'failed')
    throw new TaskMoveStateError(`The move is ${move.status}`)
  await setMove(db, id, { status: 'running', error: null }, { status: ['paused', 'failed'] })
  return getTaskMove(db, id)
}

/** A step failed: the move stops there, its tasks locked, until resumed or canceled. */
export async function failTaskMove(
  db: SlayzoneDb,
  input: { id: string; error: string }
): Promise<TaskMove> {
  const move = await getTaskMove(db, input.id)
  if (move.status !== 'running' && move.status !== 'paused')
    throw new TaskMoveStateError(`The move is ${move.status}`)
  await setMove(
    db,
    input.id,
    { status: 'failed', error: input.error },
    {
      status: ['running', 'paused']
    }
  )
  return getTaskMove(db, input.id)
}

/**
 * Give up a move whose tasks the target has not taken yet (before `release`): the
 * lock is lifted and the tasks stay here. Whatever an `import` wrote on the target
 * is the app's to remove there (the target's own journal row says so).
 */
export async function cancelTaskMove(
  db: SlayzoneDb,
  id: string,
  dataRoot?: string
): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.status === 'canceled') return move
  if (move.status === 'done') throw new TaskMoveStateError('The move is done')
  if (TASK_MOVE_STEPS.indexOf(move.step) > TASK_MOVE_STEPS.indexOf('commit'))
    throw new TaskMoveStateError('The target hub took the tasks: the move can only finish now')
  await setMove(
    db,
    id,
    { status: 'canceled', ...(move.mode === 'copy' ? { copy_bundle: null } : {}) },
    { status: TASK_MOVE_LOCKING_STATUSES }
  )
  if (move.mode === 'copy') dropCopySnapshot(dataRoot ?? getRuntimeAdapters().getDataRoot(), id)
  // The exports made for the copy are of no use now.
  await taskMoveSessionsOrNull()
    ?.discard(id, move.taskIds)
    .catch((error: unknown) => {
      console.warn(`[task] session exports of canceled move ${id} not removed:`, error)
    })
  return getTaskMove(db, id)
}

/**
 * The last step: the tasks are the target hub's now. Each leaves a redirect to that
 * hub and the lock is lifted. Released again: the same answer.
 */
export async function releaseTaskMove(
  db: SlayzoneDb,
  id: string,
  /** This hub's data root (its `artifacts/`); default: the runtime's. */
  dataRoot?: string
): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.direction !== 'out')
    throw new TaskMoveStateError('Only outgoing transfers release source content')
  if (move.status === 'done') return move
  if (move.step !== 'release' || move.status !== 'running')
    throw new TaskMoveStateError(
      `The move is ${move.status} at "${move.step}": it releases only when running at "release"`
    )
  if (move.mode === 'copy') {
    dropCopySnapshot(dataRoot ?? getRuntimeAdapters().getDataRoot(), id)
    await setMove(
      db,
      id,
      { status: 'done', copy_bundle: null },
      { status: ['running'], step: 'release' }
    )
    return getTaskMove(db, id)
  }
  // The sessions went with the tasks: their computers let go of them (best effort — a
  // computer that is away keeps a copy nobody reads; the hub forgets them either way).
  if (move.includeSessions)
    await taskMoveSessionsOrNull()
      ?.forget(move.taskIds)
      .catch((error: unknown) => {
        console.warn(
          `[task] sessions of moved tasks ${move.taskIds.join(', ')} not forgotten:`,
          error
        )
      })
  const placements = await projectPlacementsOf(db, move)
  await db.namedTxn('task:release-move', { id, now: Date.now() })
  // They left: a subtask left behind hangs under none of them any more.
  emitTaskAccessChanged(move.taskIds)
  emitTaskMovesChanged()
  const runtime = getRuntimeAdapters()
  if (move.scope === 'project' && move.projectId)
    await letGoOfProject(move.projectId, placements, dataRoot ?? runtime.getDataRoot())
  // Their artifact files are the target's now (copied in `copy-files`).
  for (const taskId of move.taskIds) {
    await Promise.resolve()
      .then(() =>
        runtime.worktrees.removeArtifactDir(
          artifactTaskDir(artifactsDirOf(dataRoot ?? runtime.getDataRoot()), taskId)
        )
      )
      .catch((error: unknown) => {
        console.warn(`[task] artifact files of moved task ${taskId} not removed:`, error)
      })
  }
  return getTaskMove(db, id)
}

/** Where moved tasks went (task id → hub and move); a task not listed did not move away. */
export async function taskMoveRedirects(
  db: SlayzoneDb,
  taskIds: readonly string[]
): Promise<TaskMoveRedirects> {
  if (taskIds.length === 0) return {}
  const rows = await db.all<{ task_id: string; hub_id: string; move_id: string }>(
    `SELECT task_id, hub_id, move_id FROM task_move_redirects WHERE task_id IN (${placeholders(taskIds.length)})`,
    [...taskIds]
  )
  return Object.fromEntries(rows.map((r) => [r.task_id, { hubId: r.hub_id, moveId: r.move_id }]))
}

/** Where moved projects went (project id → hub and move); one not listed did not move away. */
export async function projectMoveRedirects(
  db: SlayzoneDb,
  projectIds: readonly string[]
): Promise<ProjectMoveRedirects> {
  if (projectIds.length === 0) return {}
  const rows = await db.all<{ project_id: string; hub_id: string; move_id: string }>(
    `SELECT project_id, hub_id, move_id FROM project_move_redirects
      WHERE project_id IN (${placeholders(projectIds.length)})`,
    [...projectIds]
  )
  return Object.fromEntries(rows.map((r) => [r.project_id, { hubId: r.hub_id, moveId: r.move_id }]))
}

/** Which of `projectIds` an unfinished project move locks (either direction). */
export async function lockedProjectIds(
  db: SlayzoneDb,
  projectIds: readonly string[]
): Promise<string[]> {
  if (projectIds.length === 0) return []
  const rows = await db.all<{ project_id: string }>(
    `SELECT DISTINCT project_id FROM task_moves
      WHERE (direction = 'in' OR mode = 'move') AND scope = 'project' AND status IN ${LOCKING_SQL}
        AND project_id IN (${placeholders(projectIds.length)})
      UNION SELECT t.project_id FROM task_computer_moves cm JOIN tasks t ON t.id=cm.task_id
        WHERE cm.status IN ('running','failed') AND t.project_id IN (${placeholders(projectIds.length)})`,
    [...projectIds, ...projectIds]
  )
  return rows.map((r) => r.project_id)
}

/** What moving project `projectId` to another hub would carry, and what stops it. */
export async function previewProjectMove(
  db: SlayzoneDb,
  projectId: string
): Promise<ProjectMovePreview> {
  const count = async (sql: string, params: unknown[]): Promise<number> =>
    (await db.get<{ n: number }>(sql, params))?.n ?? 0
  const refusal = await projectMoveRefusal(db, projectId)
  return {
    taskCount: await count('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?', [projectId]),
    linkedToIntegration: refusal?.reason === 'integration',
    deletionPending: refusal?.reason === 'deleting',
    alreadyMoving:
      (await count(
        `SELECT COUNT(*) AS n FROM task_moves m
          WHERE (m.direction = 'in' OR m.mode = 'move') AND m.status IN ${LOCKING_SQL}
            AND ((m.scope = 'project' AND m.project_id = ?)
                 OR EXISTS (SELECT 1 FROM task_move_tasks mt JOIN tasks t ON t.id = mt.task_id
                             WHERE mt.move_id = m.id AND t.project_id = ?))`,
        [projectId, projectId]
      )) > 0,
    externalBlockerCount: await count(
      `SELECT COUNT(*) AS n FROM task_dependencies d
         JOIN tasks a ON a.id = d.task_id JOIN tasks b ON b.id = d.blocks_task_id
        WHERE (a.project_id = ?) <> (b.project_id = ?)`,
      [projectId, projectId]
    )
  }
}

/** Whether any move holds a lock now — the write gate's cheap first question. */
export async function anyTaskMoveLocking(db: SlayzoneDb): Promise<boolean> {
  return !!(await db.get(
    `SELECT 1 FROM task_moves WHERE (direction = 'in' OR mode = 'move') AND status IN ${LOCKING_SQL}
      UNION ALL SELECT 1 FROM task_computer_moves WHERE status IN ('running','failed') LIMIT 1`
  ))
}

/** Which of `taskIds` an unfinished move locks. */
export async function lockedTaskIds(db: SlayzoneDb, taskIds: readonly string[]): Promise<string[]> {
  if (taskIds.length === 0) return []
  const rows = await db.all<{ task_id: string }>(
    `SELECT DISTINCT mt.task_id FROM task_move_tasks mt JOIN task_moves m ON m.id = mt.move_id
      WHERE (m.direction = 'in' OR m.mode = 'move') AND m.status IN ${LOCKING_SQL} AND mt.task_id IN (${placeholders(taskIds.length)})
      UNION SELECT task_id FROM task_computer_moves WHERE status IN ('running','failed') AND task_id IN (${placeholders(taskIds.length)})`,
    [...taskIds, ...taskIds]
  )
  return rows.map((r) => r.task_id)
}

// ── the rows a move carries (slice 3b) ─────────────────────────────────────────

type Row = Record<string, unknown>

/**
 * The bundle of a move's tasks — every row `TASK_MOVE_TABLES` names — read on the
 * hub they leave. Safe to read again (a retried export); only while the move holds
 * its lock, so the rows cannot change underneath.
 */
export async function exportTaskMove(
  db: SlayzoneDb,
  id: string,
  /** Who runs the move: a project move carries their own per-user settings of it. */
  opts: { userId?: string | null; rawCopy?: boolean; dataRoot?: string } = {}
): Promise<TaskMoveBundle> {
  const move = await getTaskMove(db, id)
  const frozen = await db.get<{ copy_bundle: string | null }>(
    'SELECT copy_bundle FROM task_moves WHERE id = ?',
    [id]
  )
  if (frozen?.copy_bundle) {
    const bundle = JSON.parse(frozen.copy_bundle) as TaskMoveBundle
    if (!opts.rawCopy && TASK_MOVE_LOCKING_STATUSES.includes(move.status))
      snapshotCopyFiles(opts.dataRoot ?? getRuntimeAdapters().getDataRoot(), bundle)
    return bundle
  }
  if (move.mode === 'copy' && !opts.rawCopy) {
    await snapshotCopy(db, id, {}, opts.dataRoot, opts.userId ?? null)
    return exportTaskMove(db, id, opts)
  }
  if (move.direction !== 'out' || !TASK_MOVE_LOCKING_STATUSES.includes(move.status))
    throw new TaskMoveStateError(`The move is ${move.status}: nothing to export`)
  if (TASK_MOVE_STEPS.indexOf(move.step) < TASK_MOVE_STEPS.indexOf('export'))
    throw new TaskMoveStateError('The move has not locked its tasks yet')
  const project =
    move.scope === 'project' && move.projectId
      ? await exportProjectRows(db, move.projectId, opts.userId ?? null)
      : undefined
  const ids = move.taskIds
  if (ids.length === 0)
    return {
      moveId: move.id,
      ...(project ? { project } : {}),
      rootTaskIds: [],
      rows: Object.fromEntries(
        TASK_MOVE_TABLES.map((t) => [t, [] as Row[]])
      ) as TaskMoveBundle['rows'],
      tags: [],
      externalDependencies: []
    }
  const ph = placeholders(ids.length)
  const all = (sql: string, params: unknown[] = ids): Promise<Row[]> => db.all<Row>(sql, params)
  const artifacts = await all(`SELECT * FROM task_artifacts WHERE task_id IN (${ph})`)
  const artifactIds = artifacts.map((a) => a.id as string)
  const dependencies = await all(
    // Whole rows: a link keeps what it waits for and whether it got there.
    `SELECT * FROM task_dependencies
      WHERE task_id IN (${ph}) OR blocks_task_id IN (${ph})`,
    [...ids, ...ids]
  )
  const inside = new Set(ids)
  const both = (d: Row): boolean =>
    inside.has(d.task_id as string) && inside.has(d.blocks_task_id as string)
  return {
    moveId: move.id,
    ...(project ? { project } : {}),
    rootTaskIds: move.rootTaskIds,
    rows: {
      tasks: await all(`SELECT * FROM tasks WHERE id IN (${ph})`),
      terminal_tabs: await all(`SELECT * FROM terminal_tabs WHERE task_id IN (${ph})`),
      task_tags: await all(`SELECT * FROM task_tags WHERE task_id IN (${ph})`),
      task_dependencies: dependencies.filter(both),
      artifact_folders: await all(`SELECT * FROM artifact_folders WHERE task_id IN (${ph})`),
      task_artifacts: artifacts,
      artifact_versions: artifactIds.length
        ? await all(
            `SELECT * FROM artifact_versions WHERE artifact_id IN (${placeholders(artifactIds.length)})`,
            artifactIds
          )
        : [],
      activity_events: await all(`SELECT * FROM activity_events WHERE task_id IN (${ph})`),
      usage_records: await all(`SELECT * FROM usage_records WHERE task_id IN (${ph})`),
      task_reports: await all(`SELECT * FROM task_reports WHERE task_id IN (${ph})`),
      // Spans still open end now: the moved tasks' agents are stopped for the move.
      task_agent_states: await all(
        `SELECT id, task_id, tab_id, state, started_at, COALESCE(ended_at, ?) AS ended_at
           FROM task_agent_states WHERE task_id IN (${ph})`,
        [new Date().toISOString(), ...ids]
      )
    },
    tags: await db.all<TaskMoveBundle['tags'][number]>(
      `SELECT DISTINCT tg.id, tg.name, tg.color, tg.text_color
         FROM tags tg JOIN task_tags tt ON tt.tag_id = tg.id WHERE tt.task_id IN (${ph})`,
      ids
    ),
    externalDependencies: await withStayingTitles(
      db,
      dependencies
        .filter((d) => !both(d))
        .map((d) => ({ task_id: d.task_id as string, blocks_task_id: d.blocks_task_id as string })),
      inside
    )
  }
}

/** Settings whose key names the project (`ai_providers:<id>`, `filter:<id>`, …). */
const PROJECT_SETTING_KEY = "key LIKE '%' || ? || '%'"

/**
 * The settings naming the project, by scope (`settingScope`): hub-wide keys, and the
 * mover's own per-user ones (a hub without login keeps those in `settings` too; the
 * mover's `user_settings` row wins). Internal and machine-local keys stay: they
 * describe this hub or this machine.
 */
async function projectSettings(
  db: SlayzoneDb,
  projectId: string,
  userId: string | null
): Promise<Pick<ProjectMoveBundle, 'settings' | 'userSettings'>> {
  const hubWide: ProjectMoveBundle['settings'] = []
  const own = new Map<string, string>()
  const rows = await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE ${PROJECT_SETTING_KEY}`,
    [projectId]
  )
  for (const row of rows) {
    if (isMachineLocalSetting(row.key)) continue
    const scope = settingScope(row.key)
    if (scope === 'hub') hubWide.push(row)
    else if (scope === 'user') own.set(row.key, row.value)
  }
  if (userId) {
    const mine = await db.all<{ key: string; value: string }>(
      `SELECT key, value FROM user_settings WHERE user_id = ? AND ${PROJECT_SETTING_KEY}`,
      [userId, projectId]
    )
    for (const row of mine)
      if (!isMachineLocalSetting(row.key) && settingScope(row.key) === 'user')
        own.set(row.key, row.value)
  }
  return {
    settings: hubWide,
    userSettings: [...own].map(([key, value]) => ({ key, value }))
  }
}

/**
 * A project move's own rows (`PROJECT_MOVE_TABLES`), read while the move holds the
 * project's lock. `activity_events`: the project's own entries (its tasks' come with
 * the tasks). Settings: hub-wide keys naming the project, and the mover's own.
 */
async function exportProjectRows(
  db: SlayzoneDb,
  projectId: string,
  userId: string | null
): Promise<ProjectMoveBundle> {
  const all = (sql: string): Promise<Row[]> => db.all<Row>(sql, [projectId])
  const projectRow = await db.get<Row>('SELECT * FROM projects WHERE id = ?', [projectId])
  if (!projectRow) throw new TaskMoveStateError(`Project ${projectId} is not on this hub`)
  const record = parseProject(projectRow)
  const folder = record ? ((await projectFolders(db, [record])).get(projectId) ?? null) : null
  return {
    projectId,
    rows: {
      projects: [projectRow],
      tags: await all('SELECT * FROM tags WHERE project_id = ?'),
      automations: await all('SELECT * FROM automations WHERE project_id = ?'),
      task_templates: await all('SELECT * FROM task_templates WHERE project_id = ?'),
      test_categories: await all('SELECT * FROM test_categories WHERE project_id = ?'),
      test_labels: await all('SELECT * FROM test_labels WHERE project_id = ?'),
      test_file_labels: await all('SELECT * FROM test_file_labels WHERE project_id = ?'),
      test_file_notes: await all('SELECT * FROM test_file_notes WHERE project_id = ?'),
      ai_config_items: await all('SELECT * FROM ai_config_items WHERE project_id = ?'),
      ai_config_project_selections: await all(
        'SELECT * FROM ai_config_project_selections WHERE project_id = ?'
      ),
      activity_events: await all(
        'SELECT * FROM activity_events WHERE project_id = ? AND task_id IS NULL'
      ),
      project_settings: await all('SELECT * FROM project_settings WHERE project_id = ?')
    },
    ...(await projectSettings(db, projectId, userId)),
    folder
  }
}

/** Clears what belonged to the source hub's folders and computers (as a same-hub move). */
const LEFT_BEHIND: Readonly<Row> = {
  computer_id: null,
  worktree_computer_id: null,
  has_worktree: 0,
  has_base_dir: 0,
  repo_name: null,
  worktree_parent_branch: null,
  merge_state: null,
  merge_context: null
}

/**
 * Take a move's bundle into `targetProjectId` here — the target hub's `import` step.
 * The same rules as a move within one hub: each status this project lacks re-homes
 * to its default, a moved task whose parent did not come along is detached, the
 * paths and computer pins of the old hub are dropped, tabs come back stopped, tags
 * map by name. One `task.project_changed` entry per task. Retried: nothing changes.
 */
export async function importTaskMove(
  db: SlayzoneDb,
  input: ImportTaskMoveInput,
  opts: {
    /** Who a moved project belongs to here: the importer; null on a hub without login. */
    ownerUserId?: string | null
    /** This hub's data root (its `project-icons/`); default: the runtime's. */
    dataRoot?: string
  } = {}
): Promise<TaskMove> {
  const { bundle } = input
  assertPathSafeId(bundle.moveId, 'moveId')
  const existing = await db.get<MoveRow>('SELECT * FROM task_moves WHERE id = ?', [bundle.moveId])
  if (existing) return toMove(db, existing)
  const incoming = bundle.project
    ? await incomingProject(db, bundle.project, {
        ownerUserId: opts.ownerUserId ?? null,
        dataRoot: opts.dataRoot ?? getRuntimeAdapters().getDataRoot()
      })
    : null
  const target = incoming
    ? {
        id: incoming.row.id as string,
        name: incoming.row.name as string,
        columns_config: (incoming.row.columns_config as string | null) ?? null
      }
    : await db.get<{ id: string; name: string; columns_config: string | null }>(
        'SELECT id, name, columns_config FROM projects WHERE id = ?',
        [input.targetProjectId]
      )
  if (!target) throw new TaskMoveRefusedError(`Project not found: ${input.targetProjectId}`)
  if (!incoming && (await db.get(`SELECT 1 WHERE ${projectMovingSql('?')}`, [target.id])))
    throw new TaskMoveRefusedError('The project is being moved between hubs. Try again after.')
  const columns = parseColumnsConfig(target.columns_config)
  const tasks = bundle.rows.tasks ?? []
  const taskIds = tasks.map((t) => t.id as string)
  if (taskIds.length === 0 && !incoming) throw new TaskMoveRefusedError('The move carries no tasks')
  const inside = new Set(taskIds)

  const events: RecordActivityEventInput[] = []
  const movedTasks = tasks.map((raw) => {
    const status = raw.status as string
    const next: Row = {
      ...raw,
      ...LEFT_BEHIND,
      project_id: target.id,
      status: isKnownStatus(status, columns) ? status : getDefaultStatus(columns),
      parent_id: raw.parent_id && inside.has(raw.parent_id as string) ? raw.parent_id : null
    }
    const before = parseTask(raw)!
    const after = parseTask(next)!
    events.push(...buildTaskUpdatedEvents(before, after))
    events.push(
      ...buildTaskProjectChangedEvents(
        before,
        { id: target.id, name: target.name },
        `another hub (${input.sourceHubId})`
      )
    )
    return next
  })
  await db.namedTxn('task:import-move', {
    moveId: bundle.moveId,
    mode: input.mode,
    sourceHubId: input.sourceHubId,
    targetProjectId: target.id,
    includeSessions: input.includeSessions ?? true,
    rootTaskIds: bundle.rootTaskIds,
    taskIds,
    rows: {
      ...bundle.rows,
      tasks: movedTasks,
      // Its history is filed under the project it now lives in.
      activity_events: (bundle.rows.activity_events ?? []).map((e) => ({
        ...e,
        project_id: target.id
      })),
      // Nothing runs here yet: every tab comes in stopped.
      terminal_tabs: (bundle.rows.terminal_tabs ?? []).map((t) => ({
        ...t,
        agent_state: 'stopped'
      }))
    },
    tags: bundle.tags,
    events,
    project: incoming
      ? {
          id: target.id,
          row: incoming.row,
          rows: incoming.rows,
          settings: bundle.project!.settings,
          userSettings: bundle.project!.userSettings,
          ownerUserId: opts.ownerUserId ?? null
        }
      : null,
    now: Date.now()
  })
  emitTaskMovesChanged()
  // The project's folder, offered to this hub's computer like a new project's: kept
  // when it is there, recorded missing when not, dropped when the computer refuses it.
  if (incoming?.computerId && incoming.folder) {
    const host = getProjectFolderHost()
    await host
      ?.setFolder(incoming.computerId, target.id, incoming.folder)
      .catch((error: unknown) => {
        console.warn(`[task] folder of moved project ${target.id} not placed:`, error)
      })
  }
  return getTaskMove(db, bundle.moveId)
}

/**
 * A moved project as this hub takes it in: the project row made this hub's (owner =
 * the importer, ungrouped, the default computer of a new project, its icon in this
 * hub's `project-icons/`), the rest of its rows as they came. Refused when a project
 * with that id is here already.
 */
async function incomingProject(
  db: SlayzoneDb,
  project: ProjectMoveBundle,
  opts: { ownerUserId: string | null; dataRoot: string }
): Promise<{
  row: Row
  rows: Omit<ProjectMoveBundle['rows'], 'projects'>
  computerId: string | null
  folder: string | null
}> {
  const source = project.rows.projects?.[0]
  if (!source || source.id !== project.projectId)
    throw new TaskMoveRefusedError('The move carries no project row')
  if (await db.get('SELECT 1 FROM projects WHERE id = ?', [project.projectId]))
    throw new TaskMoveRefusedError('A project with this id is already on this hub')
  const host = getProjectFolderHost()
  const computerId = host ? await host.computerForNewProject() : null
  const icon = typeof source.icon_image_path === 'string' ? source.icon_image_path : null
  const iconName = icon?.split(/[\\/]/).pop() ?? null
  const { projects: _row, ...rows } = project.rows
  return {
    row: {
      ...source,
      owner_user_id: opts.ownerUserId,
      group_id: null,
      default_computer_id: computerId,
      // No computers at all: the hub column is the only place for the folder.
      path: host ? null : project.folder,
      icon_image_path:
        iconName && iconName.startsWith(`${project.projectId}.`)
          ? path.join(projectIconsDirOf(opts.dataRoot), iconName)
          : null
    },
    rows,
    computerId,
    folder: host ? project.folder : null
  }
}

/** The target hub takes the tasks as its own: shown, unlocked. Repeated: no change. */
export async function commitTaskMoveIn(db: SlayzoneDb, id: string): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.direction !== 'in') throw new TaskMoveStateError('Not a move into this hub')
  if (move.status === 'done') return move
  if (move.status === 'canceled') throw new TaskMoveStateError('The move was canceled')
  await setMove(db, id, { status: 'done' }, { status: TASK_MOVE_LOCKING_STATUSES })
  return getTaskMove(db, id)
}

/** A canceled move: the target hub drops what it took (before it committed). */
export async function abortTaskMoveIn(
  db: SlayzoneDb,
  id: string,
  /** This hub's data root (a moved project's icon); default: the runtime's. */
  dataRoot?: string
): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.direction !== 'in') throw new TaskMoveStateError('Not a move into this hub')
  if (move.status === 'done') throw new TaskMoveStateError('The move is committed here')
  // The sessions the move copied here go again.
  if (move.includeSessions && move.status !== 'canceled')
    await taskMoveSessionsOrNull()
      ?.forget(move.taskIds)
      .catch((error: unknown) => {
        console.warn(`[task] sessions of canceled move ${id} not forgotten:`, error)
      })
  const placements = await projectPlacementsOf(db, move)
  await db.namedTxn('task:abort-import', { id, now: Date.now() })
  emitTaskMovesChanged()
  const runtime = getRuntimeAdapters()
  for (const taskId of move.taskIds) {
    await runtime.worktrees.removeArtifactDir(
      artifactTaskDir(artifactsDirOf(dataRoot ?? runtime.getDataRoot()), taskId)
    )
  }
  if (move.scope === 'project' && move.projectId)
    await letGoOfProject(move.projectId, placements, dataRoot ?? getRuntimeAdapters().getDataRoot())
  return getTaskMove(db, id)
}

/** The computers holding a project move's folder here (none for a move of tasks). */
async function projectPlacementsOf(db: SlayzoneDb, move: TaskMove): Promise<string[]> {
  if (move.scope !== 'project' || !move.projectId) return []
  return (
    await db.all<{ computer_id: string }>(
      'SELECT computer_id FROM project_placements WHERE project_id = ?',
      [move.projectId]
    )
  ).map((r) => r.computer_id)
}

/**
 * After a project left this hub (its rows removed): its computers here forget its
 * folder (the folder itself stays), and its icon file goes. Best effort: a computer
 * that is away keeps an entry for a project this hub no longer has.
 */
async function letGoOfProject(
  projectId: string,
  computerIds: readonly string[],
  dataRoot: string
): Promise<void> {
  const host = getProjectFolderHost()
  for (const computerId of computerIds)
    await host?.forgetFolder(computerId, projectId).catch((error: unknown) => {
      console.warn(`[task] folder of moved project ${projectId} not forgotten:`, error)
    })
  unlinkProjectIconFiles(projectIconsDirOf(dataRoot), projectId)
}

async function withStayingTitles(
  db: SlayzoneDb,
  deps: Array<{ task_id: string; blocks_task_id: string }>,
  moved: ReadonlySet<string>
): Promise<TaskMoveBundle['externalDependencies']> {
  const staying = [
    ...new Set(deps.map((d) => (moved.has(d.task_id) ? d.blocks_task_id : d.task_id)))
  ]
  const titles = staying.length
    ? new Map(
        (
          await db.all<{ id: string; title: string }>(
            `SELECT id, title FROM tasks WHERE id IN (${placeholders(staying.length)})`,
            staying
          )
        ).map((r) => [r.id, r.title])
      )
    : new Map<string, string>()
  return deps.map((d) => ({
    ...d,
    staying_title: titles.get(moved.has(d.task_id) ? d.blocks_task_id : d.task_id) ?? ''
  }))
}

// ── blockers across hubs (slice 3d) ────────────────────────────────────────────

/**
 * Record this hub's side of blockers a move split (the `links` step, on both hubs).
 * Each link's task must be here. Repeated: nothing changes.
 */
export async function addRemoteBlockers(
  db: SlayzoneDb,
  input: {
    moveId: string
    links: Array<Omit<TaskRemoteBlocker, 'createdAt'>>
  }
): Promise<void> {
  await getTaskMove(db, input.moveId)
  const now = Date.now()
  for (const l of input.links) {
    await db.run(
      `INSERT OR IGNORE INTO task_remote_blockers
         (task_id, role, remote_hub_id, remote_task_id, remote_title, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [l.taskId, l.role, l.remoteHubId, l.remoteTaskId, l.remoteTitle, now]
    )
  }
}

/** A task's blockers on other hubs (both roles). */
export async function listRemoteBlockers(
  db: SlayzoneDb,
  taskId: string
): Promise<TaskRemoteBlocker[]> {
  const rows = await db.all<{
    task_id: string
    role: TaskRemoteBlocker['role']
    remote_hub_id: string
    remote_task_id: string
    remote_title: string | null
    created_at: number
  }>('SELECT * FROM task_remote_blockers WHERE task_id = ? ORDER BY created_at', [taskId])
  return rows.map((r) => ({
    taskId: r.task_id,
    role: r.role,
    remoteHubId: r.remote_hub_id,
    remoteTaskId: r.remote_task_id,
    remoteTitle: r.remote_title,
    createdAt: r.created_at
  }))
}

/** Remove this hub's side of one cross-hub blocker. */
export async function removeRemoteBlocker(
  db: SlayzoneDb,
  key: Pick<TaskRemoteBlocker, 'taskId' | 'role' | 'remoteHubId' | 'remoteTaskId'>
): Promise<void> {
  await db.run(
    `DELETE FROM task_remote_blockers
      WHERE task_id = ? AND role = ? AND remote_hub_id = ? AND remote_task_id = ?`,
    [key.taskId, key.role, key.remoteHubId, key.remoteTaskId]
  )
}

/** The move dialog's summary of a move to another hub (with subtasks). */
export async function previewCrossHubMove(
  db: SlayzoneDb,
  rootIds: readonly string[]
): Promise<CrossHubMovePreview> {
  const roots = [...new Set(rootIds)]
  const rph = placeholders(roots.length)
  const all = (
    await db.all<{ id: string }>(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM tasks WHERE id IN (${rph})
         UNION
         SELECT t.id FROM tasks t JOIN sub s ON t.parent_id = s.id
       )
       SELECT id FROM sub`,
      roots
    )
  ).map((r) => r.id)
  const ph = placeholders(all.length || 1)
  const ids = all.length ? all : ['']
  const linked = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM external_links WHERE task_id IN (${ph})`,
    ids
  )
  const external = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM task_dependencies
      WHERE (task_id IN (${ph})) <> (blocks_task_id IN (${ph}))`,
    [...ids, ...ids]
  )
  return {
    subtaskCount: Math.max(0, all.length - roots.length),
    linkedToIntegration: (linked?.n ?? 0) > 0,
    externalBlockerCount: external?.n ?? 0,
    alreadyMoving: (await lockedTaskIds(db, all)).length > 0
  }
}

/** Freeze content and IDs once. Retries and recovery import the exact same copy. */
async function snapshotCopy(
  db: SlayzoneDb,
  id: string,
  names: { title?: string; name?: string },
  dataRoot = getRuntimeAdapters().getDataRoot(),
  userId: string | null = null
): Promise<void> {
  const bundle = await exportTaskMove(db, id, { rawCopy: true, dataRoot, userId })
  if (bundle.copy) {
    snapshotCopyFiles(dataRoot, bundle)
    return
  }
  const move = await getTaskMove(db, id)
  // Originals are writable: gather the complete relational snapshot in one read
  // transaction so a concurrent edit cannot leave child rows without their parents.
  const ph = placeholders(move.taskIds.length)
  const reads = TASK_MOVE_TABLES.map((table) => {
    const where =
      table === 'tasks'
        ? `id IN (${ph})`
        : table === 'artifact_versions'
          ? `artifact_id IN (SELECT id FROM task_artifacts WHERE task_id IN (${ph}))`
          : table === 'task_dependencies'
            ? `task_id IN (${ph}) AND blocks_task_id IN (${ph})`
            : `task_id IN (${ph})`
    return {
      type: 'all' as const,
      sql: `SELECT * FROM ${table} WHERE ${move.taskIds.length ? where : '0'}`,
      params: move.taskIds.length
        ? table === 'task_dependencies'
          ? [...move.taskIds, ...move.taskIds]
          : move.taskIds
        : []
    }
  })
  const projectReads = bundle.project
    ? PROJECT_MOVE_TABLES.map((table) => ({
        type: 'all' as const,
        sql: `SELECT * FROM ${table} WHERE ${table === 'projects' ? 'id' : 'project_id'} = ?${table === 'activity_events' ? ' AND task_id IS NULL' : ''}`,
        params: [bundle.project!.projectId]
      }))
    : []
  const snapshots = (await db.batchTxn([
    ...reads,
    ...projectReads,
    {
      type: 'all',
      sql: `SELECT DISTINCT tg.id, tg.name, tg.color, tg.text_color FROM tags tg JOIN task_tags tt ON tt.tag_id = tg.id WHERE ${move.taskIds.length ? `tt.task_id IN (${ph})` : '0'}`,
      params: move.taskIds
    }
  ])) as Array<Row[]>
  bundle.rows = Object.fromEntries(
    TASK_MOVE_TABLES.map((table, index) => [table, snapshots[index]])
  ) as TaskMoveBundle['rows']
  if (bundle.rows.tasks.length !== move.taskIds.length)
    throw new TaskMoveRefusedError('A source task was removed before the copy snapshot was ready')
  if (bundle.project)
    bundle.project.rows = Object.fromEntries(
      PROJECT_MOVE_TABLES.map((table, index) => [table, snapshots[reads.length + index]])
    ) as ProjectMoveBundle['rows']
  bundle.tags = snapshots[snapshots.length - 1] as TaskMoveBundle['tags']
  bundle.externalDependencies = []
  const ids: Record<string, string> = {}
  for (const rows of [
    ...Object.values(bundle.rows),
    ...Object.values(bundle.project?.rows ?? {})
  ]) {
    for (const row of rows) if (typeof row.id === 'string') ids[row.id] ??= randomUUID()
  }
  if (bundle.project) ids[bundle.project.projectId] = move.targetProjectId
  bundle.copy = { ids, ...names }
  await db.run(
    'UPDATE task_moves SET copy_bundle = ?, copy_ids = ? WHERE id = ? AND copy_bundle IS NULL',
    [JSON.stringify(bundle), JSON.stringify(ids), id]
  )
  const frozen = await db.get<{ copy_bundle: string }>(
    'SELECT copy_bundle FROM task_moves WHERE id = ?',
    [id]
  )
  snapshotCopyFiles(dataRoot, JSON.parse(frozen!.copy_bundle) as TaskMoveBundle)
}

/** Same-hub copy uses the same snapshot, import, commit and recovery journal. */
export async function copyOnHub(
  db: SlayzoneDb,
  input: BeginTaskMoveInput | BeginProjectMoveInput,
  opts: { createdBy?: string | null; dataRoot?: string } = {}
): Promise<TaskMove> {
  let move =
    'projectId' in input
      ? await beginProjectMove(db, { ...input, mode: 'copy' }, opts)
      : await beginTaskMove(db, { ...input, mode: 'copy' }, opts)
  if (move.mode !== 'copy')
    throw new TaskMoveStateError('This journal belongs to a move, not a copy')
  if (move.status === 'done') return move
  if (move.status === 'canceled') throw new TaskMoveStateError('The copy was canceled')
  if (move.status === 'failed' || move.status === 'paused') move = await resumeTaskMove(db, move.id)
  const dataRoot = opts.dataRoot ?? getRuntimeAdapters().getDataRoot()
  try {
    const bundle = await exportTaskMove(db, move.id, { dataRoot })
    await importTaskMove(
      db,
      {
        mode: 'copy',
        sourceHubId: input.targetHubId,
        targetProjectId: move.targetProjectId,
        includeSessions: false,
        bundle: copiedTaskBundle(bundle)
      },
      { ownerUserId: opts.createdBy, dataRoot }
    )
    for (const taskId of move.taskIds) {
      const source = artifactTaskDir(artifactsDirOf(copySnapshotRoot(dataRoot, move.id)), taskId)
      const target = artifactTaskDir(artifactsDirOf(dataRoot), bundle.copy!.ids[taskId])
      copyArtifactDirectory(source, target, bundle.copy!.ids)
    }
    if (bundle.project) {
      const icon = bundle.project.rows.projects[0].icon_image_path
      const sourceIcon =
        typeof icon === 'string'
          ? path.join(copySnapshotRoot(dataRoot, move.id), 'project-icons', path.basename(icon))
          : null
      if (sourceIcon && existsSync(sourceIcon)) {
        const targetId = bundle.copy!.ids[bundle.project.projectId]
        const target = path.join(
          projectIconsDirOf(dataRoot),
          path.basename(sourceIcon).replace(bundle.project.projectId, targetId)
        )
        mkdirSync(path.dirname(target), { recursive: true })
        cpSync(sourceIcon, target)
      }
    }
    await commitTaskMoveIn(db, copyImportId(move.id))
    while (move.step !== 'release')
      move = await advanceTaskMove(db, { id: move.id, completed: move.step })
    return releaseTaskMove(db, move.id, dataRoot)
  } catch (error) {
    await failTaskMove(db, {
      id: move.id,
      error: error instanceof Error ? error.message : String(error)
    })
    throw error
  }
}

/** Durable handoff: the connected app resolves target references and runs the journal. */
export async function requestTaskMoveRunner(
  db: SlayzoneDb,
  id: string,
  action?: 'pause' | 'resume' | 'cancel'
): Promise<TaskMove> {
  const move = await getTaskMove(db, id)
  if (move.direction !== 'out' || move.status === 'done' || move.status === 'canceled')
    throw new TaskMoveStateError('This transfer cannot be controlled')
  await setMove(db, id, action ? { runner_action: action } : { runner_requested: 1 })
  return getTaskMove(db, id)
}

export async function resolveTaskMoveTarget(
  db: SlayzoneDb,
  input: { id: string; hubId: string; projectId: string }
): Promise<TaskMove> {
  const move = await getTaskMove(db, input.id)
  if (move.direction !== 'out' || !move.runnerRequested || move.step !== 'export')
    throw new TaskMoveStateError('This transfer is not awaiting a target')
  await setMove(db, input.id, {
    peer_hub_id: input.hubId,
    target_project_id: input.projectId,
    runner_requested: 0
  })
  return getTaskMove(db, input.id)
}

export async function clearTaskMoveAction(db: SlayzoneDb, id: string): Promise<void> {
  await setMove(db, id, { runner_action: null })
}

/** Same-hub relocation completed; preserve source rows and leave no redirects. */
export async function completeLocalTaskMove(
  db: SlayzoneDb,
  id: string,
  projectId: string
): Promise<TaskMove> {
  await setMove(db, id, {
    status: 'done',
    step: 'release',
    runner_requested: 0,
    target_project_id: projectId
  })
  return getTaskMove(db, id)
}
