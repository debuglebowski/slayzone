// @vitest-environment jsdom
/**
 * Sort rules, edited: a rank rule's checkbox list, a direction flip, a rule added and
 * removed. Changes are made from the newest rules, so quick clicks all land even when
 * the owner re-renders late (SuperSlay's settings re-render after the query cache).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Box, Type } from 'lucide-react'
import { AddSort, SortRules, type SortFields, type SortRule, type SortsEdit } from './SortRules'

type F = 'status' | 'title'
const FIELDS: SortFields<F> = {
  fields: {
    status: { label: 'Status', icon: Box, kind: 'rank' },
    title: { label: 'Title', icon: Type, kind: 'value', dirs: ['A → Z', 'Z → A'] }
  },
  order: ['status', 'title'],
  options: (f) =>
    f === 'status' ? ['todo', 'doing', 'review', 'done'].map((v) => ({ value: v, label: v })) : [],
  newRule: (f) => ({
    field: f,
    dir: 'asc',
    order: f === 'status' ? ['todo', 'doing', 'review', 'done'] : []
  })
}

beforeAll(() => {
  // cmdk measures and scrolls its list.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

/** An owner that applies changes the way SuperSlay's settings do: to its newest value, re-rendering later. */
function Owner({
  initial,
  onRules
}: {
  initial: SortRule<F>[]
  onRules: (r: SortRule<F>[]) => void
}) {
  const [rules, setRules] = useState(initial)
  // The newest value, as a query cache holds it ahead of the render.
  const latest = useRef(initial)
  const change = (edit: SortsEdit<F>): void => {
    latest.current = edit(latest.current)
    const next = latest.current
    onRules(next)
    // Re-render on a later tick: the props the editor holds go stale in between.
    setTimeout(() => setRules(next), 0)
  }
  return (
    <>
      <AddSort value={rules} onChange={change} fields={FIELDS} />
      <SortRules value={rules} onChange={change} fields={FIELDS} />
    </>
  )
}

describe('SortRules', () => {
  it('quick unchecks in a rank list all land; the last checked value stays', async () => {
    let rules: SortRule<F>[] = []
    render(<Owner initial={[FIELDS.newRule('status')]} onRules={(r) => (rules = r)} />)
    fireEvent.click(screen.getByTestId('sort-rule-values'))
    const list = await screen.findByTestId('sort-rank')
    for (const v of ['done', 'doing', 'todo', 'review'])
      fireEvent.click(within(list).getByRole('checkbox', { name: v }))
    expect(rules[0].order).toEqual(['review'])
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(screen.getByTestId('sort-rule-values').textContent).toBe('review first')
  })

  it('checking a value puts it after the checked ones', async () => {
    let rules: SortRule<F>[] = []
    render(
      <Owner
        initial={[{ field: 'status', dir: 'asc', order: ['review'] }]}
        onRules={(r) => (rules = r)}
      />
    )
    fireEvent.click(screen.getByTestId('sort-rule-values'))
    const list = await screen.findByTestId('sort-rank')
    fireEvent.click(within(list).getByRole('checkbox', { name: 'todo' }))
    expect(rules[0].order).toEqual(['review', 'todo'])
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(screen.getByTestId('sort-rule-values').textContent).toBe('review → todo → rest')
  })

  it('a value rule flips its direction; rules are added and removed', async () => {
    let rules: SortRule<F>[] = []
    render(<Owner initial={[FIELDS.newRule('status')]} onRules={(r) => (rules = r)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add sort' }))
    fireEvent.click(await within(await screen.findByTestId('add-sort-menu')).findByText('Title'))
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(rules.map((r) => r.field)).toEqual(['status', 'title'])
    fireEvent.click(screen.getByTestId('sort-rule-dir'))
    expect(rules[1].dir).toBe('desc')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(screen.getByTestId('sort-rule-dir').textContent).toBe('Z → A')
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove sort' })[0])
    expect(rules.map((r) => r.field)).toEqual(['title'])
  })
})
