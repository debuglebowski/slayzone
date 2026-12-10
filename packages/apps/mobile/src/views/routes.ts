/**
 * The Views tab's screens (`app/(tabs)/(views)/`):
 *
 *   /views          the views marked "On the phone", each with its count
 *   /views/<id>     one view: its open tasks, Needs you first
 *
 * A view is named by its id alone: every view comes from one hub, the primary one
 * (`PhoneViewsProvider`).
 */

export const VIEWS = '/views'

export function viewHref(viewId: string): string {
  return `${VIEWS}/${encodeURIComponent(viewId)}`
}
