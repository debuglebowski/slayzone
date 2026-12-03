import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { _setTrpcClientSingleton } from '@slayzone/transport/client'
import { useTabStore, type TaskLookupTask } from './useTabStore.js'
import {
  NAV_HISTORY_LIMIT,
  lastSwitchDirection,
  navigateBack,
  navigateForward,
  startNavHistory,
  useNavHistory
} from './nav-history.js'

// Same stub as useTabStore.test.ts: a loaded store persists its view state.
_setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)

const store = useTabStore
const task = (id: string): TaskLookupTask & Record<string, unknown> => ({ id, title: id })

function seed(taskIds: string[]): void {
  store.setState(store.getInitialState())
  store.setState({
    isLoaded: true,
    viewsEnabled: true,
    _taskLookup: { tasks: taskIds.map(task) as never, projects: [] }
  })
}

function where(): string {
  const s = store.getState()
  if (s.activeView !== 'tabs') return s.activeView
  const tab = s.tabs[s.activeTabIndex]
  return tab?.type === 'task' ? tab.taskId : `home:${s.activeViewId ?? 'board'}`
}

let stop: () => void
beforeEach(() => {
  seed(['a', 'b', 'c'])
  stop = startNavHistory()
})
afterEach(() => stop())

describe('nav history', () => {
  test('starts empty', () => {
    expect(useNavHistory.getState()).toMatchObject({ canGoBack: false, canGoForward: false })
  })

  test('back and forward walk the tabs the user went to', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    store.getState().openTask('c')
    navigateBack()
    expect(where()).toBe('b')
    navigateBack()
    expect(where()).toBe('a')
    navigateBack()
    expect(where()).toBe('home:board')
    expect(useNavHistory.getState().canGoBack).toBe(false)
    navigateForward()
    navigateForward()
    expect(where()).toBe('b')
    expect(useNavHistory.getState()).toMatchObject({ canGoBack: true, canGoForward: true })
  })

  test('a new step after going back drops the forward entries', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    navigateBack()
    store.getState().openTask('c')
    expect(useNavHistory.getState().canGoForward).toBe(false)
    navigateBack()
    expect(where()).toBe('a')
  })

  test('back reopens a closed task', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    store.getState().closeTabByTaskId('a')
    navigateBack()
    expect(where()).toBe('a')
    expect(store.getState().tabs.some((t) => t.type === 'task' && t.taskId === 'a')).toBe(true)
  })

  test('back skips a task that no longer exists', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    store.getState().openTask('c')
    store.getState().closeTabByTaskId('b')
    store.setState({ _taskLookup: { tasks: [task('a'), task('c')] as never, projects: [] } })
    navigateBack()
    expect(where()).toBe('a')
  })

  test('closing the active tab is a step back can undo', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    store.getState().closeTabByTaskId('b')
    expect(where()).toBe('a')
    navigateBack()
    expect(where()).toBe('b')
  })

  test('reordering tabs records nothing', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    store.getState().reorderTabs(1, 2)
    navigateBack()
    expect(where()).toBe('a')
  })

  test('home views and full-page views are steps', () => {
    const viewId = store.getState().createView('Mine')
    store.getState().openTask('a')
    store.getState().setActiveView('leaderboard')
    navigateBack()
    expect(where()).toBe('a')
    navigateBack()
    expect(where()).toBe(`home:${viewId}`)
    navigateBack()
    expect(where()).toBe('home:board')
  })

  test('a deleted view is skipped', () => {
    const viewId = store.getState().createView('Mine')
    store.getState().openTask('a')
    store.getState().deleteView(viewId)
    navigateBack()
    expect(where()).toBe('home:board')
  })

  test('back/forward set the switch direction', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    navigateBack()
    expect(lastSwitchDirection()).toBe('back')
    navigateForward()
    expect(lastSwitchDirection()).toBe('forward')
  })

  test('any other switch takes its direction from the tab order', () => {
    store.getState().openTask('a')
    store.getState().openTask('b')
    // A new tab opens on the right.
    expect(lastSwitchDirection()).toBe('forward')
    store.getState().openTask('a')
    expect(lastSwitchDirection()).toBe('back')
    store.getState().setActiveTabIndex(2)
    expect(lastSwitchDirection()).toBe('forward')
    // Closing the tab you were on: nothing to compare with.
    store.getState().closeTab(2)
    expect(lastSwitchDirection()).toBe(null)
    // A full-page view has no place in the tab order.
    store.getState().setActiveView('leaderboard')
    expect(lastSwitchDirection()).toBe(null)
  })

  test('restoring saved tabs is not a step', () => {
    stop()
    store.setState(store.getInitialState())
    stop = startNavHistory()
    // The load lands the saved tabs and `isLoaded` in one write (a reload restores the
    // last active tab).
    store.setState({
      isLoaded: true,
      tabs: [{ type: 'home' }, { type: 'task', taskId: 'a', title: 'a' }],
      activeTabIndex: 1
    })
    expect(where()).toBe('a')
    expect(useNavHistory.getState().canGoBack).toBe(false)
  })

  test(`keeps the last ${NAV_HISTORY_LIMIT} steps`, () => {
    const ids = Array.from({ length: NAV_HISTORY_LIMIT + 10 }, (_, i) => `t${i}`)
    seed(ids)
    for (const id of ids) store.getState().openTask(id)
    let steps = 0
    while (useNavHistory.getState().canGoBack) {
      navigateBack()
      steps++
    }
    expect(steps).toBe(NAV_HISTORY_LIMIT)
  })
})
