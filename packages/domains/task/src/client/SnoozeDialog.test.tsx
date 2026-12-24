// @vitest-environment jsdom
/**
 * The snooze dialog: type a time or pick a preset (↑/↓, Enter), pick on a calendar,
 * and — while snoozed — unsnooze. Clock pinned to Wed 2026-12-09 11:30.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AppearanceContext, appearanceDefaults } from '@slayzone/ui'
import { SnoozeDialog } from './SnoozeDialog'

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

  it('a misspelt row is still found', () => {
    const h = setup({ snoozedUntil: new Date(2026, 11, 10, 8).toISOString() })
    for (const [typed, row] of [
      ['calender', 'calendar'],
      ['unsnoze', 'unsnooze']
    ]) {
      fireEvent.change(h.input, { target: { value: typed } })
      expect(options(), typed).toEqual([row])
    }
  })

  it('a misspelt time snoozes to the one meant', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'in 2 dasy' } })
    expect(options()).toEqual(['typed'])
    fireEvent.keyDown(h.input, { key: 'Enter' })
    expect(snoozedTo(h)).toEqual(new Date(2026, 11, 11, 8, 0))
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

  it('a date with no year is its next one, also where dates are day first', () => {
    // Sara, Tue 15 Dec 2026 in a Swedish region: "jan 11" was read as January 2011.
    vi.setSystemTime(new Date(2026, 11, 15, 20, 18))
    const onSnooze = vi.fn()
    render(
      <AppearanceContext.Provider value={{ ...appearanceDefaults, dateLocale: 'sv-SE' }}>
        <SnoozeDialog open onSnooze={onSnooze} onOpenChange={vi.fn()} />
      </AppearanceContext.Provider>
    )
    const input = screen.getByTestId('snooze-input')
    fireEvent.change(input, { target: { value: 'jan 11 2026' } })
    expect(screen.getByTestId('snooze-hint').textContent).toBe('that time has passed')
    expect(options()).not.toContain('typed')
    fireEvent.change(input, { target: { value: 'jan 11' } })
    expect(options()[0]).toBe('typed')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(snoozedTo({ onSnooze })).toEqual(new Date(2027, 0, 11, 8, 0))
  })

  it('a typed time shows the moment it means as it is typed, in English or Swedish', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'imorgon kl 14' } })
    expect(screen.getByTestId('snooze-preview').textContent).toMatch(
      /^Thu, Dec 10 · (14:00|2:00\sPM)$/
    )
    fireEvent.change(h.input, { target: { value: 'eod' } })
    expect(screen.getByTestId('snooze-preview').textContent).toMatch(
      /^Wed, Dec 9 · (17:00|5:00\sPM)$/
    )
    fireEvent.keyDown(h.input, { key: 'Enter' })
    expect(snoozedTo(h)).toEqual(new Date(2026, 11, 9, 17, 0))
  })

  it('no preview while the text is no time', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'week' } })
    expect(screen.queryByTestId('snooze-preview')).toBeNull()
    expect(screen.queryByTestId('snooze-hint')).toBeNull()
  })

  it('text with no time says so, with what can be typed', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'banana' } })
    expect(options()).toEqual([])
    expect(screen.queryByTestId('snooze-preview')).toBeNull()
    expect(screen.getByTestId('snooze-hint').textContent).toBe('no time in “banana”')
    expect(screen.getByTestId('snooze-examples').textContent).toContain('tomorrow morning')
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
