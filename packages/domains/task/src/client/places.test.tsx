// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { createPlaceStore, TASK_TAB_PLACE, usePlace, type Place, type PlaceStore } from './places'

afterEach(cleanup)

const PORTAL: Place = { id: 'portal:v1:p1', label: 'the Portal panel' }

describe('place store: requests', () => {
  it('a request for a mounted place takes it at once', () => {
    const s = createPlaceStore()
    s.register('t1', TASK_TAB_PLACE)
    s.register('t1', PORTAL)
    expect(s.holderOf('t1')?.id).toBe('tab')
    s.request('t1', PORTAL.id)
    expect(s.holderOf('t1')?.id).toBe(PORTAL.id)
  })

  it('a request for a place not mounted yet takes it as it registers', () => {
    const s = createPlaceStore()
    s.register('t1', TASK_TAB_PLACE)
    s.request('t1', PORTAL.id)
    expect(s.holderOf('t1')?.id).toBe('tab')
    s.register('t1', PORTAL)
    expect(s.holderOf('t1')?.id).toBe(PORTAL.id)
    // Used up: the next registration of it waits below again.
    s.unregister('t1', PORTAL.id)
    s.register('t1', PORTAL)
    expect(s.holderOf('t1')?.id).toBe('tab')
  })

  it('the newest request wins; a claim drops a waiting one', () => {
    const s = createPlaceStore()
    s.register('t1', PORTAL)
    s.request('t1', 'tab')
    s.request('t1', 'other')
    s.register('t1', TASK_TAB_PLACE)
    expect(s.holderOf('t1')?.id).toBe(PORTAL.id)

    s.request('t1', 'later')
    s.claim('t1', 'tab')
    s.register('t1', { id: 'later', label: 'later' })
    expect(s.holderOf('t1')?.id).toBe('tab')
  })

  it('a relabel keeps the place where it is', () => {
    const s = createPlaceStore()
    s.register('t1', TASK_TAB_PLACE)
    s.register('t1', PORTAL)
    s.claim('t1', PORTAL.id)
    s.relabel('t1', { id: PORTAL.id, label: 'the Portal panel in Ops' })
    expect(s.holderOf('t1')).toEqual({ id: PORTAL.id, label: 'the Portal panel in Ops' })
  })
})

function Show({
  store,
  taskId,
  place,
  onScreen = false
}: {
  store: PlaceStore
  taskId: string
  place: Place
  onScreen?: boolean
}) {
  const { holds, elsewhere, take } = usePlace(store, taskId, place, onScreen)
  return (
    <button type="button" data-testid={place.id} onClick={take}>
      {holds ? 'here' : elsewhere ? `in ${elsewhere.label}` : 'pending'}
    </button>
  )
}

describe('usePlace', () => {
  it('without claimOnScreen a place waits for "Show here"', () => {
    const s = createPlaceStore()
    const { getByTestId } = render(
      <>
        <Show store={s} taskId="h1" place={TASK_TAB_PLACE} />
        <Show store={s} taskId="h1" place={PORTAL} onScreen={false} />
      </>
    )
    expect(getByTestId('tab').textContent).toBe('here')
    expect(getByTestId(PORTAL.id).textContent).toBe('in its task tab')
    act(() => getByTestId(PORTAL.id).click())
    expect(getByTestId(PORTAL.id).textContent).toBe('here')
    expect(getByTestId('tab').textContent).toBe('in the Portal panel')
  })

  it('a new label is shown without losing the hold', () => {
    const s = createPlaceStore()
    const tree = (label: string) => (
      <>
        <Show store={s} taskId="h2" place={TASK_TAB_PLACE} />
        <Show store={s} taskId="h2" place={{ id: PORTAL.id, label }} />
      </>
    )
    const { getByTestId, rerender } = render(tree('the Portal panel'))
    act(() => getByTestId(PORTAL.id).click())
    rerender(tree('the Portal panel in Ops'))
    expect(getByTestId(PORTAL.id).textContent).toBe('here')
    expect(getByTestId('tab').textContent).toBe('in the Portal panel in Ops')
  })
})
