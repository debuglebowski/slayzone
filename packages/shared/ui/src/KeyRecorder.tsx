import { useEffect } from 'react'
import { detectPlatform, normalizeHotkeyString, type Platform } from '@slayzone/shortcuts'
import { useStableCallback } from './use-stable-callback'

export interface KeyRecorderProps {
  active: boolean
  onCapture: (keys: string) => void
  onCancel: () => void
}

/** `key` values of presses that are only a modifier going down. */
const MODIFIER_ONLY = new Set([
  'Meta',
  'Control',
  'Shift',
  'Alt',
  'AltGraph',
  'OS',
  'Hyper',
  'Super'
])

/**
 * The key part of a recorded combo. With macOS Option held, `key` is whatever Option
 * composed (⌥X types ≈), so a letter or digit is taken from the physical key instead.
 */
function keyName(e: KeyboardEvent, platform: Platform): string {
  if (platform === 'mac' && e.altKey) {
    const physical = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code)
    if (physical) return (physical[1] ?? physical[2] ?? '').toLowerCase()
  }
  return e.key.toLowerCase()
}

/**
 * The canonical shortcut string for a press: modifiers as `mod`, `shift`, `alt`,
 * `ctrl` in that order, then the key. macOS: Cmd is `mod`, Control is `ctrl`.
 * Elsewhere Control or Meta is `mod` and there is no `ctrl`.
 */
function comboOf(e: KeyboardEvent, platform: Platform): string {
  const mac = platform === 'mac'
  const held: [boolean, string][] = [
    [mac ? e.metaKey : e.ctrlKey || e.metaKey, 'mod'],
    [e.shiftKey, 'shift'],
    [e.altKey, 'alt'],
    [mac && e.ctrlKey, 'ctrl']
  ]
  const parts = held.filter(([down]) => down).map(([, name]) => name)
  parts.push(keyName(e, platform))
  return normalizeHotkeyString(parts.join('+'))
}

/**
 * Renders nothing. While `active`, the next key combination pressed is swallowed
 * (window capture phase, ahead of every app shortcut handler) and reported through
 * `onCapture`; Escape reports `onCancel` instead. A lone modifier keeps it waiting.
 */
export function KeyRecorder({ active, onCapture, onCancel }: KeyRecorderProps): null {
  const capture = useStableCallback(onCapture)
  const cancel = useStableCallback(onCancel)

  useEffect(() => {
    if (!active) return
    const platform = detectPlatform()
    const intercept = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') cancel()
      else if (!MODIFIER_ONLY.has(e.key)) capture(comboOf(e, platform))
    }
    window.addEventListener('keydown', intercept, true)
    return () => window.removeEventListener('keydown', intercept, true)
  }, [active, capture, cancel])

  return null
}
