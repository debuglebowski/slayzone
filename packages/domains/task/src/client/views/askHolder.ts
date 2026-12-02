/**
 * Who has an open ask, if not the user (docs/plans/spaces-and-views.md, phase 4): the
 * agent it was handed to (✦ Send to agent), else the asking task's orchestrator until it
 * forwards the ask. The Inbox says "with <holder>"; the Tasks panel's Map sends the
 * question's dot to the holder. Null: the ask is with you.
 */
export interface AskHolderFields {
  handedTo: string | null
  handedToTitle?: string | null
  controllerId: string | null
  controllerTitle: string | null
  forwardedAt: string | null
}

export function askHolder(a: AskHolderFields): { id: string; title: string } | null {
  if (a.handedTo) return { id: a.handedTo, title: a.handedToTitle ?? 'an agent' }
  if (a.controllerId && !a.forwardedAt)
    return a.controllerTitle === null ? null : { id: a.controllerId, title: a.controllerTitle }
  return null
}
