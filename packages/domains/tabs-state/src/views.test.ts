/**
 * Views in the tab store: defaults, parsing, and the actions the sidebar uses.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  dashboardProjectOf,
  dashboardView,
  dashboardViewId,
  defaultViews,
  legacyDashboards,
  parseView,
  parseViews,
  soleProjectOf,
  uniqueViewName,
  viewProjectOf,
  VIEW_SETTING_DEFAULTS
} from './views'
import { persistedViewState, useTabStore } from './useTabStore'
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
        projectIds: ['p1'],
        ...VIEW_SETTING_DEFAULTS,
        // Scoped to p1: a view filtered to it, never forced onto the dashboard preset.
        // Saved on the Inbox preset (removed): its Tasks panel instead.
        preset: 'tasks',
        layout: null
      },
      {
        id: 'b',
        name: 'View',
        icon: 'grid',
        projectIds: [],
        ...VIEW_SETTING_DEFAULTS,
        preset: 'blank',
        layout: null
      }
    ])
  })

  it('a view saved before its settings existed gets the defaults: everything, counted, notified, on the phone', () => {
    expect(VIEW_SETTING_DEFAULTS).toEqual({
      taskFilters: [],
      badge: 'needs',
      notify: 'needs',
      phone: true
    })
    const old = parseView({ id: 'v', name: 'Old', icon: 'inbox', scope: null, preset: 'inbox' })
    expect(old).toMatchObject({ ...VIEW_SETTING_DEFAULTS, projectIds: [] })
  })

  it('several projects and task filters; one of each saved before both took several', () => {
    const v = parseView({
      id: 'v',
      projectIds: ['p2', 'p1', 'p2', '', 3],
      taskFilters: ['bugs', 'nope', 'needs', 'bugs']
    })
    expect(v).toMatchObject({ projectIds: ['p2', 'p1'], taskFilters: ['needs', 'bugs'] })
    expect(soleProjectOf(v!)).toBeNull()
    const old = parseView({ id: 'v', scope: 'p1', show: 'review' })
    expect(old).toMatchObject({ projectIds: ['p1'], taskFilters: ['review'] })
    expect(soleProjectOf(old!)).toBe('p1')
    // Old "all": none of either; the new fields win over the old ones.
    expect(parseView({ id: 'v', scope: null, show: 'all' })).toMatchObject({
      projectIds: [],
      taskFilters: []
    })
    expect(
      parseView({ id: 'v', scope: 'p1', show: 'bugs', projectIds: [], taskFilters: [] })
    ).toMatchObject({ projectIds: [], taskFilters: [] })
  })

  it('a view saved in v0.46 (Inbox, asks): Needs you instead, same id and name', () => {
    const inboxLayout = {
      v: 1,
      rev: 2,
      layoutId: 'view:inbox',
      columns: [
        {
          id: 'inbox:00000001',
          size: { unit: 'fr', value: 1 },
          slots: [
            {
              id: 'inbox:00000001',
              weight: 1,
              activeInstanceId: 'inbox:00000001',
              tabs: [{ instanceId: 'inbox:00000001' }]
            }
          ]
        }
      ],
      instances: { 'inbox:00000001': { id: 'inbox:00000001', kind: 'inbox', settings: {} } }
    }
    const needsMe = parseView({
      id: 'view-needs-me',
      name: 'Needs me',
      icon: 'inbox',
      projectIds: [],
      taskFilters: ['needs'],
      badge: 'asks',
      notify: 'asks',
      phone: true,
      preset: 'inbox',
      layout: inboxLayout
    })
    expect(needsMe).toMatchObject({
      id: 'view-needs-me',
      name: 'Needs me',
      icon: 'inbox',
      taskFilters: ['needs'],
      badge: 'needs',
      notify: 'needs',
      preset: 'tasks'
    })
    expect(Object.values(needsMe!.layout!.instances).map((i) => i.kind)).toEqual(['tasks'])
    // The old Overview: the board beside the Inbox and Activity — the Inbox just goes.
    const overview = parseView({
      id: 'view-overview',
      name: 'Overview',
      preset: 'overview',
      badge: 'asks',
      notify: 'all',
      layout: {
        v: 1,
        rev: 0,
        layoutId: 'view:overview',
        columns: [
          {
            id: 'c1',
            size: { unit: 'fr', value: 1 },
            slots: [{ id: 's1', weight: 1, tabs: [{ instanceId: 'tasks:00000001' }] }]
          },
          {
            id: 'c2',
            size: { unit: 'fr', value: 1 },
            slots: [
              { id: 's2', weight: 1, tabs: [{ instanceId: 'inbox:00000001' }] },
              { id: 's3', weight: 1, tabs: [{ instanceId: 'activity:00000001' }] }
            ]
          }
        ],
        instances: {
          'tasks:00000001': { id: 'tasks:00000001', kind: 'tasks', settings: {} },
          'inbox:00000001': { id: 'inbox:00000001', kind: 'inbox', settings: {} },
          'activity:00000001': { id: 'activity:00000001', kind: 'activity', settings: {} }
        }
      }
    })
    expect(overview).toMatchObject({ badge: 'needs', notify: 'all', preset: 'overview' })
    expect(
      overview!.layout!.columns.map((c) => c.slots.map((sl) => sl.tabs[0].instanceId))
    ).toEqual([['tasks:00000001'], ['activity:00000001']])
  })

  it('reads saved settings, and falls back per field on unknown values', () => {
    const v = parseView({
      id: 'v',
      name: 'Bugs',
      taskFilters: ['bugs'],
      badge: 'all',
      notify: 'off',
      phone: false
    })
    expect(v).toMatchObject({ taskFilters: ['bugs'], badge: 'all', notify: 'off', phone: false })
    const odd = parseView({ id: 'v', show: 'nope', badge: 3, notify: null, phone: 'yes' })
    expect(odd).toMatchObject(VIEW_SETTING_DEFAULTS)
  })

  it('the default views: Needs me shows what needs you; Overview everything; both counted and notified', () => {
    const [needs, overview] = defaultViews()
    expect(needs).toMatchObject({
      taskFilters: ['needs'],
      badge: 'needs',
      notify: 'needs',
      phone: true,
      preset: 'tasks'
    })
    expect(overview).toMatchObject({
      taskFilters: [],
      badge: 'needs',
      notify: 'needs',
      phone: true
    })
  })

  it("the dashboards saved as views: each project's first scoped view, its layout kept only on the current preset", () => {
    const custom = viewPresetLayout('tasks')
    const ids = ['tasks', 'editor', 'git', 'processes', 'automations'].map((k) => `${k}:00000001`)
    const tabbed = {
      v: 1,
      rev: 3,
      layoutId: 'view:project',
      columns: [
        {
          id: ids[0],
          size: { unit: 'fr', value: 1 },
          slots: [
            {
              id: ids[0],
              weight: 1,
              activeInstanceId: ids[0],
              tabs: ids.map((instanceId) => ({ instanceId }))
            }
          ]
        }
      ],
      instances: Object.fromEntries(
        ids.map((id) => [id, { id, kind: id.split(':')[0], settings: {} }])
      )
    }
    const base = { name: 'Site', icon: 'grid', scope: 'p1' }
    const views = parseViews([
      { ...base, id: 'old', preset: 'overview', layout: viewPresetLayout('overview') },
      // A second view of the same project is not its dashboard: a filtered view.
      { ...base, id: 'second', preset: 'blank', layout: custom },
      // A user-made view that was another project's dashboard, never reset: no layout.
      { ...base, id: 'made', scope: 'p2', preset: 'blank', layout: custom },
      // On the preset and customized since: the user's layout moves along.
      { ...base, id: 'done', scope: 'p3', preset: 'project', layout: custom },
      // On the preset's first, tabbed version: no layout.
      { ...base, id: 'tabbed', scope: 'p5', preset: 'project', layout: tabbed },
      // The built-in Overview scoped to a project, and unscoped views: never.
      { ...base, id: 'view-overview', scope: 'p4', preset: 'overview', layout: null },
      { ...base, id: 'all', scope: null, preset: 'overview', layout: null }
    ])
    const found = Object.fromEntries(legacyDashboards(views).map((d) => [d.viewId, d]))
    expect(Object.keys(found).sort()).toEqual(['done', 'made', 'old', 'tabbed'])
    expect(found.old).toEqual({ viewId: 'old', projectId: 'p1', layout: null })
    expect(found.made).toEqual({ viewId: 'made', projectId: 'p2', layout: null })
    expect(found.tabbed).toEqual({ viewId: 'tabbed', projectId: 'p5', layout: null })
    expect(found.done).toMatchObject({ viewId: 'done', projectId: 'p3' })
    expect(found.done.layout).not.toBeNull()
  })

  it("a project's dashboard: built from the project, on the project preset, quiet", () => {
    const layout = viewPresetLayout('project')
    expect(dashboardViewId('p1')).toBe('dashboard:p1')
    expect(dashboardProjectOf('dashboard:p1')).toBe('p1')
    expect(dashboardProjectOf('view-overview')).toBeNull()
    expect(dashboardProjectOf(null)).toBeNull()
    expect(dashboardView({ id: 'p1', name: 'Website' }, layout)).toEqual({
      id: 'dashboard:p1',
      name: 'Website',
      icon: 'grid',
      projectIds: ['p1'],
      taskFilters: [],
      badge: 'off',
      notify: 'off',
      phone: false,
      preset: 'project',
      layout
    })
    const views = [
      ...defaultViews(),
      { ...defaultViews()[0], id: 'f', projectIds: ['p2'] },
      { ...defaultViews()[0], id: 'two', projectIds: ['p1', 'p2'] }
    ]
    expect(viewProjectOf(views, 'dashboard:p1')).toBe('p1')
    expect(viewProjectOf(views, 'f')).toBe('p2')
    // Several projects: no one project for the shortcuts and project panels.
    expect(viewProjectOf(views, 'two')).toBeNull()
    expect(viewProjectOf(views, 'view-overview')).toBeNull()
    expect(viewProjectOf(views, null)).toBeNull()
  })

  it("the project preset: the board as Kanban, then the project's panels in columns of their own, hidden", () => {
    const layout = viewPresetLayout('project')
    const slots = layout.columns.map((c) => c.slots[0])
    expect(slots.map((s) => layout.instances[s.tabs[0].instanceId].kind)).toEqual([
      'tasks',
      'editor',
      'git',
      'processes',
      'automations'
    ])
    expect(slots.map((s) => s.tabs.length)).toEqual([1, 1, 1, 1, 1])
    expect(slots.map((s) => !!s.hidden)).toEqual([false, true, true, true, true])
    expect(layout.instances[slots[0].tabs[0].instanceId].name).toBe('Kanban')
  })

  it('names new views uniquely', () => {
    const views = [...defaultViews(), { ...defaultViews()[0], id: 'x', name: 'New view' }]
    expect(uniqueViewName(views, 'New view')).toBe('New view 2')
  })
})

describe('view actions', () => {
  beforeEach(() => {
    useTabStore.setState({
      viewsEnabled: true,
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
      taskFilters: [],
      badge: 'needs',
      notify: 'off',
      phone: false
    })
    s().renameView(id, 'Bugs')
    s().updateView(id, { taskFilters: ['bugs'], badge: 'all' })
    const copyId = s().duplicateView(id)
    expect(s().views.map((v) => v.name)).toEqual(['Needs me', 'Overview', 'Bugs', 'Bugs copy'])
    // The copy keeps the settings.
    expect(s().views.find((v) => v.id === copyId)).toMatchObject({
      taskFilters: ['bugs'],
      badge: 'all'
    })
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
      projectIds: ['p1', 'p1', 'p2'],
      taskFilters: ['running', 'needs'],
      badge: 'off',
      notify: 'all',
      phone: false
    })
    expect(s().views[1]).toMatchObject({
      name: 'Fleet',
      icon: 'bug',
      projectIds: ['p1', 'p2'],
      taskFilters: ['needs', 'running'],
      badge: 'off',
      notify: 'all',
      phone: false
    })
    s().updateView('view-overview', {
      name: '  ',
      taskFilters: 'nope' as never,
      projectIds: []
    })
    expect(s().views[1]).toMatchObject({
      name: 'Fleet',
      taskFilters: ['needs', 'running'],
      projectIds: []
    })
  })

  it("a project's 🏠 opens its dashboard, never adding a view", () => {
    const s = () => useTabStore.getState()
    s().openProjectView('p1')
    expect(s().activeViewId).toBe('dashboard:p1')
    expect(s().activeTabIndex).toBe(0)
    expect(s().views.map((v) => v.id)).toEqual(['view-needs-me', 'view-overview'])
    // A view filtered to the project is not its dashboard.
    s().updateView('view-overview', { projectIds: ['p2'] })
    s().openProjectView('p2')
    expect(s().activeViewId).toBe('dashboard:p2')
  })

  it('the dashboards moved to their projects leave the list; one shown stays shown', () => {
    const s = () => useTabStore.getState()
    const view = (id: string, scope: string | null, preset = 'project') =>
      parseViews([{ id, name: id, scope, preset, layout: null }])[0]
    useTabStore.setState({
      views: [...defaultViews(), view('d1', 'p1'), view('f1', 'p1', 'blank'), view('kept', 'p2')],
      activeViewId: 'd1',
      dashboardsMoved: false
    })
    // `kept`'s project did not take it (an older hub): it stays, filtered to p2.
    s().finishDashboardMove([{ viewId: 'd1', projectId: 'p1' }])
    expect(s().views.map((v) => v.id)).toEqual(['view-needs-me', 'view-overview', 'f1', 'kept'])
    expect(s().activeViewId).toBe('dashboard:p1')
    expect(s().dashboardsMoved).toBe(true)
  })
})

describe('views off (the default)', () => {
  const load = (state: Record<string, unknown>) =>
    useTabStore
      .getState()
      ._loadState({ tabs: [{ type: 'home' }], activeTabIndex: 0, selectedProjectId: '', ...state })
  beforeEach(() => useTabStore.setState(useTabStore.getInitialState()))

  it('a new user: views off, the same two default views kept', () => {
    load({})
    const s = useTabStore.getState()
    expect(s.viewsEnabled).toBe(false)
    expect(s.views.map((v) => v.name)).toEqual(['Needs me', 'Overview'])
  })

  it('off: no view opens (Home shows the board); a saved shown view is not shown', () => {
    load({ activeViewId: 'view-needs-me' })
    expect(useTabStore.getState().activeViewId).toBeNull()
    useTabStore.getState().openView('view-overview')
    expect(useTabStore.getState().activeViewId).toBeNull()
    useTabStore.getState().openProjectView('p1')
    expect(useTabStore.getState().activeViewId).toBeNull()
  })

  it('on: views open; turning them off leaves the views and shows the board', () => {
    load({ viewsEnabled: true, activeViewId: 'view-needs-me' })
    expect(useTabStore.getState().activeViewId).toBe('view-needs-me')
    useTabStore.getState().setViewsEnabled(false)
    const s = useTabStore.getState()
    expect(s.activeViewId).toBeNull()
    expect(s.views.map((v) => v.name)).toEqual(['Needs me', 'Overview'])
    s.setViewsEnabled(true)
    s.openView('view-overview')
    expect(useTabStore.getState().activeViewId).toBe('view-overview')
  })

  it('the switch is saved', () => {
    load({ viewsEnabled: true })
    expect(persistedViewState(useTabStore.getState())).toMatchObject({ viewsEnabled: true })
  })
})
