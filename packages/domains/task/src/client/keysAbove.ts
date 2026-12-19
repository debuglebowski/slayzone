/** Settings, or an open Radix dialog or alert dialog not inside a popper (a popover's is). */
const ABOVE =
  '[data-testid="settings-view"], ' +
  '[role="dialog"][data-state="open"]:not([data-radix-popper-content-wrapper] *), ' +
  '[role="alertdialog"][data-state="open"]'
/** An open menu, select list or popover (`role="dialog"`), in its popper. */
const POPPER = '[data-radix-popper-content-wrapper]'
const POPPER_CONTENT = '[role="menu"], [role="listbox"], [role="dialog"]'

/**
 * On screen: an open surface inside a hidden `<Activity>` (a background tab's task panel)
 * stays in the DOM, its portal `display: none`, and is above nothing until shown.
 * An outgoing page can still be painted during its slide but is already inert.
 */
const rendered = (el: Element): boolean =>
  !el.closest('[inert], [hidden]') && el.checkVisibility?.({ visibilityProperty: true }) !== false

/**
 * A Radix dialog, menu, select or popover is open, or Settings covers the window: Esc and
 * the single-key modes' keys (Slay Mode's, the unfocused keys) belong to them.
 *
 * Given the key: a popover that holds no focus (a hover card, a nudge) is above only for
 * Esc, which closes it. A pending focus transfer also ignores those cards. Without an
 * argument (e.g. a press outside an unfocused panel), any open popover counts.
 */
export function somethingAbove(e?: KeyboardEvent | 'focus'): boolean {
  for (const el of document.querySelectorAll(ABOVE)) if (rendered(el)) return true
  for (const popper of document.querySelectorAll(POPPER)) {
    if (!rendered(popper)) continue
    // Radix retains both wrapper and content through the closing animation.
    for (const content of popper.querySelectorAll(POPPER_CONTENT)) {
      if (content.getAttribute('data-state') === 'closed' || !rendered(content)) continue
      if (content.getAttribute('role') !== 'dialog') return true
      if (!e || (e !== 'focus' && e.key === 'Escape') || content.contains(document.activeElement))
        return true
    }
  }
  return false
}
