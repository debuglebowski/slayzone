/**
 * The browser panel's zoom, remembered per site (origin), like a browser does: on this
 * device only (localStorage), for every browser panel. A site at the default zoom has
 * no entry.
 */

const STORAGE_KEY = 'slayzone:browser-site-zoom'

function originOf(url: string): string | null {
  try {
    const { origin } = new URL(url)
    return origin && origin !== 'null' ? origin : null
  } catch {
    return null
  }
}

/** Whether `a` and `b` are the same site (origin) for zoom. */
export function sameZoomSite(a: string, b: string): boolean {
  const o = originOf(a)
  return o !== null && o === originOf(b)
}

function load(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && v > 0) out[k] = v
    return out
  } catch {
    return {}
  }
}

/** The zoom (percent) remembered for `url`'s site, else `defaultPct`. */
export function siteZoom(url: string, defaultPct: number): number {
  const origin = originOf(url)
  return (origin && load()[origin]) || defaultPct
}

/** Remember `pct` for `url`'s site; the default forgets it. */
export function rememberSiteZoom(url: string, pct: number, defaultPct: number): void {
  const origin = originOf(url)
  if (!origin) return
  const all = load()
  if (pct === defaultPct) delete all[origin]
  else all[origin] = pct
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Storage full or unavailable: the zoom still applies, it just isn't remembered.
  }
}
