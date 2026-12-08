// @vitest-environment jsdom
/**
 * A Tasks block tracks which tasks arrive in its sections: it remembers them per block
 * (so a reload keeps them where they were), places them as the block's `arrivals`
 * setting says, and makes an arriving row glow.
 */
import { useRef } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import type { TaskSection } from '../taskLists'

const flashed: string[] = []
vi.mock('@slayzone/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@slayzone/ui')>()
  return {
    ...actual,
    flashElement: (el: HTMLElement) => flashed.push(el.dataset.flashId ?? '?')
  }
})

import { useSectionArrivals } from './useSectionArrivals'

const store = useTabStore
beforeEach(() => {
  store.setState(store.getInitialState())
  flashed.length = 0
})
afterEach(cleanup)

const sections = (...groups: Array<[string, string[]]>): TaskSection[] =>
  groups.map(([key, ids]) => ({
    key,
    kind: 'agent',
    label: key,
    tasks: ids.map((id) => ({ id }) as Task)
  }))

function List({
  groups,
  place = true,
  track = true
}: {
  groups: Array<[string, string[]]>
  place?: boolean
  track?: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const shown = useSectionArrivals('blk', sections(...groups), { place, track, mode: 'top' }, root)
  return (
    <div ref={root}>
      {shown.map((s) => (
        <section key={s.key} data-group-key={s.key}>
          {s.tasks.map((t) => (
            <button key={t.id} type="button" data-task-id={t.id}>
              <span data-task-row-surface data-flash-id={t.id}>
                {t.id}
              </span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}

const order = () => screen.getAllByRole('button').map((b) => b.textContent)

describe('useSectionArrivals', () => {
  it('first render: tracks what is there, moves and flashes nothing', () => {
    render(<List groups={[['running', ['a', 'b']]]} />)
    expect(order()).toEqual(['a', 'b'])
    expect(flashed).toEqual([])
    expect(store.getState().taskSectionArrivals.blk).toEqual({ running: { a: 0, b: 0 } })
  })

  it('an arrival goes on top, glows once, and stays put after a reload', () => {
    const { rerender, unmount } = render(<List groups={[['running', ['a', 'b']]]} />)
    rerender(<List groups={[['running', ['a', 'b', 'c']]]} />)
    expect(order()).toEqual(['c', 'a', 'b'])
    expect(flashed).toEqual(['c'])
    rerender(<List groups={[['running', ['a', 'b', 'c']]]} />)
    expect(flashed).toEqual(['c'])
    unmount()
    render(<List groups={[['running', ['a', 'b', 'c']]]} />)
    expect(order()).toEqual(['c', 'a', 'b'])
    expect(flashed).toEqual(['c'])
  })

  it('moving to another section is an arrival there', () => {
    const { rerender } = render(
      <List
        groups={[
          ['running', ['a']],
          ['idle', ['b']]
        ]}
      />
    )
    rerender(<List groups={[['idle', ['b', 'a']]]} />)
    expect(flashed).toEqual(['a'])
    expect(store.getState().taskSectionArrivals.blk?.idle?.a).toBeGreaterThan(0)
  })

  it('not placing (another order): arrivals stay in place but still glow', () => {
    const { rerender } = render(<List place={false} groups={[['running', ['a', 'b']]]} />)
    rerender(<List place={false} groups={[['running', ['a', 'b', 'c']]]} />)
    expect(order()).toEqual(['a', 'b', 'c'])
    expect(flashed).toEqual(['c'])
  })

  it('not tracking (the builder preview): nothing saved, nothing glows', () => {
    const { rerender } = render(<List track={false} groups={[['running', ['a']]]} />)
    rerender(<List track={false} groups={[['running', ['a', 'b']]]} />)
    expect(flashed).toEqual([])
    expect(store.getState().taskSectionArrivals.blk).toBeUndefined()
  })
})
