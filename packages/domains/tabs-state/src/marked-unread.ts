/**
 * Tasks the user marked unread in this window ("Mark as unread"), not yet seen rise
 * by the read-on-open guard (`ActiveTabSync`). The guard clears an unread flag that
 * rises on the task already on screen — the agent finished while the user watched —
 * but a rise the user asked for must stick. Per window and in memory: the mark only
 * has to outlive the round trip until its own update lands.
 */
const marked = new Set<string>()

/** The user marked `taskId` unread (call before the update is sent). */
export function noteMarkedUnread(taskId: string): void {
  marked.add(taskId)
}

/** Whether `taskId`'s unread came from the user's mark; consumes the mark. */
export function takeMarkedUnread(taskId: string): boolean {
  return marked.delete(taskId)
}
