/**
 * What a page takes focus on when the keys go to it: its question, its chat, its
 * terminal. False: nothing there to type in.
 */
export function focusTaskPage(page: Element | null | undefined): boolean {
  const target =
    page?.querySelector<HTMLElement>('[data-question-composer]') ??
    page?.querySelector<HTMLElement>('[data-chat-panel] textarea') ??
    page?.querySelector<HTMLElement>('.xterm-helper-textarea') ??
    page?.querySelector<HTMLElement>('textarea')
  target?.focus({ preventScroll: true })
  return !!target
}
