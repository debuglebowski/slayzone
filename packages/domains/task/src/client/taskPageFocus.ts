/** A page can keep several groups mounted. Only the visible one can accept the keys. */
const FOCUS_TARGETS = [
  '[data-question-composer]',
  '[data-prompt-dock]',
  '[data-chat-panel] textarea',
  '.xterm-helper-textarea',
  'textarea'
]

/**
 * What a page takes focus on when the keys go to it: its question, its chat, its
 * terminal. A disabled or hidden field can silently reject focus. Try the next
 * candidate and report success only once focus actually lands.
 */
export function focusTaskPage(page: Element | null | undefined): boolean {
  if (!page?.isConnected) return false
  const tried = new Set<HTMLElement>()
  for (const selector of FOCUS_TARGETS) {
    for (const target of page.querySelectorAll<HTMLElement>(selector)) {
      if (tried.has(target)) continue
      tried.add(target)
      if (target.closest('[inert], [hidden]') || target.matches(':disabled')) continue
      if (target.checkVisibility?.({ visibilityProperty: true }) === false) continue
      target.focus({ preventScroll: true })
      if (document.activeElement === target) return true
    }
  }
  return false
}
