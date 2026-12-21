import { describe, expect, it } from 'vitest'
import {
  isFullBleedRoute,
  normalizeRoute,
  routeFromLegacyTab,
  routeFromProjectTab,
  sameRoute,
  settingsPageKey,
  type SettingsRoute
} from './settings-route'

describe('routeFromLegacyTab', () => {
  const cases: Array<[string | undefined, SettingsRoute]> = [
    [undefined, { kind: 'prefs', page: 'appearance' }],
    ['appearance', { kind: 'prefs', page: 'appearance' }],
    ['appearance/layout', { kind: 'prefs', page: 'layout' }],
    ['panels', { kind: 'prefs', page: 'panels' }],
    ['panels/browser-extensions', { kind: 'prefs', page: 'panels/browser' }],
    ['panels/terminal', { kind: 'prefs', page: 'panels/terminal' }],
    ['panels/web:figma', { kind: 'prefs', page: 'panels/web:figma' }],
    ['telemetry', { kind: 'prefs', page: 'telemetry' }],
    ['spaces', { kind: 'prefs', page: 'spaces' }],
    // Settings › Lenses became Settings › Spaces.
    ['lenses', { kind: 'prefs', page: 'spaces' }],
    ['voice', { kind: 'prefs', page: 'voice' }],
    ['needs-you', { kind: 'prefs', page: 'needs-you' }],
    ['slay-mode', { kind: 'prefs', page: 'slay-mode' }],
    ['rest', { kind: 'prefs', page: 'rest' }],
    ['labs', { kind: 'app', page: 'labs' }],
    ['about', { kind: 'app', page: 'about' }],
    ['diagnostics', { kind: 'app', page: 'about' }],
    ['cli', { kind: 'app', page: 'cli' }],
    ['worktrees', { kind: 'hub', hubId: null, tab: 'worktrees' }],
    ['ai-providers', { kind: 'hub', hubId: null, tab: 'providers' }],
    ['ai-providers/codex', { kind: 'hub', hubId: null, tab: 'providers', sub: 'codex' }],
    ['permissions', { kind: 'hub', hubId: null, tab: 'providers' }],
    ['hooks', { kind: 'hub', hubId: null, tab: 'providers' }],
    ['mcp', { kind: 'hub', hubId: null, tab: 'mcp' }],
    ['backup', { kind: 'hub', hubId: null, tab: 'backups' }],
    ['data', { kind: 'hub', hubId: null, tab: 'data' }],
    ['connections', { kind: 'hubs' }],
    ['hubs', { kind: 'hubs' }],
    ['server', { kind: 'hubs' }],
    ['computer', { kind: 'hubs' }],
    ['no-such-tab', { kind: 'prefs', page: 'appearance' }]
  ]
  it.each(cases)('%s', (tab, route) => {
    expect(routeFromLegacyTab(tab)).toEqual(route)
  })
})

describe('routeFromProjectTab', () => {
  it('maps the project dialog tabs onto project routes', () => {
    expect(routeFromProjectTab('p1')).toEqual({ kind: 'project', projectId: 'p1', tab: 'general' })
    expect(routeFromProjectTab('p1', 'tasks/statuses')).toEqual({
      kind: 'project',
      projectId: 'p1',
      tab: 'tasks/statuses'
    })
    expect(routeFromProjectTab('p1', 'integrations')).toEqual({
      kind: 'project',
      projectId: 'p1',
      tab: 'integrations'
    })
  })
})

describe('sameRoute', () => {
  it('compares structurally', () => {
    expect(sameRoute({ kind: 'hubs' }, { kind: 'hubs' })).toBe(true)
    expect(
      sameRoute({ kind: 'hub', hubId: 'a', tab: 'mcp' }, { kind: 'hub', hubId: 'a', tab: 'agents' })
    ).toBe(false)
  })
})

describe('settingsPageKey', () => {
  it('ignores the one-shot onboarding request, so acknowledging it keeps the page mounted', () => {
    // The onboarding route forces Integrations; its acknowledgement navigates here.
    expect(
      settingsPageKey({ kind: 'project', projectId: 'p', tab: 'general', onboarding: 'linear' })
    ).toBe(settingsPageKey({ kind: 'project', projectId: 'p', tab: 'integrations' }))
  })

  it('still tells real pages apart', () => {
    expect(settingsPageKey({ kind: 'project', projectId: 'p', tab: 'general' })).not.toBe(
      settingsPageKey({ kind: 'project', projectId: 'p', tab: 'integrations' })
    )
    expect(settingsPageKey({ kind: 'project', projectId: 'p', tab: 'general' })).not.toBe(
      settingsPageKey({ kind: 'project', projectId: 'q', tab: 'general' })
    )
    expect(settingsPageKey({ kind: 'prefs', page: 'appearance' })).not.toBe(
      settingsPageKey({ kind: 'prefs', page: 'layout' })
    )
  })
})

describe('normalizeRoute', () => {
  it('sends a provider page under Agents to Providers, and keeps the Agents page', () => {
    expect(normalizeRoute({ kind: 'hub', hubId: 'h', tab: 'agents', sub: 'codex' })).toEqual({
      kind: 'hub',
      hubId: 'h',
      tab: 'providers',
      sub: 'codex'
    })
    const agents: SettingsRoute = { kind: 'hub', hubId: 'h', tab: 'agents' }
    expect(normalizeRoute(agents)).toBe(agents)
  })

  it('sends the old lenses page to spaces and leaves other routes alone', () => {
    expect(normalizeRoute({ kind: 'prefs', page: 'lenses' })).toEqual({
      kind: 'prefs',
      page: 'spaces'
    })
    const layout: SettingsRoute = { kind: 'prefs', page: 'layout' }
    expect(normalizeRoute(layout)).toBe(layout)
  })

  it('only renames a preferences page: another scope keeps a page called lenses', () => {
    const app: SettingsRoute = { kind: 'app', page: 'lenses' }
    expect(normalizeRoute(app)).toBe(app)
    const hub: SettingsRoute = { kind: 'hub', hubId: null, tab: 'lenses' }
    expect(normalizeRoute(hub)).toBe(hub)
  })

  it('the renamed page is the same page: one key, so it does not remount', () => {
    expect(settingsPageKey(normalizeRoute({ kind: 'prefs', page: 'lenses' }))).toBe(
      settingsPageKey({ kind: 'prefs', page: 'spaces' })
    )
  })
})

describe('isFullBleedRoute', () => {
  it('the space builder uses the whole view; other pages are a column', () => {
    expect(isFullBleedRoute({ kind: 'prefs', page: 'spaces' })).toBe(true)
    expect(isFullBleedRoute(routeFromLegacyTab('lenses'))).toBe(true)
    for (const route of [
      { kind: 'prefs', page: 'layout' },
      { kind: 'app', page: 'spaces' },
      { kind: 'hubs' }
    ] satisfies SettingsRoute[])
      expect(isFullBleedRoute(route)).toBe(false)
  })
})
