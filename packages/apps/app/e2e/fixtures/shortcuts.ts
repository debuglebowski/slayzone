import type { Page } from '@playwright/test'
import { shortcutDefinitions } from '@slayzone/shortcuts'

/** Shortcut-string modifier → Playwright key name. `mod` is the platform's primary key. */
const PLAYWRIGHT_MODIFIERS: Readonly<Record<string, string>> = {
  mod: process.platform === 'darwin' ? 'Meta' : 'Control',
  ctrl: 'Control',
  shift: 'Shift',
  alt: 'Alt'
}

/** Named keys whose Playwright spelling has an inner capital (capitalising alone is wrong). */
const CAMEL_KEYS: Readonly<Record<string, string>> = {
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  bracketleft: 'BracketLeft',
  bracketright: 'BracketRight'
}

/** A non-modifier part as Playwright names it: `n` → `N`, `escape` → `Escape`. */
function playwrightKeyName(part: string): string {
  if (part.length === 1) return part.toUpperCase()
  return CAMEL_KEYS[part] ?? part[0].toUpperCase() + part.slice(1)
}

/**
 * The Playwright `keyboard.press` string for a registry shortcut's DEFAULT binding on
 * this OS (`search` → `Meta+K` on macOS). Overrides are not consulted: specs that
 * rebind a shortcut press the new combo themselves.
 */
export function shortcutKey(id: string): string {
  const def = shortcutDefinitions.find((d) => d.id === id)
  if (!def) throw new Error(`shortcutKey: no shortcut with id "${id}" in the registry`)
  if (def.defaultKeys === null) {
    throw new Error(`shortcutKey: shortcut "${id}" has no default binding to press`)
  }
  return def.defaultKeys
    .split('+')
    .map((part) => PLAYWRIGHT_MODIFIERS[part] ?? playwrightKeyName(part))
    .join('+')
}

/** Press a registry shortcut's default binding in `page`. */
export async function pressShortcut(page: Page, id: string): Promise<void> {
  await page.keyboard.press(shortcutKey(id))
}
