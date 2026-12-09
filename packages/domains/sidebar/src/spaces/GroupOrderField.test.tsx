// @vitest-environment jsdom
/**
 * A Tasks block's settings: pinned / blocked / temporary split off under every grouping,
 * and the group order, reordered by keyboard drag and reset, saved per grouping.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabStore, type TasksBlock } from '@slayzone/tabs-state'
import { BlockSettings } from './BlockSettings'

const store = useTabStore
const agents = () => store.getState().spaces.find((s) => s.id === 'agents')
const byAgent = () => agents()?.blocks.find((b) => b.id === 'agents:by-agent') as TasksBlock

beforeEach(() => {
  store.setState(store.getInitialState())
  // jsdom lays nothing out: each order row gets a 28px slot by its place in the list, so
  // the keyboard drag finds the row below.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const li = (this as HTMLElement).closest?.('[data-testid="group-order-item"]')
    const i = li ? [...(li.parentElement?.children ?? [])].indexOf(li) : 0
    return {
      x: 0,
      y: i * 28,
      top: i * 28,
      left: 0,
      width: 200,
      height: 28,
      right: 200,
      bottom: i * 28 + 28,
      toJSON() {}
    } as DOMRect
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function settings() {
  const space = agents()
  if (!space) throw new Error('no Agents space')
  return render(<BlockSettings space={space} block={byAgent()} data={null} />)
}

const orderKeys = () =>
  within(screen.getByTestId('group-order'))
    .getAllByTestId('group-order-item')
    .map((el) => el.dataset.groupKey)

describe('Tasks block settings: separate groups and group order', () => {
  it('offers separate groups under the agent grouping, without "show empty groups"', () => {
    settings()
    expect(screen.getByLabelText('Own group for')).toBeTruthy()
    expect(screen.queryByText('Show empty groups')).toBeNull()
  })

  it("lists the grouping's groups and saves a keyboard drag as the order; Reset clears it", async () => {
    const { rerender } = settings()
    const trigger = screen.getByTestId('group-order-trigger')
    expect(trigger.textContent).toContain('Default')
    fireEvent.click(trigger)
    expect(orderKeys()).toEqual(['needs-you', 'running', 'idle', 'paused', 'none'])

    // Pick "Needs you" up, move it one down, drop it: Running leads.
    const needs = screen.getAllByTestId('group-order-item')[0]
    needs.focus()
    await act(async () => {
      fireEvent.keyDown(needs, { code: 'Space' })
    })
    await act(async () => {
      fireEvent.keyDown(needs, { code: 'ArrowDown' })
    })
    await act(async () => {
      fireEvent.keyDown(needs, { code: 'Space' })
    })
    expect(byAgent().config.groupOrder).toEqual({
      agent: ['running', 'needs-you', 'idle', 'paused', 'none']
    })

    const space = agents()
    if (!space) throw new Error('no Agents space')
    rerender(<BlockSettings space={space} block={byAgent()} data={null} />)
    expect(screen.getByTestId('group-order-trigger').textContent).toContain('Custom')
    expect(screen.getByTestId('group-order-trigger').title).toContain('Running, Needs you')
    expect(orderKeys()).toEqual(['running', 'needs-you', 'idle', 'paused', 'none'])

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(byAgent().config.groupOrder).toEqual({})
  })

  it('ungrouped with nothing split off: no order to set', () => {
    const space = agents()
    if (!space) throw new Error('no Agents space')
    store.getState().updateBlock(space.id, 'agents:by-agent', { config: { groupBy: 'none' } })
    settings()
    expect(screen.queryByTestId('group-order-trigger')).toBeNull()
    store.getState().updateBlock(space.id, 'agents:by-agent', {
      config: { display: { treeGroupPinned: true } }
    })
    cleanup()
    settings()
    fireEvent.click(screen.getByTestId('group-order-trigger'))
    expect(orderKeys()).toEqual(['__pinned__', 'all'])
  })
})
