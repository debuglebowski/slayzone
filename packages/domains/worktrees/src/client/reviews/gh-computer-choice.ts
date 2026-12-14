/**
 * The words of the review inbox's "which computer reads GitHub" picker (sync bar): why
 * automatic passed a computer over, and the picker's choices.
 *
 * @module worktrees/client/reviews/gh-computer-choice
 */
import type { ReviewPrsResult } from '../../shared/review-prs'
import type { ReviewGhComputers } from '../../server/reviews-router'

type FallbackFrom = ReviewPrsResult['computer']['fallbackFrom']

/** Why automatic did not use the computer it passed over; null: none was. */
export function ghFallbackNote(from: FallbackFrom): string | null {
  if (!from) return null
  const name = from.name ?? 'your chosen computer'
  switch (from.reason) {
    case 'needs-update':
      return `${name} needs a SlayZone update`
    case 'update-pending':
      return `${name} has an update pending`
    case 'signed-out':
      return `gh is not signed in on ${name}`
    case 'offline':
      return `${name} is offline`
    default:
      return null
  }
}

const STATE_WORD = {
  ok: null,
  'needs-update': 'needs update',
  'update-pending': 'update pending',
  'signed-out': 'gh signed out'
} as const

export interface GhComputerChoice {
  /** `auto`, or a computer id. */
  value: string
  label: string
  /** What else to know: automatic's pick, the default, why it cannot answer. */
  detail: string | null
}

/** The picker: the selected value and its items, automatic first. */
export function ghComputerChoices(answer: ReviewGhComputers): {
  value: string
  items: GhComputerChoice[]
} {
  const items: GhComputerChoice[] = [
    {
      value: 'auto',
      label: 'Automatic',
      detail: answer.automatic ? answer.automatic.name : 'none can read GitHub'
    }
  ]
  for (const c of answer.computers) {
    const words = [c.isDefault ? 'default' : null, STATE_WORD[c.state]].filter(Boolean)
    items.push({ value: c.id, label: c.name, detail: words.length ? words.join(' · ') : null })
  }
  const chosen = answer.chosenId
  if (chosen && !answer.computers.some((c) => c.id === chosen))
    items.push({ value: chosen, label: chosen, detail: 'offline' })
  return { value: chosen ?? 'auto', items }
}
