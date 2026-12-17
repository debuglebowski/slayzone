import { EventEmitter } from 'node:events'
import type { TaskLayoutChangedEvent } from '@slayzone/task-contracts'

interface TaskEventBase {
  taskId: string
  projectId: string
}

export interface TaskEventMap {
  'task:created': TaskEventBase
  'task:archived': TaskEventBase
  'task:unarchived': TaskEventBase
  'task:updated': TaskEventBase & { oldStatus?: string }
  'task:main-agent-changed': TaskEventBase & { tabId: string }
  /**
   * The hub user assigned to the task changed (T-100). Being assigned opens the task
   * to its assignee (access.ts), so who may see it changed too: from and to (null:
   * nobody).
   */
  'task:assignee-changed': TaskEventBase & { from: string | null; to: string | null }
  /**
   * Who may see these tasks may have changed: their parent, project or visibility
   * moved, or a task they hung under went away (access.ts decides a task by its chain
   * of parents and its project). Their subtasks are covered: each subtask's decision
   * depends on its ancestors. Emitted right after the write, before its other events.
   */
  'task:access-changed': { taskIds: readonly string[] }
  'task:deleted': TaskEventBase
  'task:restored': TaskEventBase
  'task:tag-changed': TaskEventBase & { tagId?: string | null }
  /**
   * The task's worktree path or base dir changed (made, removed, set, cleared,
   * inherited) — handed to the computer holding them, or staged for it. Clients
   * drop their copy of the task's paths and read them again (`task.onPathsChanged`).
   */
  'task:paths-changed': { taskId: string }
  /**
   * The task's panel layout was changed outside the task view (REST / `slay panels
   * layout`). The new layout reaches clients with the task row; open task views use
   * this to offer Undo on an agent's change and to release removed panels' state
   * (`task.onLayoutChanged`).
   */
  'task:layout-changed': TaskLayoutChangedEvent
}

export interface AgentSessionsEventMap {
  /**
   * Emitted whenever the agent-session set for a task changes — a new spawn,
   * a confirmed conversation id, or a reset. Payload carries the task id so each
   * renderer refetches only its own session list. Mirrors the
   * `agent-prompts:changed` pattern (adapted to this module's object-payload
   * TypedEmitter).
   */
  'agent-sessions:changed': { taskId: string }
}

class TypedEmitter<M> extends EventEmitter {
  override emit<K extends keyof M & string>(event: K, payload: M[K]): boolean {
    return super.emit(event, payload)
  }
  override on<K extends keyof M & string>(event: K, listener: (payload: M[K]) => void): this {
    return super.on(event, listener)
  }
  override off<K extends keyof M & string>(event: K, listener: (payload: M[K]) => void): this {
    return super.off(event, listener)
  }
}

export const taskEvents = new TypedEmitter<TaskEventMap>()

/**
 * Domain event bus for agent-session lifecycle changes. Fired from the session
 * write paths (`recordConversation`, `bindSessionToTask`, the reset route); the
 * tRPC `agentSessions.onChanged` subscription wraps it so each renderer refetches
 * the affected task's session list.
 */
export const agentSessionsEvents = new TypedEmitter<AgentSessionsEventMap>()

/** Emit `task:access-changed` for `taskIds` (none: nothing). */
export function emitTaskAccessChanged(taskIds: readonly string[]): void {
  if (taskIds.length > 0) taskEvents.emit('task:access-changed', { taskIds: [...taskIds] })
}

/** Emit `task:access-changed` when `previous` → `next` moved what decides its access. */
export function emitAccessChangedIfAny(
  previous:
    | { parent_id?: string | null; project_id?: string; visibility?: string | null }
    | null
    | undefined,
  next:
    | { id: string; parent_id?: string | null; project_id?: string; visibility?: string | null }
    | null
    | undefined
): void {
  if (!previous || !next) return
  if (
    (previous.parent_id ?? null) !== (next.parent_id ?? null) ||
    previous.project_id !== next.project_id ||
    (previous.visibility ?? null) !== (next.visibility ?? null)
  )
    emitTaskAccessChanged([next.id])
}

/** Emit `task:assignee-changed` when `previous` → `next` changed the assigned hub user. */
export function emitAssigneeChangedIfAny(
  previous: { assignee_user_id?: string | null } | null | undefined,
  next: { id: string; project_id: string; assignee_user_id?: string | null } | null | undefined
): void {
  if (!next) return
  const from = previous?.assignee_user_id ?? null
  const to = next.assignee_user_id ?? null
  if (from === to) return
  taskEvents.emit('task:assignee-changed', {
    taskId: next.id,
    projectId: next.project_id,
    from,
    to
  })
}
