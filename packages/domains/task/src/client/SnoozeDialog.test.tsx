// @vitest-environment jsdom
/**
 * The snooze dialog: type a time or pick a preset (↑/↓, Enter), pick on a calendar,
 * and — while snoozed — unsnooze. Clock pinned to Wed 2026-12-09 11:30.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SnoozeWakeOn } from '@slayzone/task-contracts'
import { SnoozeDialog } from './SnoozeDialog'

// The board (tasks to wait for), the hub's features, the wait write.
const board = {
  tasks: [
    { id: 'me', title: 'Me', status: 'todo', project_id: 'p' },
    { id: 'a', title: 'Alpha', status: 'in_progress', project_id: 'p' },
    { id: 'b', title: 'Beta', status: 'todo', project_id: 'p' },
    { id: 'd', title: 'Delta', status: 'done', project_id: 'p' }
  ],
  projects: [{ id: 'p', columns_config: null }]
}
vi.mock('./useBoardTasks', () => ({ useBoardTasksAndProjects: () => board }))
let hasWait: boolean | undefined = true
vi.mock('@slayzone/transport/client', () => ({ useHubHasFeature: () => hasWait }))
const snoozeWait = vi.fn<(wakeOn: SnoozeWakeOn, until: string | null) => Promise<unknown[]>>()
vi.mock('./useSnoozeWait', () => ({ useSnoozeWait: () => ({ snooze: snoozeWait, busy: false }) }))

const NOW = new Date(2026, 11, 9, 11, 30)

function setup(props: Partial<React.ComponentProps<typeof SnoozeDialog>> = {}) {
  const h = { onSnooze: vi.fn(), onOpenChange: vi.fn(), onUnsnooze: vi.fn() }
  render(<SnoozeDialog open {...h} {...props} />)
  return { ...h, input: screen.getByTestId('snooze-input') }
}

const options = () =>
  screen
    .queryAllByRole('option')
    .map((o) => o.getAttribute('data-testid')?.replace('snooze-option-', ''))
const snoozedTo = (h: { onSnooze: ReturnType<typeof vi.fn> }) =>
  new Date(h.onSnooze.mock.calls[0][0] as string)

beforeEach(() => {
  hasWait = true
  snoozeWait.mockReset().mockResolvedValue([])
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SnoozeDialog', () => {
  it('lists the presets soonest first, then the calendar', () => {
    setup()
    expect(options()).toEqual([
      '1h',
      '3h',
      'later-today',
      'next-morning',
      'weekend',
      'next-week',
      'month',
      'calendar'
    ])
  })

  it('a typed time comes first, labelled as typed; Enter snoozes to it and closes', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'In 5 days 3pm' } })
    expect(options()[0]).toBe('typed')
    expect(screen.getByTestId('snooze-option-typed').textContent).toContain('in 5 days 3pm')
    fireEvent.keyDown(h.input, { key: 'Enter' })
    expect(snoozedTo(h)).toEqual(new Date(2026, 11, 14, 15, 0))
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('typing filters the presets', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'week' } })
    expect(options()).toEqual(['weekend', 'next-week'])
  })

  it('↓ then Enter picks the second row', () => {
    const h = setup()
    fireEvent.keyDown(h.input, { key: 'ArrowDown' })
    fireEvent.keyDown(h.input, { key: 'Enter' })
    expect(snoozedTo(h)).toEqual(new Date(2026, 11, 9, 14, 30))
  })

  it('a past time is refused, saying why', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'yesterday' } })
    expect(screen.getByTestId('snooze-hint').textContent).toBe('that time has passed')
    expect(options()).not.toContain('typed')
  })

  it('text with no time says so', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'banana' } })
    expect(options()).toEqual([])
    expect(screen.getByTestId('snooze-hint').textContent).toBe('no time in “banana”')
    fireEvent.keyDown(h.input, { key: 'Enter' })
    expect(h.onSnooze).not.toHaveBeenCalled()
  })

  it('pick date & time… opens the calendar', () => {
    setup()
    fireEvent.click(screen.getByTestId('snooze-option-calendar'))
    expect(screen.queryByTestId('snooze-input')).toBeNull()
    expect(screen.getByRole('button', { name: 'Snooze' })).toBeTruthy()
  })

  it('names what is snoozed', () => {
    setup({ description: 'Ship it' })
    expect(screen.getByText('Ship it')).toBeTruthy()
  })

  it('a snoozed task offers unsnooze', () => {
    const h = setup({ snoozedUntil: new Date(2026, 11, 10, 8).toISOString() })
    fireEvent.click(screen.getByTestId('snooze-option-unsnooze'))
    expect(h.onUnsnooze).toHaveBeenCalledTimes(1)
    expect(h.onSnooze).not.toHaveBeenCalled()
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('no unsnooze once the snooze has woken', () => {
    setup({ snoozedUntil: new Date(2026, 11, 9, 9).toISOString() })
    expect(options()).not.toContain('unsnooze')
  })
})

describe('SnoozeDialog: until a task…', () => {
  const openWait = (props: Partial<React.ComponentProps<typeof SnoozeDialog>> = {}) => {
    const h = setup({ snoozeTaskIds: ['me'], ...props })
    fireEvent.click(screen.getByTestId('snooze-option-wait'))
    return { ...h, search: screen.getByTestId('snooze-wait-search') }
  }
  const pickTask = (search: HTMLElement, query: string) => {
    fireEvent.change(search, { target: { value: query } })
    fireEvent.keyDown(search, { key: 'Enter' })
  }
  const results = () => screen.queryAllByTestId('snooze-wait-result').map((r) => r.textContent)

  it('offered for tasks, before the calendar; not without tasks or on a hub without it', () => {
    setup({ snoozeTaskIds: ['me'] })
    expect(options().slice(-2)).toEqual(['wait', 'calendar'])
    cleanup()
    hasWait = false
    setup({ snoozeTaskIds: ['me'] })
    expect(options()).not.toContain('wait')
  })

  it('pick a task: waits for it to be done, until it is (all), no time limit', async () => {
    const h = openWait()
    expect(results()).not.toContain('Me')
    pickTask(h.search, 'alp')
    expect(screen.getAllByTestId('snooze-wait-watch').map((w) => w.textContent)).toEqual([
      expect.stringContaining('Alpha')
    ])
    await act(async () => fireEvent.click(screen.getByTestId('snooze-wait-submit')))
    expect(snoozeWait).toHaveBeenCalledWith(
      {
        match: 'all',
        watches: [{ taskId: 'a', state: { kind: 'category', category: 'completed' } }]
      },
      null
    )
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
    expect(h.onSnooze).not.toHaveBeenCalled()
  })

  it('two tasks: all by default, any on the toggle; a time at the latest', async () => {
    const h = openWait()
    pickTask(h.search, 'alp')
    pickTask(h.search, 'bet')
    fireEvent.click(screen.getByTestId('snooze-wait-match-any'))
    fireEvent.change(screen.getByTestId('snooze-wait-limit'), {
      target: { value: 'in 2 days 3pm' }
    })
    await act(async () => fireEvent.click(screen.getByTestId('snooze-wait-submit')))
    const [wakeOn, until] = snoozeWait.mock.calls[0]
    expect(wakeOn.match).toBe('any')
    expect(wakeOn.watches.map((w) => w.taskId)).toEqual(['a', 'b'])
    expect(new Date(until as string)).toEqual(new Date(2026, 11, 11, 15, 0))
  })

  it('a task already done is refused, saying so', () => {
    const h = openWait()
    pickTask(h.search, 'del')
    expect(screen.getByTestId('snooze-wait-hint').textContent).toBe('Delta is done already')
    expect((screen.getByTestId('snooze-wait-submit') as HTMLButtonElement).disabled).toBe(true)
  })

  it("the hub's refusal shows, and the dialog stays open", async () => {
    snoozeWait.mockRejectedValue(new Error('Already the case: Alpha agent stops'))
    const h = openWait()
    pickTask(h.search, 'alp')
    await act(async () => fireEvent.click(screen.getByTestId('snooze-wait-submit')))
    expect(screen.getByTestId('snooze-wait-hint').textContent).toBe(
      'Already the case: Alpha agent stops'
    )
    expect(h.onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('a snooze waiting on a task: says on what, and offers unsnooze', () => {
    const h = setup({
      snoozeTaskIds: ['me'],
      snoozeWakeOn: {
        match: 'all',
        watches: [{ taskId: 'a', state: { kind: 'category', category: 'completed' } }]
      }
    })
    expect(screen.getByText('until Alpha is done')).toBeTruthy()
    fireEvent.click(screen.getByTestId('snooze-option-unsnooze'))
    expect(h.onUnsnooze).toHaveBeenCalledTimes(1)
  })
})
