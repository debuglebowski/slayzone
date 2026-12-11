// @vitest-environment jsdom
// The header's Snooze button, beside Mark read: opens the snooze dialog, and says
// whether the task is snoozed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { SnoozeButton } from './SnoozeButton'

function setup(snoozedUntil: string | null = null) {
  const onOpen = vi.fn()
  render(
    <TooltipProvider>
      <SnoozeButton snooze={{ snoozed_until: snoozedUntil }} onOpen={onOpen} />
    </TooltipProvider>
  )
  return onOpen
}

afterEach(cleanup)

describe('SnoozeButton', () => {
  it('opens the snooze dialog', () => {
    const onOpen = setup()
    fireEvent.click(screen.getByTestId('snooze'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('a snooze-free task says Snooze', () => {
    setup()
    expect(screen.getByTestId('snooze').textContent).toBe('Snooze')
  })

  it('a snoozed task says Snoozed', () => {
    setup(new Date(Date.now() + 3_600_000).toISOString())
    expect(screen.getByTestId('snooze').textContent).toBe('Snoozed')
  })

  it('a snooze that already woke counts as none', () => {
    setup(new Date(Date.now() - 60_000).toISOString())
    expect(screen.getByTestId('snooze').textContent).toBe('Snooze')
  })
})
