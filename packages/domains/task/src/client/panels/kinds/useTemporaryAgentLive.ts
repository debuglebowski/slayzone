import { useTabStore } from '@slayzone/tabs-state'

/**
 * Whether a task's agent follows the temporary-task rule "starts on any open".
 *
 * A temporary task's tab IS its agent: open the tab, the agent runs; close it, the hub
 * stops the agent (`apps/hub/src/scratch-agent-stop.ts`). So it is only "always live"
 * while that tab is open. A page of a closed temporary task shown elsewhere (a view,
 * Slay Mode, a page kept ready) gets false: its agent does not start by itself, the
 * Start gate shows, like any task's.
 */
export function useTemporaryAgentLive(task: { id: string; is_temporary: boolean }): boolean {
  const tabOpen = useTabStore((s) => s.tabs.some((t) => t.type === 'task' && t.taskId === task.id))
  return task.is_temporary && tabOpen
}
