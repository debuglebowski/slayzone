// @vitest-environment jsdom
/**
 * A Tasks block's conditions, edited in its settings: add a condition (its values open),
 * pick values, flip is / is not, join with "or", add a group, remove.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { emptyConditions, useTabStore, type TasksBlock } from '@slayzone/tabs-state'
import { BlockSettings } from './BlockSettings'

const store = useTabStore
const ID = 'planning:up-next'
const planning = () => {
  const s = store.getState().spaces.find((x) => x.id === 'planning')
  if (!s) throw new Error('no Planning space')
  return s
}
const block = () => planning().blocks.find((b) => b.id === ID) as TasksBlock
const conditions = () => block().config.conditions

beforeAll(() => {
  // cmdk measures and scrolls its list.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
})
beforeEach(() => {
  store.setState(store.getInitialState())
  store.getState().updateBlock('planning', ID, { config: { conditions: emptyConditions() } })
})
afterEach(cleanup)

/** Renders the settings again after every store change (the studio does). */
function settings() {
  const view = render(<BlockSettings space={planning()} block={block()} data={null} />)
  const unsub = store.subscribe(() =>
    view.rerender(<BlockSettings space={planning()} block={block()} data={null} />)
  )
  return { ...view, unsub }
}

/** Opens a Radix dropdown from its trigger (jsdom: by keyboard) and picks `item`. */
function pickFromMenu(trigger: HTMLElement, item: string) {
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(item) }))
}

const option = (menu: string, name: string) =>
  within(screen.getByTestId(menu))
    .getAllByRole('option')
    .find((o) => o.textContent?.includes(name)) as HTMLElement

describe('Tasks block conditions', () => {
  it('starts empty, adds a list condition with its values open, and edits it', () => {
    const { unsub } = settings()
    expect(screen.getByTestId('conditions-empty').textContent).toContain('Showing every task')

    fireEvent.click(within(screen.getByTestId('conditions-empty')).getByRole('button'))
    fireEvent.click(option('add-condition-menu', 'Task status'))
    // The new condition's values are open: pick two.
    fireEvent.click(option('condition-values', 'In Progress'))
    fireEvent.click(option('condition-values', 'Todo'))
    expect(conditions()).toEqual({
      op: 'and',
      items: [{ field: 'status', op: 'is', values: ['in_progress', 'todo'] }]
    })
    expect(screen.getByLabelText('Task status operator').textContent).toBe('is any of')

    pickFromMenu(screen.getByLabelText('Task status operator'), 'is none of')
    expect(conditions().items[0]).toMatchObject({ op: 'not' })
    unsub()
  })

  it('joins conditions with or, nests a group, and removes', () => {
    const { unsub } = settings()
    fireEvent.click(within(screen.getByTestId('conditions-empty')).getByRole('button'))
    fireEvent.click(option('add-condition-menu', 'Pinned'))
    // Header action, now that there is a condition.
    fireEvent.click(screen.getByRole('button', { name: 'Add condition' }))
    fireEvent.click(option('add-condition-menu', 'Open in a tab'))
    expect(conditions().items).toEqual([
      { field: 'pinned', op: 'is', values: [] },
      { field: 'open', op: 'is', values: [] }
    ])

    pickFromMenu(screen.getByLabelText('Join'), 'or')
    expect(conditions().op).toBe('or')

    pickFromMenu(screen.getByLabelText('Open in a tab condition'), 'Is not open')
    expect(conditions().items[1]).toMatchObject({ op: 'not' })

    fireEvent.click(screen.getByRole('button', { name: 'Add condition' }))
    fireEvent.click(option('add-condition-menu', 'Group'))
    // The group's add menu is open.
    fireEvent.click(option('add-condition-menu', 'Done'))
    expect(conditions().items[2]).toEqual({
      op: 'or',
      items: [{ field: 'done', op: 'is', values: [] }]
    })

    fireEvent.click(screen.getByRole('button', { name: 'Remove group' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove condition' })[0])
    expect(conditions()).toEqual({ op: 'or', items: [{ field: 'open', op: 'not', values: [] }] })
    unsub()
  })

  it('folds: the Block section starts folded with a summary; a section folds open', () => {
    settings().unsub()
    const blockSection = screen.getByTestId('settings-section-Block')
    expect(blockSection.dataset.open).toBe('false')
    expect(blockSection.textContent).toContain('Up next')
    expect(screen.queryByLabelText('Block title')).toBeNull()
    fireEvent.click(within(blockSection).getByRole('button', { name: 'Block' }))
    expect(screen.getByLabelText('Block title')).toBeTruthy()

    const order = screen.getByTestId('settings-section-Order')
    fireEvent.click(within(order).getByRole('button', { name: 'Order' }))
    expect(order.textContent).toContain('Priority · Ascending')
  })
})
