/**
 * Triage notifications: a desktop notification when a task lands in triage, for a view
 * whose Notify me is "Triage" and whose projects take the task (`TriageNotifier`).
 *
 * Pure: the notifier feeds the tasks in triage at each board change. The first look is
 * history (nothing notifies); after it, each task newly in triage notifies once,
 * through the first such view (sidebar order). A task that leaves triage and comes back
 * notifies again.
 *
 * @module tasks/client/triage/triage-notices
 */
import type { ViewDef } from '@slayzone/tabs-state'

/** What a notice reads of a task. */
export interface TriageNoticeTask {
  id: string
  project_id: string
  title: string
}

/** The views that notify of new triage tasks. */
export function triageNoticeViews<V extends Pick<ViewDef, 'notify'>>(views: readonly V[]): V[] {
  return views.filter((v) => v.notify === 'triage')
}

/**
 * The tasks new in triage since `before` (null: the first look, all history), each with
 * the view it notifies through; `next` is what to pass next time.
 */
export function triageNoticeStep<
  T extends TriageNoticeTask,
  V extends Pick<ViewDef, 'id' | 'notify' | 'projectIds'>
>(
  before: ReadonlySet<string> | null,
  inTriage: readonly T[],
  views: readonly V[]
): { fresh: { task: T; view: V }[]; next: Set<string> } {
  const next = new Set(inTriage.map((t) => t.id))
  if (before === null) return { fresh: [], next }
  const noticeViews = triageNoticeViews(views)
  const fresh: { task: T; view: V }[] = []
  for (const task of inTriage) {
    if (before.has(task.id)) continue
    const view = noticeViews.find(
      (v) => v.projectIds.length === 0 || v.projectIds.includes(task.project_id)
    )
    if (view) fresh.push({ task, view })
  }
  return { fresh, next }
}

/** A new triage task's notification text. */
export function triageNoticeText(
  task: TriageNoticeTask,
  projectName: string | null
): {
  title: string
  body: string
} {
  return {
    title: 'New in Triage',
    body: projectName ? `${task.title} · ${projectName}` : task.title
  }
}
