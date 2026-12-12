import type {
  SuperSlayHistoryEntry,
  SuperSlayHistoryKind,
  SuperSlayUndoState
} from '@slayzone/history/shared'

export type TaskUndoDirection = 'undo' | 'redo'

export interface TaskUndoTask {
  taskId: string
  hubId: string | undefined
}

export type TaskUndoReplay = void | { stale: string }

export interface TaskUndoAction {
  label: string
  tasks: readonly TaskUndoTask[]
  undo: () => TaskUndoReplay | Promise<TaskUndoReplay>
  redo: () => TaskUndoReplay | Promise<TaskUndoReplay>
  afterReplay?: (which: TaskUndoDirection) => void | Promise<void>
}

interface SessionEventInput {
  sessionId: string
  kind: SuperSlayHistoryKind
  taskId: string | null
  payload?: Record<string, unknown> | null
}

interface SessionEvent {
  sessionId: string
  event: SuperSlayHistoryEntry
}

interface Entry {
  id: string
  action?: TaskUndoAction
  history?: SessionEvent
  undo: SuperSlayUndoState | null
  undoOrder: number
}

export type TaskUndoResult =
  | { status: 'empty' | 'different' }
  | { status: 'applied'; id: string; label: string }
  | { status: 'stale'; id: string; label: string; reason: string }
  | { status: 'failed'; id: string; label: string; error: unknown }

interface LogChange {
  added?: SessionEvent
  updated?: readonly SessionEvent[]
}

interface ReplayAttempt {
  result: TaskUndoResult
  afterReplay?: TaskUndoAction['afterReplay']
}

const BOARD_LIMIT = 20
const NO_EVENTS: readonly SuperSlayHistoryEntry[] = []

export function createTaskUndoLog() {
  let entries: Entry[] = []
  let queue: Promise<void> = Promise.resolve()
  let branch = 0
  let undoOrder = 0
  let redoing: string | undefined
  const listeners = new Set<() => void>()
  const historyListeners = new Set<(change: LogChange) => void>()
  const historyBySession = new Map<string, readonly SuperSlayHistoryEntry[]>()

  function publish(change?: LogChange): void {
    if (change) {
      historyBySession.clear()
      for (const listener of historyListeners) listener(change)
    }
    for (const listener of listeners) listener()
  }

  function withUndo(entry: Entry, undo: SuperSlayUndoState | null, order = 0): Entry {
    const history = entry.history
    return {
      ...entry,
      undo,
      undoOrder: order,
      history: history && {
        ...history,
        event: {
          ...history.event,
          undo,
          undoneAt:
            undo === 'undone' ? Date.now() : undo === 'final' ? history.event.undoneAt : null
        }
      }
    }
  }

  function mark(id: string, undo: SuperSlayUndoState | null): void {
    const index = entries.findIndex((entry) => entry.id === id)
    if (index < 0) return
    const entry = withUndo(entries[index], undo, undo === 'undone' ? ++undoOrder : 0)
    if (undo === 'final' || undo === 'stale') entry.action = undefined
    if (entry.action || entry.history) entries[index] = entry
    else entries.splice(index, 1)
    publish(entry.history ? { updated: [entry.history] } : undefined)
  }

  function append(action?: TaskUndoAction, input?: SessionEventInput): string {
    const id = crypto.randomUUID()
    const history = input && {
      sessionId: input.sessionId,
      event: {
        id,
        at: Date.now(),
        kind: input.kind,
        taskId: input.taskId,
        payload: input.payload ?? null,
        undo: null,
        undoneAt: null
      }
    }
    const updated: SessionEvent[] = []
    if (action) {
      branch++
      entries = entries.flatMap((entry) => {
        // A redo already writing will either land or be finalized when it fails.
        if (entry.undo !== 'undone' || entry.id === redoing) return [entry]
        if (!entry.history) return []
        const finalized = withUndo(entry, 'final')
        if (finalized.history) updated.push(finalized.history)
        return [{ ...finalized, action: undefined }]
      })
      if (!input) {
        const board = entries.filter((entry) => !entry.history)
        if (board.length >= BOARD_LIMIT) entries = entries.filter((entry) => entry !== board[0])
      }
    }
    entries.push({ id, action, history, undo: null, undoOrder: 0 })
    publish(history || updated.length > 0 ? { added: history, updated } : undefined)
    return id
  }

  function target(which: TaskUndoDirection): Entry | undefined {
    if (which === 'undo') return entries.findLast((entry) => entry.action && entry.undo === null)
    let next: Entry | undefined
    for (const entry of entries) {
      if (entry.action && entry.undo === 'undone' && entry.undoOrder > (next?.undoOrder ?? 0))
        next = entry
    }
    return next
  }

  async function apply(which: TaskUndoDirection, id?: string): Promise<ReplayAttempt> {
    const next = target(which)
    if (!next?.action) return { result: { status: 'empty' } }
    if (id && id !== next.id) return { result: { status: 'different' } }
    const { action } = next
    const result = { id: next.id, label: action.label }
    const startedOn = branch
    if (which === 'redo') redoing = next.id
    try {
      const replay = await action[which]()
      if (replay) {
        mark(next.id, 'stale')
        return { result: { ...result, status: 'stale', reason: replay.stale } }
      }
    } catch (error) {
      if (which === 'redo' && startedOn !== branch) mark(next.id, 'final')
      return { result: { ...result, status: 'failed', error } }
    } finally {
      redoing = undefined
    }
    mark(next.id, which === 'redo' ? null : startedOn === branch ? 'undone' : 'final')
    return { result: { ...result, status: 'applied' }, afterReplay: action.afterReplay }
  }

  return {
    push: (action: TaskUndoAction, history?: SessionEventInput): string => append(action, history),
    event: (
      sessionId: string,
      kind: SuperSlayHistoryKind,
      taskId: string | null,
      payload?: Record<string, unknown> | null
    ): string => append(undefined, { sessionId, kind, taskId, payload }),
    markEventUndone: (id: string): void => mark(id, 'final'),
    expireSession(sessionId: string): void {
      entries = entries.filter((entry) => entry.history?.sessionId !== sessionId)
      historyBySession.delete(sessionId)
      publish()
    },
    sessionEvents(sessionId: string | null): readonly SuperSlayHistoryEntry[] {
      if (!sessionId) return NO_EVENTS
      const cached = historyBySession.get(sessionId)
      if (cached) return cached
      const events = entries.flatMap(({ history }) =>
        history?.sessionId === sessionId ? [history.event] : []
      )
      historyBySession.set(sessionId, events)
      return events
    },
    target(which: TaskUndoDirection): { id: string; label: string } | undefined {
      const entry = target(which)
      if (entry?.action) return { id: entry.id, label: entry.action.label }
      return undefined
    },
    step(which: TaskUndoDirection, id?: string): Promise<TaskUndoResult> {
      const operation = queue.then(() => apply(which, id))
      // Report the write as soon as it lands. Presentation (showing the task again)
      // still finishes before the next write, and can be dropped if the session left.
      queue = operation.then(({ afterReplay }) => afterReplay?.(which)).catch(() => undefined)
      return operation.then(({ result }) => result)
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onHistoryChange(listener: (change: LogChange) => void): void {
      historyListeners.add(listener)
    }
  }
}

// Renderer module lifetime. Home, project views and SuperSlay share this instance.
export const taskUndoLog = createTaskUndoLog()

export interface TaskUndoAPI {
  push: (action: TaskUndoAction) => string
  undo: (id?: string) => Promise<string | undefined>
}

async function replayLabel(which: TaskUndoDirection, id?: string): Promise<string | undefined> {
  const result = await taskUndoLog.step(which, id)
  return result.status === 'applied' ? result.label : undefined
}

export const boardTaskUndo = {
  push: (action: TaskUndoAction): string => taskUndoLog.push(action),
  undo: (id?: string): Promise<string | undefined> => replayLabel('undo', id),
  redo: (): Promise<string | undefined> => replayLabel('redo')
} satisfies TaskUndoAPI & { redo: () => Promise<string | undefined> }
