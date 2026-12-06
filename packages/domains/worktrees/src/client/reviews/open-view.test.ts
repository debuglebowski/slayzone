/**
 * Opening the Pull requests view (`openReviewsView`): the first view holding a `prs`
 * panel, the PR picked; none → a toast, nothing opens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabStore, type ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'

const toast = vi.fn()
vi.mock('@slayzone/ui', () => ({ toast: (m: string) => toast(m) }))

import { findReviewsViewId, openReviewsView } from './open-view'
import { getReviewSelection, selectReviewPr } from './selection'

/** A view whose saved layout holds one panel of `kind`. */
function viewWith(id: string, kind: string): ViewDef {
  const layout = viewPresetLayout('inbox')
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
})
afterEach(() => selectReviewPr(null))

describe('openReviewsView', () => {
  it('finds the first view with a prs panel', () => {
    const views = [viewWith('a', 'inbox'), viewWith('b', 'prs'), viewWith('c', 'prs')]
    expect(findReviewsViewId(views)).toBe('b')
    expect(findReviewsViewId(views.slice(0, 1))).toBeNull()
  })

  it('opens it, the PR picked', () => {
    useTabStore.setState({
      viewsEnabled: true,
      views: [viewWith('a', 'inbox'), viewWith('b', 'prs')]
    })
    expect(openReviewsView('https://github.com/acme/web/pull/1')).toBe(true)
    expect(useTabStore.getState().activeViewId).toBe('b')
    expect(getReviewSelection()).toBe('https://github.com/acme/web/pull/1')
    expect(toast).not.toHaveBeenCalled()
  })

  it('no such view, or views off: a toast, nothing opens or is picked', () => {
    useTabStore.setState({ viewsEnabled: true, views: [viewWith('a', 'inbox')] })
    expect(openReviewsView('u')).toBe(false)
    expect(toast).toHaveBeenCalledTimes(1)
    useTabStore.setState({ viewsEnabled: false, views: [viewWith('b', 'prs')] })
    expect(openReviewsView('u')).toBe(false)
    expect(toast).toHaveBeenCalledTimes(2)
    expect(useTabStore.getState().activeViewId).not.toBe('b')
    expect(getReviewSelection()).toBeNull()
  })
})
