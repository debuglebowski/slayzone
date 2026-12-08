/**
 * The tree toolbar's footer pins (`sidebarFooterPins`): which More entries show as
 * buttons of their own, and how a default pin added in a later release reaches users who
 * already changed their pins.
 */

/** The More entries pinned to the tree toolbar's footer until the user changes them. */
export const DEFAULT_SIDEBAR_FOOTER_PINS: readonly string[] = [
  'new',
  'superslay',
  'search',
  'usage-analytics',
  'leaderboard'
]

/** The defaults of the releases before the offered defaults were kept. */
const FIRST_SIDEBAR_FOOTER_PINS: readonly string[] = [
  'new',
  'search',
  'usage-analytics',
  'leaderboard'
]

/** Persisted pins: the strings, once each, in order; `defaults` when there are none saved. */
export function parsePins(raw: unknown, defaults: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [...defaults]
  return [...new Set(raw.filter((p: unknown): p is string => typeof p === 'string'))]
}

/**
 * The saved pins, plus each default pin this user was never offered (one a later
 * release added, SuperSlay's ⚡) at its default place — after the nearest default before
 * it that is pinned, else first — and the defaults offered so far. A default the user
 * unpinned stays unpinned: it was offered. Nothing saved: the defaults.
 */
export function footerPinsWithNewDefaults(
  rawPins: unknown,
  rawOffered: unknown
): { pins: string[]; offered: string[] } {
  if (!Array.isArray(rawPins))
    return { pins: [...DEFAULT_SIDEBAR_FOOTER_PINS], offered: [...DEFAULT_SIDEBAR_FOOTER_PINS] }
  const pins = parsePins(rawPins, DEFAULT_SIDEBAR_FOOTER_PINS)
  const offered = parsePins(rawOffered, FIRST_SIDEBAR_FOOTER_PINS)
  DEFAULT_SIDEBAR_FOOTER_PINS.forEach((id, i) => {
    if (offered.includes(id)) return
    offered.push(id)
    if (pins.includes(id)) return
    const before = DEFAULT_SIDEBAR_FOOTER_PINS.slice(0, i)
      .reverse()
      .find((p) => pins.includes(p))
    pins.splice(before ? pins.indexOf(before) + 1 : 0, 0, id)
  })
  return { pins, offered }
}
