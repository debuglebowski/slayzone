/**
 * The terminal's own reports in what xterm.js writes to a PTY's stdin: mouse
 * tracking and focus in/out. Agent TUIs (claude-code, codex) switch these on, so
 * they flow through the same write path as keystrokes — the hub's input analysis
 * and the client's error reporting both need to tell them from typing.
 */

// SGR (1006) and SGR-Pixels (1016): CSI < Cb ; Cx ; Cy M|m. The dominant
// encoding — 94.3% of observed ESC-bearing writes had exactly this shape.
const SGR_MOUSE = /\x1b\[<\d{1,5};\d{1,5};\d{1,5}[Mm]/g
// X10 / VT200 (1000, 1002, 1003): CSI M then exactly three payload bytes,
// which are raw values and may themselves look like anything.
const X10_MOUSE = /\x1b\[M[\s\S]{3}/g
// Focus tracking (1004): CSI I on focus in, CSI O on focus out. Note this is
// CSI O (`ESC [ O`), not SS3 (`ESC O`) which prefixes F1–F4.
const FOCUS_REPORT = /\x1b\[[IO]/g

/**
 * Drop the terminal's own reports, keeping everything the user actually typed.
 *
 * Deliberately narrow. A false strip silently eats a keystroke, which is far
 * worse than letting an unrecognised report through — so this covers only the
 * encodings confirmed in the wild, and `appendInput`'s cap is the backstop for
 * anything else. urxvt (1015) mouse reports are NOT stripped: their shape
 * (`CSI Cb ; Cx ; Cy M`) is ambiguous with ordinary CSI input.
 */
export function stripTerminalReports(data: string): string {
  return data
    .replace(SGR_MOUSE, '')
    .replace(X10_MOUSE, '')
    .replace(FOCUS_REPORT, '')
}

/** True when `data` is nothing but terminal reports (nothing the user typed). */
export function isTerminalReportsOnly(data: string): boolean {
  return data.length > 0 && stripTerminalReports(data) === ''
}
