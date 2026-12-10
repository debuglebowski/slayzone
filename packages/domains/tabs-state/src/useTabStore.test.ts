/**
 * Tab store unit tests
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'

import {
  useTabStore,
  parseClosedTab,
  computeWarmTabCounts,
  pushWarmTabCounts,
  loadTabStoreState,
  resolveTaskTabHubs,
  persistedViewState,
  DEFAULT_AGENT_HEADER_PINS,
  DEFAULT_BROWSER_TOOLBAR_PINS,
  type ClosedTab,
  type TaskLookupTask
} from './useTabStore.js'
import { _setTrpcClientSingleton } from '@slayzone/transport/client'
import { primaryProjectsBlock } from './spaces.js'

// The store persists its view-state slice through tRPC on a 500ms debounce. Once
// `isLoaded` flips true (which `_loadState` does), any slice change schedules that
// write — so without a stub the timer fires after the assertions and crashes the
// run on "tRPC client not ready".
_setTrpcClientSingleton({
  settings: { set: { mutate: async () => {} } }
} as never)

const store = useTabStore

function reset() {
  store.setState(store.getInitialState())
}

beforeEach(reset)

describe('sidebar hub interleaving persistence', () => {
  test('loads saved interleaving and rejects malformed slots', () => {
    store.getState()._loadState({
      tabs: [{ type: 'home' }],
      activeTabIndex: 0,
      selectedProjectId: '',
      sidebarHubOrder: ['remote', 'local', 'local', 42, null] as string[]
    })
    expect(store.getState().sidebarHubOrder).toEqual(['remote', 'local', 'local'])
  })

  test('old view state defaults to server order', () => {
    store
      .getState()
      ._loadState({ tabs: [{ type: 'home' }], activeTabIndex: 0, selectedProjectId: '' })
    expect(store.getState().sidebarHubOrder).toEqual([])
  })
})

// Seed: focus on project A (task tab active), project B last viewed a task tab
// (tB) that is still open. This is the precondition for the home-icon bug.
function seedFocusedOnAWithBTaskOpen() {
  store.setState({
    tabs: [{ type: 'home' }, { type: 'task', taskId: 'tB', title: 'B-task' }],
    activeTabIndex: 1,
    selectedProjectId: 'pA',
    activeView: 'tabs',
    projectLastActiveTab: { pB: 'tB' },
    _taskLookup: {
      tasks: [{ id: 'tB', project_id: 'pB' }],
      projects: []
    }
  })
}

describe('useTabStore.selectProject', () => {
  // THE BUG: clicking project B's Home icon while focused on project A must land
  // on B's home (kanban) tab (index 0), NOT restore B's last task tab.
  test('home-icon click lands on home across project switch', () => {
    seedFocusedOnAWithBTaskOpen()
    store.getState().selectProject('pB', { home: true })
    const s = store.getState()
    expect(s.selectedProjectId, `selectedProjectId=${s.selectedProjectId}`).toBe('pB')
    expect(s.activeTabIndex, `activeTabIndex=${s.activeTabIndex} (want 0/home)`).toBe(0)
    expect(s.tabs[s.activeTabIndex]?.type, 'active tab is home').toBe('home')
  })

  // Restore behavior (rail/folder/search) must be preserved: a plain switch
  // (no home intent) restores project B's last active task tab.
  test('plain switch restores last active task tab', () => {
    seedFocusedOnAWithBTaskOpen()
    store.getState().selectProject('pB')
    const s = store.getState()
    expect(s.selectedProjectId, `selectedProjectId=${s.selectedProjectId}`).toBe('pB')
    expect(s.activeTabIndex, `activeTabIndex=${s.activeTabIndex} (want 1/restored task)`).toBe(1)
  })

  // Already on the project: any selectProject lands on home.
  test('selecting the already-active project lands on home', () => {
    seedFocusedOnAWithBTaskOpen()
    store.setState({ selectedProjectId: 'pB' })
    store.getState().selectProject('pB')
    expect(store.getState().activeTabIndex, 'activeTabIndex 0').toBe(0)
  })

  // Switch to a project whose last tab was home → home (unaffected by fix).
  test('plain switch where last tab was home lands on home', () => {
    seedFocusedOnAWithBTaskOpen()
    store.setState({ projectLastActiveTab: { pB: 'home' } })
    store.getState().selectProject('pB')
    expect(store.getState().activeTabIndex, 'activeTabIndex 0').toBe(0)
  })
})

describe('useTabStore.reopenClosedTab', () => {
  const REGULAR: TaskLookupTask = { id: 'tReg', title: 'Regular', project_id: 'pA' }
  const TEMP: TaskLookupTask = {
    id: 'tTemp',
    title: 'Temporary 1',
    project_id: 'pA',
    is_temporary: true
  }

  /** Home + a regular tab + a temporary tab, the temporary one active. */
  function seedRegularAndTempOpen() {
    store.setState({
      tabs: [
        { type: 'home' },
        { type: 'task', taskId: 'tReg', title: 'Regular' },
        { type: 'task', taskId: 'tTemp', title: 'Temporary 1', isTemporary: true }
      ],
      activeTabIndex: 2,
      _taskLookup: { tasks: [REGULAR, TEMP], projects: [] }
    })
  }

  /** Closing a temporary tab deletes its task, so the board — and the lookup — drop it. */
  function closeTempDiscarding(hubId?: string) {
    const index = store.getState().tabs.findIndex((t) => t.type === 'task' && t.taskId === 'tTemp')
    store.getState().closeTab(index, { hubId })
    const lookup = store.getState()._taskLookup
    store.setState({
      _taskLookup: { ...lookup, tasks: lookup.tasks.filter((t) => t.id !== 'tTemp') }
    })
  }

  function activeTaskTab() {
    const s = store.getState()
    const tab = s.tabs[s.activeTabIndex]
    return tab?.type === 'task' ? tab : null
  }

  test('closing a temporary tab stacks it with the hub its delete went to', () => {
    seedRegularAndTempOpen()
    closeTempDiscarding('hub-remote')
    const top = store.getState().closedTabs.at(-1)
    expect(top?.taskId, `top=${top?.taskId}`).toBe('tTemp')
    expect(top?.discarded?.hubId, `discarded=${JSON.stringify(top?.discarded)}`).toBe('hub-remote')
  })

  test('reopen restores a discarded temporary task on its hub, then opens it as temporary', async () => {
    seedRegularAndTempOpen()
    closeTempDiscarding('hub-remote')
    const restored: ClosedTab[] = []
    await store.getState().reopenClosedTab(async (tab) => {
      restored.push(tab)
      return TEMP
    })
    expect(restored.length, `restore calls=${restored.length}`).toBe(1)
    expect(restored[0].discarded?.hubId, 'restored on the hub it was deleted on').toBe('hub-remote')
    const tab = activeTaskTab()
    expect(tab?.taskId, `active=${tab?.taskId}`).toBe('tTemp')
    expect(tab?.isTemporary, 'reopened as a temporary tab').toBe(true)
    expect(store.getState().closedTabs.length, 'popped off the stack').toBe(0)
  })

  test('a discarded task gone for good is skipped for the tab closed before it', async () => {
    seedRegularAndTempOpen()
    store.getState().closeTab(1) // regular first…
    closeTempDiscarding() // …then the temporary one (default hub)
    await store.getState().reopenClosedTab(async () => null)
    expect(activeTaskTab()?.taskId, `active=${activeTaskTab()?.taskId}`).toBe('tReg')
    expect(store.getState().closedTabs.length, 'both entries consumed').toBe(0)
  })

  test('a failed restore keeps the entry on the stack and rethrows', async () => {
    seedRegularAndTempOpen()
    closeTempDiscarding('hub-down')
    const tabsBefore = store.getState().tabs
    let threw = false
    try {
      await store.getState().reopenClosedTab(async () => {
        throw new Error('hub unreachable')
      })
    } catch {
      threw = true
    }
    expect(threw, 'rethrows').toBeTruthy()
    expect(store.getState().closedTabs.at(-1)?.taskId, 'entry still on top').toBe('tTemp')
    expect(store.getState().tabs, 'no tab opened').toBe(tabsBefore)
  })

  test('without a restorer a discarded entry is skipped like any gone task', async () => {
    seedRegularAndTempOpen()
    store.getState().closeTab(1)
    closeTempDiscarding()
    await store.getState().reopenClosedTab()
    expect(activeTaskTab()?.taskId, `active=${activeTaskTab()?.taskId}`).toBe('tReg')
  })

  test('a discarded entry whose task is back (e.g. undo) opens without restoring', async () => {
    seedRegularAndTempOpen()
    closeTempDiscarding()
    const lookup = store.getState()._taskLookup
    store.setState({ _taskLookup: { ...lookup, tasks: [...lookup.tasks, TEMP] } })
    let calls = 0
    await store.getState().reopenClosedTab(async () => {
      calls++
      return TEMP
    })
    expect(calls, `restore calls=${calls}`).toBe(0)
    expect(activeTaskTab()?.taskId, `active=${activeTaskTab()?.taskId}`).toBe('tTemp')
  })

  test('a temporary tab closed without discarding stays reopenable while its task lives', async () => {
    seedRegularAndTempOpen()
    store.getState().closeTab(2)
    const top = store.getState().closedTabs.at(-1)
    expect(top?.taskId, `top=${JSON.stringify(top)}`).toBe('tTemp')
    expect(top?.discarded, `top=${JSON.stringify(top)}`).toBeFalsy()
    await store.getState().reopenClosedTab()
    expect(activeTaskTab()?.taskId, `active=${activeTaskTab()?.taskId}`).toBe('tTemp')
  })

  test('persisted entries: discard info survives, malformed discard info is dropped', () => {
    const tab = { type: 'task', taskId: 't', title: 'T' }
    expect(
      parseClosedTab({ ...tab, discarded: { hubId: 'h' } })?.discarded?.hubId,
      'hub kept'
    ).toBe('h')
    expect(
      !parseClosedTab({ ...tab, discarded: {} })?.discarded,
      'default-hub discard kept'
    ).toBeFalsy()
    expect(
      parseClosedTab({ ...tab, discarded: { hubId: 5 } })?.discarded,
      'bad hub dropped'
    ).toBeFalsy()
    expect(parseClosedTab({ ...tab, discarded: true })?.discarded, 'non-object dropped').toBeFalsy()
    expect(parseClosedTab({ ...tab, discarded: true })?.taskId, 'tab itself kept').toBe('t')
    expect(parseClosedTab({ type: 'home' }), 'non-task rejected').toBe(null)
  })
})

describe('computeWarmTabCounts', () => {
  // A renderer reload restores its task tabs before the task lookup loads. Pushing
  // the all-zero counts of that moment made the hub kill every warm agent and boot
  // them all again ~0.6s later (diagnostics 2026-10-25 08:31:36).
  test('restored task tabs before the lookup loads: no snapshot, not an empty one', () => {
    const tabs = [{ type: 'home' as const }, { type: 'task' as const, taskId: 't1', title: 'T1' }]
    expect(computeWarmTabCounts(tabs, { tasks: [], projects: [] }), 'not ready → null').toBe(null)
  })

  test('no task tabs at all: an empty snapshot (pool tears down)', () => {
    const counts = computeWarmTabCounts([{ type: 'home' }], { tasks: [], projects: [] })
    expect(counts, 'empty map').not.toBe(null)
    expect(counts?.size, 'empty map').toBe(0)
  })

  test('loaded lookup: counts per project, grouped by owning hub', () => {
    const tabs = [
      { type: 'task' as const, taskId: 't1', title: '1' },
      { type: 'task' as const, taskId: 't2', title: '2' },
      { type: 'task' as const, taskId: 't3', title: '3' }
    ]
    const counts = computeWarmTabCounts(tabs, {
      tasks: [
        { id: 't1', project_id: 'pA' },
        { id: 't2', project_id: 'pA' },
        { id: 't3', project_id: 'pB' }
      ] as TaskLookupTask[],
      projects: [{ id: 'pB', hubId: 'h2' }] as never
    })
    expect(counts, 'ready').not.toBe(null)
    expect(JSON.stringify(counts!.get(undefined)), 'default hub').toBe(JSON.stringify({ pA: 2 }))
    expect(JSON.stringify(counts!.get('h2')), 'owning hub').toBe(JSON.stringify({ pB: 1 }))
  })

  // ── explode arrangement persistence ─────────────────────────────────────────
  // The arrangement rides the same `viewState` slice as the rest of the view
  // state, so a renderer reload keeps a layout the user deliberately built.

  test('setExplodeArrangement updates order and minimized independently', () => {
    store.setState({ explodeOrder: ['a', 'b'], explodeMinimized: ['b'] })
    // Partial write: a drag changes only the order and must not clear the tray.
    store.getState().setExplodeArrangement({ order: ['b', 'a'] })
    let s = store.getState()
    expect(JSON.stringify(s.explodeOrder), `order=${JSON.stringify(s.explodeOrder)}`).toBe(
      '["b","a"]'
    )
    expect(JSON.stringify(s.explodeMinimized), 'minimized untouched by an order write').toBe(
      '["b"]'
    )

    store.getState().setExplodeArrangement({ minimized: [] })
    s = store.getState()
    expect(JSON.stringify(s.explodeOrder), 'order untouched by a minimized write').toBe('["b","a"]')
    expect(s.explodeMinimized.length, 'minimized cleared').toBe(0)
  })

  test('_loadState restores a persisted arrangement', () => {
    store.getState()._loadState({
      tabs: [],
      activeTabIndex: 0,
      selectedProjectId: '',
      explodeOrder: ['x', 'y'],
      explodeMinimized: ['y']
    })
    const s = store.getState()
    expect(JSON.stringify(s.explodeOrder), `order=${JSON.stringify(s.explodeOrder)}`).toBe(
      '["x","y"]'
    )
    expect(JSON.stringify(s.explodeMinimized), 'minimized restored').toBe('["y"]')
  })

  test('_loadState rejects malformed arrangement entries', () => {
    // This JSON lives on disk, so a non-string entry would otherwise flow straight
    // into layout as an undefined task id.
    store.getState()._loadState({
      tabs: [],
      activeTabIndex: 0,
      selectedProjectId: '',
      explodeOrder: ['ok', 42, null, 'fine'] as unknown as string[],
      explodeMinimized: 'not-an-array' as unknown as string[]
    })
    const s = store.getState()
    expect(
      JSON.stringify(s.explodeOrder),
      `non-string entries dropped, got ${JSON.stringify(s.explodeOrder)}`
    ).toBe('["ok","fine"]')
    expect(s.explodeMinimized.length, 'non-array falls back to empty').toBe(0)
  })
})

describe('pushWarmTabCounts', () => {
  /** A hub client whose `hub.describe` reports `scopes`; records every warm push. */
  function fakeHub(scopes: string[] | null) {
    const pushed: Record<string, number>[] = []
    const client = {
      hub: { describe: { query: async () => ({ scopes }) } },
      pty: {
        warmSetProjectTabCounts: {
          mutate: async (input: { counts: Record<string, number> }) => {
            pushed.push(input.counts)
          }
        }
      }
    }
    return { client: client as never, pushed }
  }

  // #164: a web session (read+tasks+agent) cannot call this — the scope gate refused
  // every push and logged an `authz.denied` line for it. Skip a hub that would refuse.
  test('a hub whose credential may not drive the warm pool is not pushed to', async () => {
    const local = fakeHub(null)
    const web = fakeHub(['read', 'tasks', 'agent'])
    const counts = new Map<string | undefined, Record<string, number>>([
      [undefined, { pA: 1 }],
      ['h2', { pB: 1 }]
    ])
    await pushWarmTabCounts(counts, local.client, (id) => (id === 'h2' ? web.client : null))
    expect(JSON.stringify(local.pushed), 'default hub pushed').toBe(JSON.stringify([{ pA: 1 }]))
    expect(web.pushed.length, 'scoped hub skipped').toBe(0)
  })

  test('no open task tabs: the default hub is cleared unless it would refuse', async () => {
    const full = fakeHub(['full'])
    await pushWarmTabCounts(new Map(), full.client, () => null)
    expect(JSON.stringify(full.pushed), 'cleared').toBe(JSON.stringify([{}]))
    const web = fakeHub(['read', 'tasks', 'agent'])
    await pushWarmTabCounts(new Map(), web.client, () => null)
    expect(web.pushed.length, 'scoped default hub skipped').toBe(0)
  })
})

// A boot whose saved-tab read failed (hub still starting, socket dropped) used to
// mark the store loaded with an EMPTY tab list — so the next tab change saved that
// list over every saved tab. The saved tabs must survive and come back.
describe('loadTabStoreState when the saved tabs cannot be read yet', () => {
  test('never saves over them, and restores them once the read succeeds', async () => {
    vi.useFakeTimers()
    const g = globalThis as { window?: unknown }
    const hadWindow = 'window' in g
    if (!hadWindow) g.window = {}
    const saved = JSON.stringify({
      tabs: [{ type: 'home' }, { type: 'task', taskId: 'kept', title: 'kept' }],
      activeTabIndex: 0,
      selectedProjectId: ''
    })
    const get = vi
      .fn()
      .mockRejectedValueOnce(new Error('Connection closed'))
      .mockResolvedValue(saved)
    const writes: string[] = []
    _setTrpcClientSingleton({
      settings: {
        get: { query: get },
        set: {
          mutate: async (input: { key: string; value: string }) => {
            if (input.key === 'viewState') writes.push(input.value)
          }
        }
      },
      taskTerminals: { listAutoRestoreTasks: { query: async () => [] } }
    } as never)
    try {
      await loadTabStoreState()
      expect(store.getState().isLoaded).toBe(true)
      store.getState().openTaskInBackground('opened-meanwhile')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(writes, 'nothing written before the saved tabs were read').toEqual([])

      await vi.advanceTimersByTimeAsync(30_000)
      const open = store
        .getState()
        .tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : []))
        .sort()
      expect(open).toEqual(['kept', 'opened-meanwhile'])
      const last = JSON.parse(writes.at(-1) ?? '{}') as { tabs?: Array<{ taskId?: string }> }
      expect((last.tabs ?? []).flatMap((t) => (t.taskId ? [t.taskId] : [])).sort()).toEqual([
        'kept',
        'opened-meanwhile'
      ])
    } finally {
      if (!hadWindow) delete g.window
      vi.useRealTimers()
      _setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)
    }
  })
})

describe('resolveTaskTabHubs: the hub each task tab belongs to (for the shared open tabs)', () => {
  const lookup = {
    tasks: [
      { id: 't-local', project_id: 'p-local' },
      { id: 't-remote', project_id: 'p-remote' }
    ],
    projects: [{ id: 'p-local' }, { id: 'p-remote', hubId: 'remote' }]
  }
  test('recorded hub first, else its project’s hub, else the default hub; unknown task = unknown', () => {
    expect(
      resolveTaskTabHubs(
        [
          { type: 'home' },
          { type: 'task', taskId: 't-local', title: 'L' },
          { type: 'task', taskId: 't-remote', title: 'R' },
          { type: 'task', taskId: 't-recorded', title: 'X', hubId: 'other' },
          { type: 'task', taskId: 't-unseen', title: 'U' }
        ],
        lookup,
        'local'
      )
    ).toEqual([
      { taskId: 't-local', hubId: 'local' },
      { taskId: 't-remote', hubId: 'remote' },
      { taskId: 't-recorded', hubId: 'other' },
      { taskId: 't-unseen', hubId: undefined }
    ])
  })

  test('the task’s owner (hub ownership map) wins over a stale recorded hub: it moved', () => {
    const owner = (taskId: string) => (taskId === 't-moved' ? 'remote' : undefined)
    expect(
      resolveTaskTabHubs(
        [
          { type: 'task', taskId: 't-moved', title: 'M', hubId: 'local' },
          { type: 'task', taskId: 't-recorded', title: 'X', hubId: 'other' }
        ],
        lookup,
        'local',
        owner
      )
    ).toEqual([
      { taskId: 't-moved', hubId: 'remote' },
      { taskId: 't-recorded', hubId: 'other' }
    ])
  })
})

describe('tree sidebar state', () => {
  test('a view state without a sidebar view opens the tree', () => {
    store.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '' })
    expect(store.getState().sidebarView).toBe('tree')
  })

  test('setTreeProjectsOpen collapses or expands every listed project at once', () => {
    store.setState({ treeOpenProjects: { a: true, b: false, other: true } })
    store.getState().setTreeProjectsOpen(['a', 'b'], false)
    expect(JSON.stringify(store.getState().treeOpenProjects)).toBe(
      '{"a":false,"b":false,"other":true}'
    )
    store.getState().setTreeProjectsOpen(['a', 'b'], true)
    const open = store.getState().treeOpenProjects
    expect(open.a && open.b, 'both expanded').toBe(true)
  })

  test("an older release's show-all-projects carries into Today's Projects block only when true", () => {
    const projectsOf = () =>
      primaryProjectsBlock(store.getState().spaces.find((s) => s.id === 'today'))?.config.projects
    store.getState()._loadState({
      tabs: [],
      activeTabIndex: 0,
      selectedProjectId: '',
      treeShowAllProjects: true
    })
    expect(projectsOf()).toBe('all')
    store.getState()._loadState({
      tabs: [],
      activeTabIndex: 0,
      selectedProjectId: '',
      treeShowAllProjects: 'yes' as unknown as boolean
    })
    expect(projectsOf()).toBe('active')
  })
})

describe('taskHeaderShowPrChip: the PR chip in the task title row', () => {
  const base = { tabs: [], activeTabIndex: 0, selectedProjectId: '' }

  test('defaults to on', () => {
    expect(store.getState().taskHeaderShowPrChip).toBe(true)
  })

  test('_loadState restores off; anything else (absent, junk) is on', () => {
    store.getState()._loadState({ ...base, taskHeaderShowPrChip: false })
    expect(store.getState().taskHeaderShowPrChip).toBe(false)
    store.getState()._loadState(base)
    expect(store.getState().taskHeaderShowPrChip).toBe(true)
    store.getState()._loadState({ ...base, taskHeaderShowPrChip: 'no' as never })
    expect(store.getState().taskHeaderShowPrChip).toBe(true)
  })

  test('is part of the persisted view state', async () => {
    const { persistedViewState } = await import('./useTabStore.js')
    store.getState().setTaskHeaderShowPrChip(false)
    expect(persistedViewState(store.getState()).taskHeaderShowPrChip).toBe(false)
    store.getState().setTaskHeaderShowPrChip(true)
  })
})

describe('markReadMode: how an unread task becomes read', () => {
  const base = { tabs: [], activeTabIndex: 0, selectedProjectId: '' }

  test('defaults to manual (the header Mark read button)', () => {
    expect(store.getState().markReadMode).toBe('manual')
  })

  test('_loadState restores auto, and anything else (absent, unknown) is manual', () => {
    store.getState()._loadState({ ...base, markReadMode: 'auto' })
    expect(store.getState().markReadMode).toBe('auto')
    store.getState()._loadState(base)
    expect(store.getState().markReadMode).toBe('manual')
    store.getState()._loadState({ ...base, markReadMode: 'bogus' as never })
    expect(store.getState().markReadMode).toBe('manual')
  })

  test('is part of the persisted view state', async () => {
    const { persistedViewState } = await import('./useTabStore.js')
    store.getState().setMarkReadMode('auto')
    expect(persistedViewState(store.getState()).markReadMode).toBe('auto')
  })
})

describe('agent header pins', () => {
  const load = (extra: Record<string, unknown> = {}) =>
    store.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '', ...extra })

  test('a view state without them pins the defaults: the header buttons of before', () => {
    load()
    expect(store.getState().agentHeaderPins).toEqual(DEFAULT_AGENT_HEADER_PINS)
    expect(DEFAULT_AGENT_HEADER_PINS).toEqual([
      'font-size',
      'sessions',
      'messages',
      'loop',
      'pause',
      'power'
    ])
  })

  test('saved pins load in their order; junk and duplicates are dropped', () => {
    load({ agentHeaderPins: ['power', 'doctor', 3, 'power'] })
    expect(store.getState().agentHeaderPins).toEqual(['power', 'doctor'])
  })

  test('toggle pins at the end and unpins; move reorders', () => {
    store.setState({ agentHeaderPins: ['pause', 'power'] })
    store.getState().toggleAgentHeaderPin('doctor')
    expect(store.getState().agentHeaderPins).toEqual(['pause', 'power', 'doctor'])
    store.getState().moveAgentHeaderPin('doctor', 'pause')
    expect(store.getState().agentHeaderPins).toEqual(['doctor', 'pause', 'power'])
    store.getState().toggleAgentHeaderPin('pause')
    expect(store.getState().agentHeaderPins).toEqual(['doctor', 'power'])
  })

  test('they are part of the persisted view state', () => {
    store.setState({ agentHeaderPins: ['power'] })
    expect(persistedViewState(store.getState()).agentHeaderPins).toEqual(['power'])
  })
})

describe('browser toolbar pins', () => {
  const load = (extra: Record<string, unknown> = {}) =>
    store.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '', ...extra })

  test('a view state without them pins the defaults, the address bar among them', () => {
    load()
    expect(store.getState().browserToolbarPins).toEqual(DEFAULT_BROWSER_TOOLBAR_PINS)
    expect(DEFAULT_BROWSER_TOOLBAR_PINS).toContain('url')
  })

  test('saved pins load in their order; junk and duplicates are dropped', () => {
    load({ browserToolbarPins: ['url', 'zoom', 7, 'zoom', 'back'] })
    expect(store.getState().browserToolbarPins).toEqual(['url', 'zoom', 'back'])
  })

  test('toggle pins at the end and unpins; move reorders', () => {
    store.setState({ browserToolbarPins: ['back', 'url'] })
    store.getState().toggleBrowserToolbarPin('zoom')
    expect(store.getState().browserToolbarPins).toEqual(['back', 'url', 'zoom'])
    store.getState().moveBrowserToolbarPin('zoom', 'back')
    expect(store.getState().browserToolbarPins).toEqual(['zoom', 'back', 'url'])
    store.getState().toggleBrowserToolbarPin('back')
    expect(store.getState().browserToolbarPins).toEqual(['zoom', 'url'])
  })

  test('they are part of the persisted view state', () => {
    store.setState({ browserToolbarPins: ['url'] })
    expect(persistedViewState(store.getState()).browserToolbarPins).toEqual(['url'])
  })
})

describe('launch restores where the user left off', () => {
  test('a fresh launch reopens the last active tab and overlay', () => {
    store.getState()._loadState({
      tabs: [{ type: 'home' }, { type: 'task', taskId: 't1', title: 'One' }],
      activeTabIndex: 1,
      activeView: 'context',
      selectedProjectId: ''
    })
    const s = store.getState()
    expect(s.activeTabIndex, 'last tab restored').toBe(1)
    expect(s.activeView, 'last overlay restored').toBe('context')
  })

  test('a launch reopens SuperSlay when it was open, and saves whether it is', () => {
    store.getState()._loadState({
      tabs: [{ type: 'home' }],
      activeTabIndex: 0,
      superSlayOpen: true,
      selectedProjectId: ''
    })
    expect(store.getState().superSlayOpen, 'SuperSlay restored').toBe(true)
    store.getState().setSuperSlayOpen(false)
    expect(persistedViewState(store.getState()).superSlayOpen).toBe(false)
    store.getState()._loadState({
      tabs: [{ type: 'home' }],
      activeTabIndex: 0,
      superSlayOpen: 'yes' as never,
      selectedProjectId: ''
    })
    expect(store.getState().superSlayOpen, 'anything but true: closed').toBe(false)
  })

  test('an out-of-range or unknown saved position falls back safely', () => {
    store.getState()._loadState({
      tabs: [{ type: 'home' }],
      activeTabIndex: 7,
      activeView: 'gone' as never,
      selectedProjectId: ''
    })
    const s = store.getState()
    expect(s.activeTabIndex).toBe(0)
    expect(s.activeView).toBe('tabs')
  })
})
