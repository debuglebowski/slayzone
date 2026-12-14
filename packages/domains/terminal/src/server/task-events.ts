/**
 * Cross-domain "stop every agent of a task" seam — electron-free.
 *
 * A task's agents can live in several places: PTYs and chat transports in the
 * process hosting the runtime, and chats owned by a computer. Only the host knows
 * them all, so it registers the real teardown via `setTaskAgentsStopper` at boot.
 * Default is a no-op so the server package works headless until then.
 *
 * Callers: a task reaching a terminal status (`onTaskReachedTerminal`, e.g.
 * integrations sync), closing a scratch terminal's tab (`pty.killTask`) and the
 * hub when a scratch task's last open tab closed (`apps/hub/src/scratch-agent-stop.ts`). The
 * task itself and its saved conversations are never touched.
 */
type TaskAgentsStopper = (taskId: string) => void | Promise<void>

let stopper: TaskAgentsStopper = () => {
  // No-op until the host registers the real teardown: headless server callers
  // have no PTYs or chat transports to tear down.
}

export function setTaskAgentsStopper(fn: TaskAgentsStopper): void {
  stopper = fn
}

/** Stop every PTY and chat agent of a task; resolves once the teardown is sent. */
export async function stopTaskAgents(taskId: string): Promise<void> {
  await stopper(taskId)
}

/** A task reached a terminal status (done/canceled): its agents stop. */
export function onTaskReachedTerminal(taskId: string): void {
  void stopTaskAgents(taskId).catch((err: unknown) => {
    console.error('[task-events] failed to stop agents of task', taskId, err)
  })
}

/**
 * Cross-domain "pause a task's main agent" seam: hibernate it now — the process
 * stops, the conversation stays, the task shows 💤 and resumes on open (or, for a
 * chat, on the next message). Only the host knows where the agent runs (a PTY in
 * its runtime, a chat on a computer), so it registers the real pause at boot.
 * Throws why it did not pause (nothing running, not resumable, busy…).
 */
type TaskAgentPauser = (taskId: string) => Promise<void>

let pauser: TaskAgentPauser = () =>
  Promise.reject(new Error('Pausing agents is not available on this hub'))

export function setTaskAgentPauser(fn: TaskAgentPauser): void {
  pauser = fn
}

/** Pause (hibernate now) the task's main agent; rejects with why it did not. */
export function pauseTaskAgent(taskId: string): Promise<void> {
  return pauser(taskId)
}
