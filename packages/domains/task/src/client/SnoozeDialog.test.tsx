// @vitest-environment jsdom
/**
 * The snooze dialog: type a time or pick a preset (↑/↓, Enter), pick on a calendar,
 * and — while snoozed — unsnooze. Clock pinned to Wed 2026-12-09 11:30.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AppearanceContext, appearanceDefaults } from '@slayzone/ui'
import { SnoozeDialog } from './SnoozeDialog'
import { forgetLastSnooze, rememberSnooze } from './snooze-last-used'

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
  forgetLastSnooze()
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

  describe('the last used snooze', () => {
    /** Snooze once with `typed`, then open the dialog again (another place's dialog). */
    const reopenAfter = (typed: string) => {
      const first = setup()
      fireEvent.change(first.input, { target: { value: typed } })
      fireEvent.keyDown(first.input, { key: 'Enter' })
      cleanup()
      return setup()
    }

    it('a preset used last comes first, once; Enter uses it again', () => {
      const first = setup()
      fireEvent.click(screen.getByTestId('snooze-option-next-week'))
      expect(first.onSnooze).toHaveBeenCalledTimes(1)
      cleanup()
      const h = setup()
      expect(options()).toEqual([
        'next-week',
        '1h',
        '3h',
        'later-today',
        'next-morning',
        'weekend',
        'month',
        'calendar'
      ])
      expect(screen.getByTestId('snooze-option-next-week').textContent).toMatch(
        /^last used\s*next week/
      )
      fireEvent.keyDown(h.input, { key: 'Enter' })
      expect(snoozedTo(h)).toEqual(new Date(2026, 11, 14, 8, 0))
    })

    it('a typed time comes first, read again from now', () => {
      reopenAfter('in 3 days')
      cleanup()
      vi.setSystemTime(new Date(2026, 11, 10, 9, 0))
      const h = setup()
      expect(options()[0]).toBe('last')
      expect(screen.getByTestId('snooze-option-last').textContent).toMatch(/^last used\s*in 3 days/)
      fireEvent.keyDown(h.input, { key: 'Enter' })
      expect(snoozedTo(h)).toEqual(new Date(2026, 11, 13, 8, 0))
    })

    it('a date picked on the calendar comes first too', () => {
      const first = setup()
      fireEvent.click(screen.getByTestId('snooze-option-calendar'))
      fireEvent.click(screen.getByRole('button', { name: /December 18/ }))
      fireEvent.change(screen.getByLabelText('Time'), { target: { value: '14:30' } })
      fireEvent.click(screen.getByRole('button', { name: 'Snooze' }))
      expect(snoozedTo(first)).toEqual(new Date(2026, 11, 18, 14, 30))
      cleanup()
      const h = setup()
      expect(options()[0]).toBe('last')
      fireEvent.keyDown(h.input, { key: 'Enter' })
      expect(snoozedTo(h)).toEqual(new Date(2026, 11, 18, 14, 30))
    })

    it('a typed time a preset lands on is that preset', () => {
      reopenAfter('monday 8:00')
      expect(options()[0]).toBe('next-week')
      expect(options()).not.toContain('last')
    })

    it('one that has passed is left out', () => {
      reopenAfter('2026-12-10 14:00')
      expect(options()[0]).toBe('last')
      cleanup()
      vi.setSystemTime(new Date(2026, 11, 11, 9, 0))
      setup()
      expect(options()[0]).toBe('1h')
    })

    it('typing lists as usual, without it', () => {
      const h = reopenAfter('in 2 days')
      fireEvent.change(h.input, { target: { value: 'week' } })
      expect(options()).toEqual(['weekend', 'next-week'])
    })

    it('a dialog already mounted has it too', () => {
      render(<SnoozeDialog open onSnooze={vi.fn()} onOpenChange={vi.fn()} />)
      act(() => rememberSnooze({ preset: 'month' }))
      expect(options()[0]).toBe('month')
    })

    it('unsnooze is not one', () => {
      setup({ snoozedUntil: new Date(2026, 11, 10, 8).toISOString() })
      fireEvent.click(screen.getByTestId('snooze-option-unsnooze'))
      cleanup()
      setup()
      expect(options()[0]).toBe('1h')
    })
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
