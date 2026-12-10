// @vitest-environment jsdom
/**
 * The Triage view's client model: which view is "the Triage view" (`openTriageView`),
 * and which tasks newly in triage notify (`triageNoticeStep`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabStore, type ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'

type ToastOpts = { action: { label: string; onClick: () => void } }
const toast = vi.fn<(m: string, o?: ToastOpts) => void>()
vi.mock('@slayzone/ui', () => ({ toast: (m: string, o?: ToastOpts) => toast(m, o) }))

import { findTriageViewId, openTriageView } from './open-view'
import { getTriageSelection, selectTriageTask } from './selection'
import { triageNoticeStep, triageNoticeViews } from './triage-notices'

function view(id: string, over: Partial<ViewDef> = {}): ViewDef {
  return {
    id,
    name: id,
    icon: 'list',
    projectIds: [],
    taskFilters: [],
    badge: 'off',
    notify: 'off',
    phone: false,
    preset: 'blank',
    layout: null,
    ...over
  }
}

beforeEach(() => {
  useTabStore.setState(useTabStore.getInitialState())
  toast.mockReset()
  selectTriageTask(null)
})

describe('openTriageView', () => {
  it('finds the first view holding a triage panel', () => {
    const views = [view('a', { preset: 'tasks' }), view('b', { preset: 'triage' })]
    expect(findTriageViewId(views)).toBe('b')
    expect(findTriageViewId(views.slice(0, 1))).toBeNull()
    // A saved layout counts as it is, not its preset.
    expect(
      findTriageViewId([view('c', { preset: 'triage', layout: viewPresetLayout('tasks') })])
    ).toBeNull()
  })

  it('opens it at a task', () => {
    useTabStore.setState({ viewsEnabled: true, views: [view('t', { preset: 'triage' })] })
    expect(openTriageView('task-1')).toBe(true)
    expect(useTabStore.getState().activeViewId).toBe('t')
    expect(getTriageSelection()).toBe('task-1')
  })

  it('makes one from the template when there is none', () => {
    useTabStore.setState({ viewsEnabled: true, views: [] })
    expect(openTriageView()).toBe(true)
    const made = useTabStore.getState().views.find((v) => v.preset === 'triage')
    expect(made).toMatchObject({ name: 'Triage', badge: 'triage', notify: 'triage' })
    expect(useTabStore.getState().activeViewId).toBe(made?.id)
  })

  it('views off: a toast offers to turn them on', () => {
    useTabStore.setState({ viewsEnabled: false, views: [] })
    expect(openTriageView()).toBe(false)
    expect(toast).toHaveBeenCalledTimes(1)
    toast.mock.calls[0][1]?.action.onClick()
    expect(useTabStore.getState().viewsEnabled).toBe(true)
  })
})

describe('triage notices', () => {
  const notifying = view('t', { preset: 'triage', notify: 'triage' })
  const scoped = view('s', { preset: 'triage', notify: 'triage', projectIds: ['p2'] })
  const task = (id: string, project_id = 'p1') => ({ id, project_id, title: id })

  it('only views notifying of triage', () => {
    expect(triageNoticeViews([view('a'), notifying]).map((v) => v.id)).toEqual(['t'])
  })

  it('the first look is history: nothing notifies', () => {
    const { fresh, next } = triageNoticeStep(null, [task('a')], [notifying])
    expect(fresh).toEqual([])
    expect([...next]).toEqual(['a'])
  })

  it('a task new in triage notifies once, through the first view taking its project', () => {
    const first = triageNoticeStep(null, [task('a')], [scoped, notifying])
    const second = triageNoticeStep(
      first.next,
      [task('a'), task('b'), task('c', 'p2')],
      [scoped, notifying]
    )
    expect(second.fresh.map((f) => [f.task.id, f.view.id])).toEqual([
      ['b', 't'],
      ['c', 's']
    ])
    const third = triageNoticeStep(
      second.next,
      [task('a'), task('b'), task('c', 'p2')],
      [notifying]
    )
    expect(third.fresh).toEqual([])
  })

  it('a task that leaves triage and comes back notifies again', () => {
    const a = triageNoticeStep(null, [task('a')], [notifying])
    const b = triageNoticeStep(a.next, [], [notifying])
    expect(triageNoticeStep(b.next, [task('a')], [notifying]).fresh.map((f) => f.task.id)).toEqual([
      'a'
    ])
  })
})
