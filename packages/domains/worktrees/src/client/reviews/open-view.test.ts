// @vitest-environment jsdom
/**
 * Opening the Pull requests view (`openReviewsView`): the first view holding a `prs`
 * panel, the PR picked and requested; none → one made from the Reviews template; views
 * off → a toast whose action turns them on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabStore, type ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'

type ToastOpts = { action: { label: string; onClick: () => void } }
const toast = vi.fn<(m: string, o?: ToastOpts) => void>()
vi.mock('@slayzone/ui', () => ({ toast: (m: string, o?: ToastOpts) => toast(m, o) }))

import { findReviewsViewId, openReviewsView } from './open-view'
import {
  clearReviewRequest,
  getReviewSelection,
  requestReviewPr,
  selectReviewPr,
  useReviewRequest
} from './selection'
import { renderHook, act } from '@testing-library/react'

/** A view whose saved layout holds one panel of `kind`. */
function viewWith(id: string, kind: string): ViewDef {
  const layout = viewPresetLayout('tasks')
  const [instanceId] = Object.keys(layout.instances)
  const instances = { [instanceId]: { ...layout.instances[instanceId], kind } }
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
    layout: { ...layout, instances } as ViewDef['layout']
  }
}

beforeEach(() => {
  useTabStore.setState(useTabStore.getInitialState())
  toast.mockReset()
  selectReviewPr(null)
  clearReviewRequest()
})
afterEach(() => {
  selectReviewPr(null)
  clearReviewRequest()
})

describe('openReviewsView', () => {
  it('finds the first view with a prs panel', () => {
    const views = [viewWith('a', 'tasks'), viewWith('b', 'prs'), viewWith('c', 'prs')]
    expect(findReviewsViewId(views)).toBe('b')
    expect(findReviewsViewId(views.slice(0, 1))).toBeNull()
  })

  it('opens it, the PR picked and requested', () => {
    useTabStore.setState({
      viewsEnabled: true,
      views: [viewWith('a', 'tasks'), viewWith('b', 'prs')]
    })
    const request = renderHook(() => useReviewRequest())
    act(() => {
      expect(openReviewsView('https://github.com/acme/web/pull/1')).toBe(true)
    })
    expect(useTabStore.getState().activeViewId).toBe('b')
    expect(getReviewSelection()).toBe('https://github.com/acme/web/pull/1')
    expect(request.result.current).toBe('https://github.com/acme/web/pull/1')
    expect(toast).not.toHaveBeenCalled()
    // The panel answers it: the request goes, the selection stays.
    act(() => clearReviewRequest())
    expect(request.result.current).toBeNull()
    expect(getReviewSelection()).toBe('https://github.com/acme/web/pull/1')
  })

  it('no such view: one made from the Reviews template, opened', () => {
    useTabStore.setState({ viewsEnabled: true, views: [viewWith('a', 'tasks')] })
    expect(openReviewsView('u')).toBe(true)
    const { views, activeViewId } = useTabStore.getState()
    expect(views).toHaveLength(2)
    const made = views[1]
    expect(made).toMatchObject({ name: 'Reviews', preset: 'reviews', badge: 'prs', icon: 'pr' })
    expect(activeViewId).toBe(made.id)
    expect(findReviewsViewId(views)).toBe(made.id)
    expect(getReviewSelection()).toBe('u')
    // Again: the same view, no second one.
    expect(openReviewsView()).toBe(true)
    expect(useTabStore.getState().views).toHaveLength(2)
    expect(toast).not.toHaveBeenCalled()
  })

  it('views off: a toast, nothing opens or is picked; its action turns views on and opens', () => {
    useTabStore.setState({ viewsEnabled: false, views: [viewWith('b', 'prs')] })
    expect(openReviewsView('u')).toBe(false)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(useTabStore.getState().activeViewId).not.toBe('b')
    expect(getReviewSelection()).toBeNull()
    const action = toast.mock.calls[0][1]?.action
    expect(action?.label).toBe('Turn on views')
    action?.onClick()
    expect(useTabStore.getState().viewsEnabled).toBe(true)
    expect(useTabStore.getState().activeViewId).toBe('b')
    expect(getReviewSelection()).toBe('u')
  })
})

describe('the review selection store', () => {
  it('a request picks; a pick alone is no request', () => {
    const request = renderHook(() => useReviewRequest())
    act(() => selectReviewPr('a'))
    expect(request.result.current).toBeNull()
    act(() => requestReviewPr('b'))
    expect(getReviewSelection()).toBe('b')
    expect(request.result.current).toBe('b')
  })
})
