// @vitest-environment jsdom
// The header's Snooze button, beside Mark read: its menu snoozes to a preset, opens the
// page's custom date dialog, and — while the task is snoozed — says until when and
// offers Unsnooze.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { SnoozeButton } from './SnoozeButton'

function setup(snoozedUntil: string | null = null) {
  const h = { onSnooze: vi.fn(), onUnsnooze: vi.fn(), onCustom: vi.fn() }
  render(
    <TooltipProvider>
      <SnoozeButton snoozedUntil={snoozedUntil} {...h} />
    </TooltipProvider>
  )
  return h
}

function openMenu(): void {
  fireEvent.pointerDown(screen.getByTestId('snooze'), { button: 0, ctrlKey: false })
}

afterEach(cleanup)

describe('SnoozeButton', () => {
  it('snoozes to a preset', async () => {
    const h = setup()
    openMenu()
    fireEvent.click(await screen.findByText('In 1 hour'))
    expect(h.onSnooze).toHaveBeenCalledTimes(1)
    const until = h.onSnooze.mock.calls[0][0] as Date
    expect(until.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000)
  })

  it('Custom… opens the page dialog', async () => {
    const h = setup()
    openMenu()
    fireEvent.click(await screen.findByTestId('snooze-custom'))
    expect(h.onCustom).toHaveBeenCalledTimes(1)
    expect(h.onSnooze).not.toHaveBeenCalled()
  })

  it('a snooze-free task offers no Unsnooze', async () => {
    setup()
    openMenu()
    await screen.findByText('In 1 hour')
    expect(screen.queryByTestId('snooze-clear')).toBeNull()
    expect(screen.getByTestId('snooze').textContent).toBe('Snooze')
  })

  it('a snoozed task says so and offers Unsnooze', async () => {
    const h = setup(new Date(Date.now() + 3_600_000).toISOString())
    expect(screen.getByTestId('snooze').textContent).toBe('Snoozed')
    openMenu()
    fireEvent.click(await screen.findByTestId('snooze-clear'))
    expect(h.onUnsnooze).toHaveBeenCalledTimes(1)
  })

  it('a snooze that already woke counts as none', () => {
    setup(new Date(Date.now() - 60_000).toISOString())
    expect(screen.getByTestId('snooze').textContent).toBe('Snooze')
  })
})
