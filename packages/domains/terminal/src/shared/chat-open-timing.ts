import { recordClientEvent } from '@slayzone/diagnostics/client'

/**
 * How long opening a chat takes, step by step, on the desktop and mobile clients:
 * one private diagnostic per open (`renderer.chat.open_timing`). Numbers and
 * flags only — `chat-privacy.ts` keeps finite numbers and booleans of a chat
 * diagnostic and drops everything else, so a step's name is its key.
 *
 * Steps are named by what finished, in ms since the open began (`hydrateMs`,
 * `openMs`, `appliedMs`, `paintedMs`); a step timed on its own ends in `…Ms` too
 * (`restoreMs`). Sizes are counts (`stateChars`, `tailEvents`, `replayEvents`).
 */

export const CHAT_OPEN_TIMING_EVENT = 'renderer.chat.open_timing'

export interface ChatOpenTimer {
  /** ms since the timer started, under `name`. The first mark of a name wins. */
  mark(name: string): void
  /** A count or a flag. Non-finite numbers are dropped. */
  set(name: string, value: number | boolean): void
  /** Run `work`, recording how long it took under `name`. */
  time<T>(name: string, work: () => T): T
  payload(): Record<string, number | boolean>
}

const defaultNow = (): number => performance.now()

export function createChatOpenTimer(now: () => number = defaultNow): ChatOpenTimer {
  const start = now()
  const values: Record<string, number | boolean> = {}
  const set = (name: string, value: number | boolean): void => {
    if (typeof value === 'number' && !Number.isFinite(value)) return
    values[name] = value
  }
  return {
    mark(name) {
      if (!(name in values)) set(name, Math.round(now() - start))
    },
    set,
    time(name, work) {
      const t = now()
      try {
        return work()
      } finally {
        set(name, Math.round(now() - t))
      }
    },
    payload: () => ({ ...values })
  }
}

/** The part of a tRPC client this needs (desktop and mobile alike). */
export interface ChatOpenTimingClient {
  diagnostics: {
    recordClientEvent: {
      mutate(input: {
        event: string
        level: 'info'
        message: string
        taskId: string
        payload: Record<string, unknown>
      }): Promise<unknown>
    }
  }
}

/** Record the open's timing. Never throws, never waits: diagnostics never escalate. */
export function reportChatOpenTiming(
  client: ChatOpenTimingClient,
  target: { taskId: string; tabId: string; mode: string; client: 'desktop' | 'mobile' },
  timer: ChatOpenTimer
): void {
  try {
    recordClientEvent(client, {
      event: CHAT_OPEN_TIMING_EVENT,
      level: 'info',
      message: 'chat open timing',
      taskId: target.taskId,
      payload: {
        tabId: target.tabId,
        mode: target.mode,
        mobile: target.client === 'mobile',
        ...timer.payload()
      }
    })
  } catch {
    /* diagnostics never escalate */
  }
}

export interface TaskOpenTiming {
  taskId: string
  source: string
  start: number
  visible: number
  details: number
}

// Only the requested main session can finish its task's trace. Hidden tabs and
// later remounts must not count as multi-second opens.
const pendingOpens = new Map<string, TaskOpenTiming>()

export function traceTaskDetails(sessionId: string, timing: TaskOpenTiming): () => void {
  const trace = { ...timing }
  pendingOpens.set(sessionId, trace)
  return () => {
    if (pendingOpens.get(sessionId) === trace) pendingOpens.delete(sessionId)
  }
}

export function reportTaskOpenAfterPaint(
  client: ChatOpenTimingClient,
  sessionId: string,
  panel: 'chat' | 'terminal'
): (() => void) | undefined {
  const trace = pendingOpens.get(sessionId)
  if (!trace) return
  return afterNextPaint(() => {
    if (pendingOpens.get(sessionId) !== trace) return
    pendingOpens.delete(sessionId)
    const { taskId, source, start, visible, details } = trace
    const end = performance.now()
    if (end - start > 60_000) return
    try {
      performance.measure(`sz:taskOpen:${source}:${panel}`, { start, end })
      recordClientEvent(client, {
        event: 'renderer.task.open_timing',
        level: 'info',
        message: 'task open timing',
        taskId,
        sessionId,
        payload: {
          remote: source.startsWith('remote:'),
          cold: source.endsWith(':cold'),
          chat: panel === 'chat',
          visibleMs: Math.round(visible - start),
          detailsMs: Math.round(details - start),
          usableMs: Math.round(end - start)
        }
      })
    } catch {
      /* diagnostics never escalate */
    }
  })
}

/** `cb` after the next painted frame (two animation frames; a timer where there are none). */
export function afterNextPaint(cb: () => void): () => void {
  if (typeof requestAnimationFrame !== 'function') {
    const timer = setTimeout(cb, 16)
    return () => clearTimeout(timer)
  }
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(cb)
  })
  return () => cancelAnimationFrame(frame)
}
