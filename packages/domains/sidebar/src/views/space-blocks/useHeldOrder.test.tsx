// @vitest-environment jsdom
/**
 * The Needs-you list holds still while the user is in it (pointer over it, or a row
 * with keyboard focus) and takes its own order once they leave.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import type { TaskSection } from '@slayzone/tabs-state'
import { useHeldOrder } from './useHeldOrder'

afterEach(cleanup)

const section = (...ids: string[]): TaskSection[] => [
  { key: 'all', kind: 'all', label: null, tasks: ids.map((id) => ({ id }) as Task) }
]

function List({ ids, enabled = true }: { ids: string[]; enabled?: boolean }) {
  const { sections, handlers } = useHeldOrder(section(...ids), enabled)
  return (
    <div data-testid="list" {...handlers}>
      {sections[0]?.tasks.map((t) => (
        <button key={t.id} type="button" data-testid={`row-${t.id}`}>
          {t.id}
        </button>
      ))}
    </div>
  )
}

const order = () => screen.getAllByRole('button').map((b) => b.textContent)

describe('useHeldOrder', () => {
  it('pointer over the list: new order waits until the pointer leaves', () => {
    const { rerender } = render(<List ids={['a', 'b']} />)
    fireEvent.pointerEnter(screen.getByTestId('list'))
    rerender(<List ids={['c', 'b', 'a']} />)
    expect(order()).toEqual(['a', 'b', 'c'])
    fireEvent.pointerLeave(screen.getByTestId('list'))
    expect(order()).toEqual(['c', 'b', 'a'])
  })

  it('keyboard focus on a row holds it; focus leaving the list releases it', () => {
    const { rerender } = render(
      <>
        <List ids={['a', 'b']} />
        <button type="button">outside</button>
      </>
    )
    act(() => screen.getByTestId('row-a').focus())
    act(() => screen.getByTestId('row-b').focus())
    rerender(
      <>
        <List ids={['b', 'a']} />
        <button type="button">outside</button>
      </>
    )
    expect(order().slice(0, 2)).toEqual(['a', 'b'])
    act(() => screen.getByText('outside').focus())
    expect(order().slice(0, 2)).toEqual(['b', 'a'])
  })

  it('focus stays held while the pointer leaves', () => {
    const { rerender } = render(<List ids={['a', 'b']} />)
    fireEvent.pointerEnter(screen.getByTestId('list'))
    act(() => screen.getByTestId('row-a').focus())
    fireEvent.pointerLeave(screen.getByTestId('list'))
    rerender(<List ids={['b', 'a']} />)
    expect(order()).toEqual(['a', 'b'])
  })

  it('disabled: never holds', () => {
    const { rerender } = render(<List ids={['a', 'b']} enabled={false} />)
    fireEvent.pointerEnter(screen.getByTestId('list'))
    rerender(<List ids={['b', 'a']} enabled={false} />)
    expect(order()).toEqual(['b', 'a'])
  })
})
