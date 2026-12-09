// @vitest-environment jsdom
/**
 * The snooze dialog: type a time or pick a preset (↑/↓, Enter), pick on a calendar,
 * and — while snoozed — Unsnooze.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SnoozeDialog } from './SnoozeDialog'

function setup(props: Partial<React.ComponentProps<typeof SnoozeDialog>> = {}) {
  const h = { onSnooze: vi.fn(), onOpenChange: vi.fn(), onUnsnooze: vi.fn() }
  render(<SnoozeDialog open {...h} {...props} />)
  return { ...h, input: screen.getByTestId('snooze-input') }
}

const options = () =>
  screen
    .getAllByRole('option')
    .map((o) => o.getAttribute('data-testid')?.replace('snooze-option-', ''))

afterEach(cleanup)

describe('SnoozeDialog', () => {
  it('lists the presets, then the calendar', () => {
    setup()
    expect(options()).toEqual([
      '1h',
      '3h',
      'later-today',
      'next-morning',
      'next-week',
      'month',
      'calendar'
    ])
  })

  it('a typed time comes first; Enter snoozes to it and closes', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'in 5 days 3pm' } })
    expect(options()[0]).toBe('typed')
    fireEvent.keyDown(h.input, { key: 'Enter' })
    const until = new Date(h.onSnooze.mock.calls[0][0] as string)
    expect([until.getHours(), until.getMinutes()]).toEqual([15, 0])
    expect(until.getTime()).toBeGreaterThan(Date.now() + 4 * 86_400_000)
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('typing filters the presets', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'week' } })
    expect(options()).toEqual(['next-week', 'calendar'])
  })

  it('↓ then Enter picks the second option', () => {
    const h = setup()
    fireEvent.keyDown(h.input, { key: 'ArrowDown' })
    fireEvent.keyDown(h.input, { key: 'Enter' })
    const until = new Date(h.onSnooze.mock.calls[0][0] as string).getTime()
    expect(Math.round((until - Date.now()) / 3_600_000)).toBe(3)
  })

  it('a past time is refused, saying why', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'yesterday' } })
    expect(screen.getByTestId('snooze-hint').textContent).toBe('That time has already passed')
    expect(options()).not.toContain('typed')
  })

  it('text with no time says so', () => {
    const h = setup()
    fireEvent.change(h.input, { target: { value: 'banana' } })
    expect(screen.getByTestId('snooze-hint').textContent).toBe('No time in “banana”')
  })

  it('Pick date & time… opens the calendar', () => {
    setup()
    fireEvent.click(screen.getByTestId('snooze-option-calendar'))
    expect(screen.queryByTestId('snooze-input')).toBeNull()
    expect(screen.getByRole('button', { name: 'Snooze' })).toBeTruthy()
  })

  it('a snoozed task says until when and offers Unsnooze', () => {
    const h = setup({ snoozedUntil: new Date(Date.now() + 86_400_000).toISOString() })
    fireEvent.click(screen.getByTestId('snooze-unsnooze'))
    expect(h.onUnsnooze).toHaveBeenCalledTimes(1)
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('no Unsnooze once the snooze has woken', () => {
    setup({ snoozedUntil: new Date(Date.now() - 1000).toISOString() })
    expect(screen.queryByTestId('snooze-unsnooze')).toBeNull()
  })
})
