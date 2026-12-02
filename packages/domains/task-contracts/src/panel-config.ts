import type { PanelConfig, WebPanelDefinition } from './types'
import {
  DEFAULT_PANEL_CONFIG,
  PREDEFINED_WEB_PANELS,
  DEFAULT_PANEL_ORDER,
  PANEL_ORDER_IDS
} from './types'
import { inferHostScopeFromUrl, inferProtocolFromUrl, normalizeDesktopProtocol } from './handoff'

/** Migrate legacy IDs to current names (e.g. 'assets' → 'artifacts').
 *  Applied before validation so renamed panels keep their saved position. */
function migrateLegacyId(id: string): string {
  if (id === 'assets') return 'artifacts'
  return id
}

/** Ensure config.order exists and contains every current panel ID (natives + web).
 *  Missing IDs are appended in their default position; removed web panels are pruned. */
export function mergePanelOrder(config: PanelConfig): PanelConfig {
  const validIds = new Set<string>([...PANEL_ORDER_IDS, ...config.webPanels.map((wp) => wp.id)])
  const prev = config.order ?? []
  const renamed = prev.map(migrateLegacyId)
  // Drop dups created by rename (e.g. legacy 'assets' + current 'artifacts' both present).
  const seen = new Set<string>()
  const deduped: string[] = []
  for (const id of renamed) {
    if (seen.has(id)) continue
    seen.add(id)
    deduped.push(id)
  }
  const filtered = deduped.filter((id) => validIds.has(id))
  const present = new Set(filtered)
  const missing: string[] = []
  for (const id of DEFAULT_PANEL_ORDER) if (validIds.has(id) && !present.has(id)) missing.push(id)
  for (const wp of config.webPanels)
    if (!present.has(wp.id) && !DEFAULT_PANEL_ORDER.includes(wp.id)) missing.push(wp.id)
  const next = [...filtered, ...missing]
  const changed =
    !config.order || next.length !== prev.length || next.some((id, i) => id !== prev[i])

  // Also migrate viewEnabled keys.
  let viewEnabled = config.viewEnabled
  let viewChanged = false
  if (viewEnabled) {
    const nextViewEnabled: typeof viewEnabled = { ...viewEnabled }
    for (const view of Object.keys(viewEnabled) as (keyof typeof viewEnabled)[]) {
      const v = viewEnabled[view]
      if (v && Object.prototype.hasOwnProperty.call(v, 'assets')) {
        const { assets, ...rest } = v
        nextViewEnabled[view] = Object.prototype.hasOwnProperty.call(rest, 'artifacts')
          ? rest
          : { ...rest, artifacts: assets }
        viewChanged = true
      }
    }
    if (viewChanged) viewEnabled = nextViewEnabled
  }

  if (!changed && !viewChanged) return config
  return { ...config, order: next, viewEnabled: viewEnabled ?? config.viewEnabled }
}

/** Merge predefined panels into stored config (adds missing, syncs defaults, skips user-deleted). */
export function mergePredefinedWebPanels(config: PanelConfig): PanelConfig {
  const existingIds = new Set(config.webPanels.map((wp) => wp.id))
  const deleted = new Set(config.deletedPredefined ?? [])
  const missing = PREDEFINED_WEB_PANELS.filter(
    (panel) => !existingIds.has(panel.id) && !deleted.has(panel.id)
  )
  const predefinedMap = new Map(PREDEFINED_WEB_PANELS.map((panel) => [panel.id, panel]))

  const synced = config.webPanels.map((panel) => {
    const predefined = predefinedMap.get(panel.id)
    const withShortcut =
      predefined && panel.shortcut !== predefined.shortcut
        ? { ...panel, shortcut: predefined.shortcut }
        : panel

    let migrated = withShortcut
    if (
      migrated.blockDesktopHandoff === undefined &&
      predefined?.blockDesktopHandoff !== undefined
    ) {
      migrated = { ...migrated, blockDesktopHandoff: predefined.blockDesktopHandoff }
    }

    if (migrated.handoffProtocol === undefined && predefined?.handoffProtocol !== undefined) {
      migrated = { ...migrated, handoffProtocol: predefined.handoffProtocol }
    } else if (migrated.handoffProtocol === undefined && migrated.blockDesktopHandoff === true) {
      const inferredProtocol = inferProtocolFromUrl(migrated.baseUrl)
      if (inferredProtocol) migrated = { ...migrated, handoffProtocol: inferredProtocol }
    }

    if (migrated.handoffHostScope === undefined && migrated.blockDesktopHandoff === true) {
      const inferredHostScope = inferHostScopeFromUrl(migrated.baseUrl)
      if (inferredHostScope) migrated = { ...migrated, handoffHostScope: inferredHostScope }
      else if (predefined?.handoffHostScope !== undefined)
        migrated = { ...migrated, handoffHostScope: predefined.handoffHostScope }
    }

    return migrated
  })

  const changed = missing.length > 0 || synced.some((panel, i) => panel !== config.webPanels[i])
  if (!changed) return config

  return { ...config, webPanels: [...synced, ...missing] }
}

const RESERVED_PANEL_SHORTCUTS = new Set(['k', 'b', 'e', 'g', 's'])

/** Validate a panel keyboard shortcut. Returns null if valid, or an error message if invalid. */
export function validatePanelShortcut(
  letter: string,
  existingPanels: WebPanelDefinition[],
  excludeId?: string
): string | null {
  if (!letter) return null
  const l = letter.toLowerCase()
  if (l.length !== 1 || !/^[a-z]$/.test(l)) return 'Must be a single letter'
  if (RESERVED_PANEL_SHORTCUTS.has(l))
    return `Cmd+${l.toUpperCase()} is reserved for a built-in panel`
  const existing = existingPanels.find((wp) => wp.shortcut === l && wp.id !== excludeId)
  if (existing) return `Cmd+${l.toUpperCase()} is already used by ${existing.name}`
  return null
}

/** A web panel's editable fields, as a form holds them. */
export interface WebPanelEdit {
  name: string
  /** A bare host gets `https://`. */
  url: string
  /** One letter, or '' for none. */
  shortcut: string
  blockDesktopHandoff: boolean
  /** The desktop protocol to keep in the panel ('' = inferred from the URL). */
  handoffProtocol: string
}

export type WebPanelEditResult =
  | { ok: true; config: PanelConfig }
  | { ok: false; field: 'name' | 'url' | 'shortcut' | 'protocol'; error: string }

/**
 * Apply an edit to web panel `panelId` (Settings → Panels, and a panel's Settings…):
 * the new config, or the field that is wrong and why.
 */
export function editWebPanel(
  config: PanelConfig,
  panelId: string,
  edit: WebPanelEdit
): WebPanelEditResult {
  const name = edit.name.trim()
  if (!name) return { ok: false, field: 'name', error: 'Enter a name' }
  let url = edit.url.trim()
  if (!url) return { ok: false, field: 'url', error: 'Enter a URL' }
  if (!url.startsWith('http://') && !url.startsWith('https://')) url = `https://${url}`
  const shortcutError = edit.shortcut
    ? validatePanelShortcut(edit.shortcut, config.webPanels, panelId)
    : null
  if (shortcutError) return { ok: false, field: 'shortcut', error: shortcutError }
  const handoffProtocol = edit.blockDesktopHandoff
    ? (normalizeDesktopProtocol(edit.handoffProtocol) ?? inferProtocolFromUrl(url))
    : null
  if (edit.blockDesktopHandoff && !handoffProtocol)
    return { ok: false, field: 'protocol', error: 'Enter a valid protocol' }
  return {
    ok: true,
    config: {
      ...config,
      webPanels: config.webPanels.map((wp) =>
        wp.id === panelId
          ? {
              ...wp,
              name,
              baseUrl: url,
              shortcut: edit.shortcut.trim().toLowerCase() || undefined,
              blockDesktopHandoff: edit.blockDesktopHandoff,
              handoffProtocol: edit.blockDesktopHandoff
                ? (handoffProtocol ?? wp.handoffProtocol)
                : wp.handoffProtocol,
              handoffHostScope: edit.blockDesktopHandoff
                ? (inferHostScopeFromUrl(url) ?? wp.handoffHostScope)
                : wp.handoffHostScope
            }
          : wp
      )
    }
  }
}

/**
 * The per-user `panel_config` setting as stored (JSON) → a full PanelConfig:
 * predefined web panels merged, order completed. Anything unreadable is the
 * default config. A config missing `webPanels` is tolerated (the merge helpers
 * index it, and throwing would silently reset the user's whole panel setup).
 */
export function parsePanelConfig(raw: string | null | undefined): PanelConfig {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as PanelConfig
      if (!Array.isArray(parsed.webPanels)) parsed.webPanels = []
      return mergePanelOrder(mergePredefinedWebPanels(parsed))
    } catch {
      /* ignore */
    }
  }
  return DEFAULT_PANEL_CONFIG
}
