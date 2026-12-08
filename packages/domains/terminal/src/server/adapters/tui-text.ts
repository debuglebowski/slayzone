import type { PromptInfo } from './types'

const ESC = '\x1b'

// Operating-system commands (window title, hyperlinks, cwd reports). The body
// may end with BEL, with ESC-backslash, or with the 8-bit string terminator.
const OSC_PATTERN = new RegExp(`${ESC}\\][^\\x07\\x1b\\x9c]*(?:\\x07|\\x9c|${ESC}\\\\)`, 'g')
// Control sequences: colours, cursor moves, erase, private modes.
const CSI_PATTERN = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]`, 'g')
// G0/G1 character-set designation.
const CHARSET_PATTERN = new RegExp(`${ESC}[()][0-2AB]`, 'g')

/** Plain text of a PTY chunk: OSC, CSI and charset escapes removed. */
export function stripTerminalControl(chunk: string): string {
  return chunk.replace(OSC_PATTERN, '').replace(CSI_PATTERN, '').replace(CHARSET_PATTERN, '')
}

/** Split terminal text into lines, accepting CR, LF or CRLF endings. */
export function terminalLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/)
}

const YES_NO_CHOICE = /\[y\/n\]/i
const SELECTED_MENU_ROW = /^\s*❯\s*\d+\./

/**
 * Prompt heuristics shared by TUIs that render Claude-Code-style prompts:
 *   - a `[Y/n]` / `[y/N]` choice → permission
 *   - a numbered menu whose highlighted row starts with `❯ <n>.` → input
 *   - a line ending in `?` → question (that line, trimmed)
 * `raw` is the chunk as received, `plain` the same chunk without escapes.
 */
export function detectTuiPrompt(raw: string, plain: string): PromptInfo | null {
  if (YES_NO_CHOICE.test(plain)) return { type: 'permission', text: raw, position: 0 }

  const lines = terminalLines(plain)
  if (lines.some((line) => SELECTED_MENU_ROW.test(line))) {
    return { type: 'input', text: raw, position: 0 }
  }

  const asked = lines.find((line) => line.trimEnd().endsWith('?'))
  if (asked === undefined) return null
  const text = asked.trim()
  return { type: 'question', text, position: Math.max(raw.indexOf(text), 0) }
}
