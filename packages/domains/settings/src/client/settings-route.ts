/**
 * Where the full-window Settings view is (plans/settings-by-scope.md).
 *
 * A route names the scope a page edits, not a tab key: `prefs` and `app` pages are
 * this client's own; `hub`, `computer` and `project` pages render inside the owning
 * hub's `HubScope`, so every read and write goes to that hub. `hubId: null` is the
 * default hub, resolved when the page renders (legacy deep links never knew a hub).
 *
 * Structured rather than a path string: hub ids are `hub:<ws url>`, which a
 * `/`-joined path could not carry unambiguously.
 */
export type SettingsRoute =
  | { kind: 'prefs'; page: string }
  | { kind: 'app'; page: string }
  | { kind: 'hubs' }
  /** Every project on every hub, compared (phase 5). */
  | { kind: 'projects' }
  /** Search across every page, hub, computer and project. */
  | { kind: 'search'; query: string }
  | { kind: 'hub'; hubId: string | null; tab: string; sub?: string }
  | { kind: 'computer'; hubId: string; computerId: string; tab: string }
  | {
      kind: 'project'
      projectId: string
      tab: string
      /** A project just created from GitHub/Linear: Integrations opens its onboarding. */
      onboarding?: 'github' | 'linear' | 'jira'
    }

export const DEFAULT_SETTINGS_ROUTE: SettingsRoute = { kind: 'prefs', page: 'appearance' }

const PREFS_PAGES = new Set([
  'appearance',
  'layout',
  'tasks',
  'needs-you',
  'spaces',
  'views',
  'slay-mode',
  'rest',
  'panels',
  'voice',
  'telemetry'
])
/** Pages renamed since a link to them was made: old key → page. */
const PREFS_ALIASES: Record<string, string> = {
  lenses: 'spaces',
  'panels/browser-extensions': 'panels/browser'
}
const APP_PAGES = new Set(['labs', 'about', 'cli'])
/** Old dialog tab keys whose content is hub-wide. */
const HUB_TABS: Record<string, string> = {
  worktrees: 'worktrees',
  'ai-providers': 'providers',
  // chat slash builtins (`/permissions`, `/hooks`) always pointed here; the dialog
  // never had those keys and opened blank. A provider's page holds its chat
  // permission mode.
  permissions: 'providers',
  hooks: 'providers',
  mcp: 'mcp',
  backup: 'backups',
  data: 'data'
}
const HUBS_TABS = new Set(['connections', 'hubs', 'server', 'computer'])

/**
 * A tab key of the retired Settings dialog (the `open-settings` event detail, chat
 * builtins, `WorktreesTab`'s link) → its route. Unknown keys open the default page
 * rather than a blank one.
 */
export function routeFromLegacyTab(tab: string | null | undefined): SettingsRoute {
  if (!tab) return DEFAULT_SETTINGS_ROUTE
  if (tab === 'appearance/layout') return { kind: 'prefs', page: 'layout' }
  if (tab.startsWith('panels/') || PREFS_PAGES.has(tab) || PREFS_ALIASES[tab])
    return normalizeRoute({ kind: 'prefs', page: tab })
  if (APP_PAGES.has(tab)) return { kind: 'app', page: tab }
  // Diagnostics moved into About.
  if (tab === 'diagnostics') return { kind: 'app', page: 'about' }
  if (HUBS_TABS.has(tab)) return { kind: 'hubs' }
  if (tab.startsWith('ai-providers/')) {
    return { kind: 'hub', hubId: null, tab: 'providers', sub: tab.slice('ai-providers/'.length) }
  }
  const hubTab = HUB_TABS[tab]
  if (hubTab) return { kind: 'hub', hubId: null, tab: hubTab }
  return DEFAULT_SETTINGS_ROUTE
}

/**
 * A route as it is shown: a page renamed since (Settings › Lenses is Settings › Spaces)
 * goes to its new page.
 */
export function normalizeRoute(route: SettingsRoute): SettingsRoute {
  if (route.kind === 'prefs' && PREFS_ALIASES[route.page])
    return { kind: 'prefs', page: PREFS_ALIASES[route.page] }
  // A provider's page was a sub-page of Agents & providers before Providers split out.
  if (route.kind === 'hub' && route.tab === 'agents' && route.sub)
    return { ...route, tab: 'providers' }
  return route
}

/** Pages that use the whole width and height of the Settings view (the space builder). */
export function isFullBleedRoute(route: SettingsRoute): boolean {
  return route.kind === 'prefs' && route.page === 'spaces'
}

/** The retired project-settings dialog's `initialTab` → the project's route. */
export function routeFromProjectTab(projectId: string, tab?: string | null): SettingsRoute {
  return { kind: 'project', projectId, tab: tab || 'general' }
}

export function sameRoute(a: SettingsRoute, b: SettingsRoute): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * The identity of the page a route shows: the Settings view remounts its page when
 * this changes. A project route's `onboarding` is a one-shot request (it forces the
 * Integrations tab and is dropped once handled), not a different page: keying on it
 * remounted the page on acknowledgement and threw the onboarding landing away.
 */
export function settingsPageKey(route: SettingsRoute): string {
  if (route.kind === 'project' && route.onboarding) {
    const { onboarding: _onboarding, ...page } = route
    return JSON.stringify({ ...page, tab: 'integrations' })
  }
  return JSON.stringify(route)
}
