/**
 * Views in the tab store: defaults, parsing, and the actions the sidebar uses.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { defaultViews, parseView, parseViews, uniqueViewName, VIEW_SETTING_DEFAULTS } from './views'
import { useTabStore } from './useTabStore'
import { viewPresetLayout } from '@slayzone/task-contracts'

describe('views model', () => {
  it('a new user gets the defaults; a saved empty list stays empty', () => {
    expect(parseViews(undefined).map((v) => v.name)).toEqual(['Needs me', 'Overview'])
    expect(parseViews([])).toEqual([])
  })

  it('reads what it can and drops the rest', () => {
    const views = parseViews([
      { id: 'a', name: '  Bugs ', icon: 'bug', scope: 'p1', preset: 'inbox', layout: null },
      { id: 'a', name: 'duplicate' },
      { name: 'no id' },
      { id: 'b', icon: 'nope', preset: 'nope', layout: { v: 2 } }
    ])
    expect(views).toEqual([
      {
        id: 'a',
        name: 'Bugs',
        icon: 'bug',
        scope: 'p1',
        ...VIEW_SETTING_DEFAULTS,
        preset: 'inbox',
        layout: null
      },
      {
        id: 'b',
        name: 'View',
        icon: 'grid',
        scope: null,
        ...VIEW_SETTING_DEFAULTS,
        preset: 'blank',
        layout: null
      }
    ])
  })

  it('a view saved before its settings existed gets the defaults: everything, counted, notified, on the phone', () => {
    expect(VIEW_SETTING_DEFAULTS).toEqual({
      show: 'all',
      badge: 'asks',
      notify: 'asks',
      phone: true
    })
    const old = parseView({ id: 'v', name: 'Old', icon: 'inbox', scope: null, preset: 'inbox' })
    expect(old).toMatchObject(VIEW_SETTING_DEFAULTS)
  })

  it('reads saved settings, and falls back per field on unknown values', () => {
    const v = parseView({
      id: 'v',
      name: 'Bugs',
      show: 'bugs',
      badge: 'all',
      notify: 'off',
      phone: false
    })
    expect(v).toMatchObject({ show: 'bugs', badge: 'all', notify: 'off', phone: false })
    const odd = parseView({ id: 'v', show: 'nope', badge: 3, notify: null, phone: 'yes' })
    expect(odd).toMatchObject(VIEW_SETTING_DEFAULTS)
  })

  it('the default views: Needs me shows what needs you; Overview everything; both counted and notified', () => {
    const [needs, overview] = defaultViews()
    expect(needs).toMatchObject({ show: 'needs', badge: 'asks', notify: 'asks', phone: true })
    expect(overview).toMatchObject({ show: 'all', badge: 'asks', notify: 'asks', phone: true })
  })

  it("a project's view saved on the overview moves to the project preset while untouched", () => {
    const overview = viewPresetLayout('overview')
    const base = { id: 'p-view', name: 'Site', icon: 'grid', scope: 'p1', preset: 'overview' }
    // Never shown, or shown and only resized: the project preset from now on.
    expect(parseView({ ...base, layout: null })).toMatchObject({ preset: 'project', layout: null })
    expect(parseView({ ...base, layout: { ...overview, rev: 4 } })).toMatchObject({
      preset: 'project',
      layout: null
    })
    // Panels added or removed: the user's layout, left as it is.
    const custom = parseView({ ...base, layout: viewPresetLayout('inbox') })
    expect(custom).toMatchObject({ preset: 'overview' })
    expect(custom?.layout).not.toBeNull()
    // The built-in Overview scoped to a project, and unscoped views, keep their overview.
    expect(parseView({ ...base, id: 'view-overview', layout: null })).toMatchObject({
      preset: 'overview'
    })
    expect(parseView({ ...base, scope: null, layout: null })).toMatchObject({
      preset: 'overview'
    })
  })

  it('the project preset: the board as Kanban, then Editor, Git, Processes, Automations, as tabs of one group', () => {
    const layout = viewPresetLayout('project')
    expect(layout.columns).toHaveLength(1)
    expect(layout.columns[0].slots).toHaveLength(1)
    const slot = layout.columns[0].slots[0]
    expect(slot.tabs.map((t) => layout.instances[t.instanceId].kind)).toEqual([
      'tasks',
      'editor',
      'git',
      'processes',
      'automations'
    ])
    expect(slot.activeInstanceId).toBe(slot.tabs[0].instanceId)
    expect(layout.instances[slot.tabs[0].instanceId].name).toBe('Kanban')
  })

  it('names new views uniquely', () => {
    const views = [...defaultViews(), { ...defaultViews()[0], id: 'x', name: 'New view' }]
    expect(uniqueViewName(views, 'New view')).toBe('New view 2')
  })
})

describe('view actions', () => {
  beforeEach(() => {
    useTabStore.setState({
      views: defaultViews(),
      activeViewId: null,
      tabs: [{ type: 'home' }, { type: 'task', taskId: 't1', title: 'T' }],
      activeTabIndex: 1
    })
  })

  it('opening a view brings the Home tab to the front; null shows the board', () => {
    useTabStore.getState().openView('view-needs-me')
    expect(useTabStore.getState()).toMatchObject({
      activeViewId: 'view-needs-me',
      activeTabIndex: 0
    })
    useTabStore.getState().openView('missing')
    expect(useTabStore.getState().activeViewId).toBe('view-needs-me')
    useTabStore.getState().openView(null)
    expect(useTabStore.getState().activeViewId).toBeNull()
  })

  it('create, rename, duplicate, move and delete', () => {
    const s = () => useTabStore.getState()
    const id = s().createView()
    expect(s().activeViewId).toBe(id)
    // A view the user makes is counted but quiet, and off the phone.
    expect(s().views.find((v) => v.id === id)).toMatchObject({
      show: 'all',
      badge: 'asks',
      notify: 'off',
      phone: false
    })
    s().renameView(id, 'Bugs')
    s().updateView(id, { show: 'bugs', badge: 'all' })
    const copyId = s().duplicateView(id)
    expect(s().views.map((v) => v.name)).toEqual(['Needs me', 'Overview', 'Bugs', 'Bugs copy'])
    // The copy keeps the settings.
    expect(s().views.find((v) => v.id === copyId)).toMatchObject({ show: 'bugs', badge: 'all' })
    expect(s().duplicateView('missing')).toBeNull()
    s().moveView(id, 0)
    expect(s().views[0].name).toBe('Bugs')
    s().deleteView(id)
    expect(s().activeViewId).toBeNull()
    expect(s().views.map((v) => v.name)).toEqual(['Needs me', 'Overview', 'Bugs copy'])
  })

  it('Configure view changes only valid settings', () => {
    const s = () => useTabStore.getState()
    s().updateView('view-overview', {
      name: '  Fleet ',
      icon: 'bug',
      scope: 'p1',
      show: 'running',
      badge: 'off',
      notify: 'all',
      phone: false
    })
    expect(s().views[1]).toMatchObject({
      name: 'Fleet',
      icon: 'bug',
      scope: 'p1',
      show: 'running',
      badge: 'off',
      notify: 'all',
      phone: false
    })
    s().updateView('view-overview', {
      name: '  ',
      show: 'nope' as never,
      scope: null
    })
    expect(s().views[1]).toMatchObject({ name: 'Fleet', show: 'running', scope: null })
  })

  it("a project's 🏠 opens its view, made the first time: scoped, project, quiet", () => {
    const s = () => useTabStore.getState()
    const first = s().openProjectView('p1', 'Website')
    expect(first.created).toBe(true)
    expect(s().activeViewId).toBe(first.id)
    expect(s().activeTabIndex).toBe(0)
    expect(s().views.find((v) => v.id === first.id)).toMatchObject({
      name: 'Website',
      scope: 'p1',
      preset: 'project',
      badge: 'asks',
      notify: 'off',
      phone: false
    })
    s().openView('view-needs-me')
    const again = s().openProjectView('p1', 'Website renamed')
    expect(again).toEqual({ id: first.id, created: false })
    expect(s().activeViewId).toBe(first.id)
    expect(s().views.filter((v) => v.scope === 'p1')).toHaveLength(1)
    // A view the user scoped to a project is that project's view too.
    s().updateView('view-overview', { scope: 'p2' })
    expect(s().openProjectView('p2', 'Docs')).toEqual({ id: 'view-overview', created: false })
  })
})
