/**
 * A Radix dialog, menu, select or popover is open, or Settings covers the window: Esc and
 * the single-key modes' keys (SuperSlay's, the unfocused keys) belong to them.
 */
export function somethingAbove(): boolean {
  return !!document.querySelector(
    '[data-testid="settings-view"], [role="dialog"][data-state="open"], ' +
      '[role="alertdialog"][data-state="open"], ' +
      '[data-radix-popper-content-wrapper]:has([role="menu"], [role="listbox"], [role="dialog"])'
  )
}
