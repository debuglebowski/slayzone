import { ensureMainTab, setTabAgentState, tabsEvents } from '@slayzone/task-terminals/server'
import type { PtyAccess, RestApiDeps } from '../types'

const DEFAULT_TIMEOUT_MS = 5_000
const FAILURE_CACHE_TTL_MS = 5_000

export type EnsureAliveResult = Awaited<ReturnType<PtyAccess['requestEnsureAlive']>>
export type StartMainPtyResult = EnsureAliveResult | 'no-task'

const failureCache = new Map<string, { result: EnsureAliveResult; expiresAt: number }>()

interface TaskRow {
  id: string
  agent_id: string | null
  main_agent_tab_id: string | null
}

async function taskForMainPty(deps: RestApiDeps, taskId: string): Promise<TaskRow | undefined> {
  return deps.db.get<TaskRow>('SELECT id, agent_id, main_agent_tab_id FROM tasks WHERE id = ?', [
    taskId
  ])
}

/** Auto-start only when the addressed tab is the task's current main tab. */
export async function extractMainTaskId(
  deps: RestApiDeps,
  sessionId: string
): Promise<string | null> {
  const [taskId, tabId, extra] = sessionId.split(':')
  if (!taskId || !tabId || extra !== undefined) return null
  const task = await taskForMainPty(deps, taskId)
  return task && (task.main_agent_tab_id ?? task.id) === tabId ? taskId : null
}

/** Ensure a task's main PTY is alive.
 *  - Verifies the task exists.
 *  - Ensures the main tab row exists via the shared `ensureMainTab` (same impl
 *    the `tabs:ensureMain` IPC handler uses) so CLI-driven flows don't race
 *    the renderer's mount-time row creation.
 *  - Sets `agent_state='running'` so TerminalStarter skips its idle gate on next
 *    mount (in every startup mode except `manual`).
 *  - Broadcasts `tabs:changed` so any open useTaskTerminals re-fetches the row
 *    and propagates the new `agentState` prop to TerminalStarter, which then
 *    auto-mounts <Terminal> → spawns via pty:create IPC.
 *  - Broadcasts `app:open-task` so a closed task tab still gets mounted.
 *  - Awaits the renderer's ack via requestEnsureAlive (force:false). Renderer
 *    polls pty.exists and acks when alive.
 *  - 5s in-memory failure cache short-circuits repeated cold-write storms when
 *    the renderer can't mount.
 *
 *  Caller guarantees `deps.pty` is present (routes 501 before reaching here). */
export async function startMainPty(
  deps: RestApiDeps,
  pty: PtyAccess,
  taskId: string,
  opts: { timeoutMs?: number } = {}
): Promise<StartMainPtyResult> {
  const task = await taskForMainPty(deps, taskId)
  if (!task) return 'no-task'
  const tabId = task.main_agent_tab_id ?? task.id
  const sessionId = `${taskId}:${tabId}`
  if (pty.hasLivePty(sessionId)) return 'already-alive'

  const cached = failureCache.get(sessionId)
  if (cached && cached.expiresAt > Date.now()) return cached.result

  const tab = await ensureMainTab(deps.db, taskId, task.agent_id ?? 'terminal')
  await setTabAgentState(deps.db, tab.id, 'running')
  // Dual-emit: legacy IPC broadcast + tRPC tabsEvents (subscribers in slice 5).
  deps.legacyBroadcast?.('tabs:changed', { taskId })
  tabsEvents.emit('tabs:changed', { taskId })
  deps.menu?.emit('open-task', { taskId })
  deps.legacyBroadcast?.('app:open-task', taskId) // slice 5: drop legacy send

  const result = await pty.requestEnsureAlive(taskId, {
    force: false,
    timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  })

  if (result === 'ok' || result === 'already-alive') {
    failureCache.delete(sessionId)
  } else if (result === 'timeout' || result === 'error') {
    failureCache.set(sessionId, { result, expiresAt: Date.now() + FAILURE_CACHE_TTL_MS })
  }
  return result
}
