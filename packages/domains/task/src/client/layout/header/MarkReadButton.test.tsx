// @vitest-environment jsdom
// The header's Mark read button: a click marks the task read; its right-click menu's
// "Mark read automatically" asks first (the user can switch back in Settings) and
// only a confirm turns it on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { MarkReadButton } from './MarkReadButton'

function setup() {
  const onMarkRead = vi.fn()
  const onEnableAuto = vi.fn()
  render(
    <TooltipProvider>
      <MarkReadButton onMarkRead={onMarkRead} onEnableAuto={onEnableAuto} />
    </TooltipProvider>
  )
  return { onMarkRead, onEnableAuto }
}

async function openAutoConfirm(): Promise<void> {
  fireEvent.contextMenu(screen.getByTestId('mark-read'), { clientX: 10, clientY: 10 })
  fireEvent.click(await screen.findByTestId('mark-read-auto'))
  await screen.findByTestId('mark-read-auto-confirm')
}

afterEach(cleanup)

describe('MarkReadButton', () => {
  it('marks the task read', () => {
    const h = setup()
    fireEvent.click(screen.getByTestId('mark-read'))
    expect(h.onMarkRead).toHaveBeenCalledTimes(1)
    expect(h.onEnableAuto).not.toHaveBeenCalled()
  })

  it('"Mark read automatically" confirms first and says Settings can change it back', async () => {
    const h = setup()
    await openAutoConfirm()
    expect(screen.getByTestId('mark-read-auto-confirm').textContent).toMatch(/Settings/)
    expect(h.onEnableAuto).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('mark-read-auto-confirm-ok'))
    expect(h.onEnableAuto).toHaveBeenCalledTimes(1)
  })

  it('cancelling the confirmation leaves the mode alone', async () => {
    const h = setup()
    await openAutoConfirm()
    fireEvent.click(screen.getByText('Cancel'))
    expect(h.onEnableAuto).not.toHaveBeenCalled()
    expect(h.onMarkRead).not.toHaveBeenCalled()
  })
})
