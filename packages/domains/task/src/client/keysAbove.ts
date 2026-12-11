/** Settings, or an open Radix dialog or alert dialog not inside a popper (a popover's is). */
const ABOVE =
  '[data-testid="settings-view"], ' +
  '[role="dialog"][data-state="open"]:not([data-radix-popper-content-wrapper] *), ' +
  '[role="alertdialog"][data-state="open"]'
/** An open menu, select list or popover (`role="dialog"`), in its popper. */
const POPPER = '[data-radix-popper-content-wrapper]'
const POPPER_MENU = '[role="menu"], [role="listbox"]'
const POPPER_DIALOG = '[role="dialog"]'

/**
 * On screen: an open surface inside a hidden `<Activity>` (a background tab's task panel)
 * stays in the DOM, its portal `display: none`, and is above nothing until shown.
 * Engines without `checkVisibility` count every match.
 */
const rendered = (el: Element): boolean =>
  typeof el.checkVisibility === 'function' ? el.checkVisibility() : true

/**
 * A Radix dialog, menu, select or popover is open, or Settings covers the window: Esc and
 * the single-key modes' keys (SuperSlay's, the unfocused keys) belong to them.
 *
 * Given the key: a popover that holds no focus (a hover card, a nudge) is above only for
 * Esc, which closes it; every other key goes on past it. Without a key (a press, a focus
 * change), any open popover counts.
 */
export function somethingAbove(e?: KeyboardEvent): boolean {
  for (const el of document.querySelectorAll(ABOVE)) if (rendered(el)) return true
  for (const popper of document.querySelectorAll(POPPER)) {
    if (!rendered(popper)) continue
    if (popper.querySelector(POPPER_MENU)) return true
    if (!popper.querySelector(POPPER_DIALOG)) continue
    if (!e || e.key === 'Escape' || popper.contains(document.activeElement)) return true
  }
  return false
}
