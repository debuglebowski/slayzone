import type { Task } from './types'

/**
 * `needs_attention_at` once `needs_attention` is set to `on` (`now`: epoch ms): stamped
 * as the flag turns on, kept while it stays on, null once it is off. The hub writes it
 * in SQL with the flag (task ops `updateTask`); a client predicting the write (an
 * optimistic update, the mobile demo hub) uses this.
 */
export function needsAttentionAtAfter(
  task: Pick<Task, 'needs_attention' | 'needs_attention_at'>,
  on: boolean,
  now: number
): number | null {
  if (!on) return null
  return task.needs_attention && task.needs_attention_at != null ? task.needs_attention_at : now
}
