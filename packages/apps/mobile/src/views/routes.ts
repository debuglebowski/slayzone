/**
 * The Views tab's screens (`app/(tabs)/(views)/`):
 *
 *   /views          the views marked "On the phone", each with its open questions' count
 *   /views/<id>     one view: its open questions one card at a time, and the answered ones
 *
 * A view is named by its id alone: every view comes from one hub, the primary one
 * (`PhoneViewsProvider`).
 */

export const VIEWS = '/views'

export function viewHref(viewId: string): string {
  return `${VIEWS}/${encodeURIComponent(viewId)}`
}
