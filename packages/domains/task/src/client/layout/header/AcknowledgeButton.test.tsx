// @vitest-environment jsdom
// The header's Acknowledge button: a click acknowledges the task (Needs you → Idle, and
// its unread dot goes); while tasks are marked read by hand, its right-click menu's
// "Mark read automatically" asks first (the user can switch back in Settings) and only
// a confirm turns it on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { AcknowledgeButton } from './AcknowledgeButton'

function setup(opts: { auto?: boolean } = {}) {
  const onAcknowledge = vi.fn()
  const onEnableAuto = vi.fn()
  render(
    <TooltipProvider>
      <AcknowledgeButton
        onAcknowledge={onAcknowledge}
        onEnableAuto={opts.auto ? undefined : onEnableAuto}
      />
    </TooltipProvider>
  )
  return { onAcknowledge, onEnableAuto }
}

async function openAutoConfirm(): Promise<void> {
  fireEvent.contextMenu(screen.getByTestId('acknowledge'), { clientX: 10, clientY: 10 })
  fireEvent.click(await screen.findByTestId('mark-read-auto'))
  await screen.findByTestId('mark-read-auto-confirm')
}

afterEach(cleanup)

describe('AcknowledgeButton', () => {
  it('acknowledges the task', () => {
    const h = setup()
    expect(screen.getByTestId('acknowledge').textContent).toMatch(/Acknowledge/)
    fireEvent.click(screen.getByTestId('acknowledge'))
    expect(h.onAcknowledge).toHaveBeenCalledTimes(1)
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
    expect(h.onAcknowledge).not.toHaveBeenCalled()
  })

  it('reading automatically already: no right-click menu', () => {
    setup({ auto: true })
    fireEvent.contextMenu(screen.getByTestId('acknowledge'), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('mark-read-auto')).toBeNull()
  })
})
