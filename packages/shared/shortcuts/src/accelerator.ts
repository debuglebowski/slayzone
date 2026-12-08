import { detectPlatform, type Platform } from './platform'

/** Named non-modifier keys shown as their keycap label rather than the capitalized name. */
const KEYCAP_LABELS: Record<string, string> = {
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  pageup: 'PgUp',
  pagedown: 'PgDn'
}

const DISPLAY_MAP_MAC: Record<string, string> = {
  ...KEYCAP_LABELS,
  mod: '⌘',
  shift: '⇧',
  alt: '⌥',
  ctrl: '⌃',
  enter: '↩',
  period: '.',
  comma: ',',
  slash: '/',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']'
}
const DISPLAY_MAP_OTHER: Record<string, string> = {
  ...KEYCAP_LABELS,
  mod: 'Ctrl',
  shift: 'Shift',
  alt: 'Alt',
  ctrl: 'Ctrl',
  period: '.',
  comma: ',',
  slash: '/',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']'
}

/** Punctuation key names react-hotkeys-hook expects (matches e.code lowercased).
 *  Maps the literal char → key name used in shortcut strings. */
const PUNCT_TO_NAME: Record<string, string> = {
  '.': 'period',
  ',': 'comma',
  '/': 'slash',
  '\\': 'backslash',
  '[': 'bracketleft',
  ']': 'bracketright'
}
/** Reverse: name → literal char, for raw keydown matching against e.key. */
const NAME_TO_PUNCT: Record<string, string> = Object.fromEntries(
  Object.entries(PUNCT_TO_NAME).map(([k, v]) => [v, k])
)

/** Normalize punctuation chars in a hotkey string to the names react-hotkeys-hook expects.
 *  Used by code that records new bindings; safe to apply repeatedly. */
export function normalizeHotkeyString(keys: string): string {
  return keys
    .split('+')
    .map((part) => PUNCT_TO_NAME[part] ?? part)
    .join('+')
}

/** First letter upper-cased; a single character simply becomes its capital. */
function capitalise(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * Render each `+`-separated part through `labels` (falling back to the capitalised
 * name) and glue the results with `glue`. The shared core of both display formats.
 */
function renderShortcut(
  keys: string | null,
  labels: Record<string, string>,
  glue: string
): string | null {
  if (keys === null) return null
  const rendered: string[] = []
  for (const part of keys.split('+')) rendered.push(labels[part] ?? capitalise(part))
  return rendered.join(glue)
}

/**
 * Compact badge/tooltip text for a shortcut: glyphs on macOS (`mod+shift+d` → ⌘⇧D),
 * words run together elsewhere (CtrlShiftD). `null` (unbound) stays `null`.
 */
export function formatKeysForDisplay(
  keys: string | null,
  platform: Platform = detectPlatform()
): string | null {
  return renderShortcut(keys, platform === 'mac' ? DISPLAY_MAP_MAC : DISPLAY_MAP_OTHER, '')
}

/**
 * Compose a UI label with an optional shortcut hint in parentheses.
 * Returns the bare label when keys is null — safe replacement for template interpolation.
 */
export function withShortcut(label: string, keys: string | null): string {
  return keys ? `${label} (${keys})` : label
}

const VERBOSE_MAP_MAC: Record<string, string> = {
  ...KEYCAP_LABELS,
  mod: 'Cmd',
  shift: 'Shift',
  alt: 'Opt',
  ctrl: 'Ctrl',
  period: '.',
  comma: ',',
  slash: '/',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']'
}
const VERBOSE_MAP_OTHER: Record<string, string> = {
  ...KEYCAP_LABELS,
  mod: 'Ctrl',
  shift: 'Shift',
  alt: 'Alt',
  ctrl: 'Ctrl',
  period: '.',
  comma: ',',
  slash: '/',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']'
}

/**
 * Spelled-out shortcut text for prose, menus and hints: `Cmd+Shift+.` on macOS,
 * `Ctrl+.` elsewhere. `null` (unbound) stays `null`.
 */
export function formatKeysVerbose(
  keys: string | null,
  platform: Platform = detectPlatform()
): string | null {
  return renderShortcut(keys, platform === 'mac' ? VERBOSE_MAP_MAC : VERBOSE_MAP_OTHER, '+')
}

/** Shortcut-string tokens whose Electron accelerator spelling is not just capitalised. */
const ACCELERATOR_TOKENS: Record<string, string> = {
  ...NAME_TO_PUNCT,
  mod: 'CmdOrCtrl',
  shift: 'Shift',
  alt: 'Alt',
  ctrl: 'Ctrl'
}

/** A shortcut string as an Electron menu accelerator (`mod+shift+d` → `CmdOrCtrl+Shift+D`). */
export function toElectronAccelerator(keys: string | null): string | null {
  if (keys === null) return null
  return keys
    .split('+')
    .map((token) => ACCELERATOR_TOKENS[token] ?? capitalise(token))
    .join('+')
}

/** Keys that move the caret in a text field, whatever modifiers come with them. */
const CARET_KEYS = new Set([
  'arrowleft',
  'arrowright',
  'arrowup',
  'arrowdown',
  'home',
  'end',
  'pageup',
  'pagedown'
])

/**
 * Whether `keys` (e.g. "mod+arrowleft") is a combo a focused text field, the editor or
 * the terminal uses to move the caret. A shortcut bound to one must leave those alone —
 * fire only when no text has focus, as a browser's ⌘← back does.
 */
export function movesTextCaret(keys: string | null): boolean {
  if (!keys) return false
  const parts = keys.split('+')
  return CARET_KEYS.has(parts[parts.length - 1] ?? '')
}

/** The physical modifier keys a shortcut demands, plus its one non-modifier key. */
interface Chord {
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
  /** Lower-cased, punctuation names already turned into their literal character. */
  key: string
}

/** One key press as both matchers see it, whatever API it came from. */
interface Press {
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
  key: string
  /** The un-composed character under the finger, when the physical code names one. */
  physical: string | undefined
}

/**
 * Turn a shortcut string into the chord it means on `platform`. On macOS `mod` is
 * Command and `ctrl` is Control; elsewhere both are Control and Meta is never wanted.
 */
function chordFor(keys: string, platform: Platform): Chord {
  const chord: Chord = { meta: false, control: false, shift: false, alt: false, key: '' }
  for (const token of keys.toLowerCase().split('+')) {
    if (token === 'mod') {
      if (platform === 'mac') chord.meta = true
      else chord.control = true
    } else if (token === 'ctrl') chord.control = true
    else if (token === 'shift') chord.shift = true
    else if (token === 'alt') chord.alt = true
    else chord.key = NAME_TO_PUNCT[token] ?? token
  }
  return chord
}

/**
 * `KeyA` → `a`, and with `digits` also `Digit7` → `7`. Anything else (or no code at all)
 * names no single character.
 */
function characterOfCode(code: string | undefined, digits: boolean): string | undefined {
  if (!code) return undefined
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return letter[1].toLowerCase()
  if (!digits) return undefined
  const digit = /^Digit(\d)$/.exec(code)
  return digit ? digit[1] : undefined
}

function pressFits(press: Press, chord: Chord, platform: Platform): boolean {
  if (
    press.meta !== chord.meta ||
    press.control !== chord.control ||
    press.shift !== chord.shift ||
    press.alt !== chord.alt
  ) {
    return false
  }
  // macOS Option composes another character (⌥R types ®), so `key` is useless for an
  // Option chord on a character key: trust the physical key when there is one.
  const composed = platform === 'mac' && chord.alt && chord.key.length === 1
  if (composed && press.physical !== undefined) return press.physical === chord.key
  return press.key.toLowerCase() === chord.key
}

/**
 * True when a DOM keydown is exactly the shortcut `keys` on this platform: the same
 * key (case-insensitive, punctuation names accepted) with precisely the shortcut's
 * modifiers, no more and no fewer. An unbound shortcut (`null`) matches nothing.
 * Off macOS a held Win/Super (Meta) key always rules a match out. For raw listeners
 * that cannot go through the shortcut registry.
 */
export function matchesShortcut(e: KeyboardEvent, keys: string | null): boolean {
  if (!keys) return false
  const platform = detectPlatform()
  return pressFits(
    {
      meta: e.metaKey,
      control: e.ctrlKey,
      shift: e.shiftKey,
      alt: e.altKey,
      key: e.key ?? '',
      physical: characterOfCode(e.code, true)
    },
    chordFor(keys, platform),
    platform
  )
}

/** Electron's before-input-event Input shape (subset we need). */
export interface ElectronInput {
  type: string
  key: string
  code?: string
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
}

/**
 * `matchesShortcut` for Electron's `before-input-event`, where the main process sees
 * keys before the page does. Only a `keyDown` can match; modifiers must be exactly the
 * shortcut's. With macOS Option held, letter keys are compared by their physical code.
 */
export function matchesElectronInput(
  input: ElectronInput,
  keys: string | null,
  platform: Platform = detectPlatform()
): boolean {
  if (!keys || input.type !== 'keyDown') return false
  return pressFits(
    {
      meta: input.meta,
      control: input.control,
      shift: input.shift,
      alt: input.alt,
      key: input.key,
      physical: characterOfCode(input.code, false)
    },
    chordFor(keys, platform),
    platform
  )
}
