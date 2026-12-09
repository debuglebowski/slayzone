// @vitest-environment jsdom
// The header's Acknowledge button: a click acknowledges the task (Needs you → Idle, and
// its unread dot goes). It has no right-click menu: opening a task always reads it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { AcknowledgeButton } from './AcknowledgeButton'

afterEach(cleanup)

describe('AcknowledgeButton', () => {
  it('acknowledges the task', () => {
    const onAcknowledge = vi.fn()
    render(
      <TooltipProvider>
        <AcknowledgeButton onAcknowledge={onAcknowledge} />
      </TooltipProvider>
    )
    expect(screen.getByTestId('acknowledge').textContent).toMatch(/Acknowledge/)
    fireEvent.click(screen.getByTestId('acknowledge'))
    expect(onAcknowledge).toHaveBeenCalledTimes(1)
  })

  it('has no right-click menu', () => {
    render(
      <TooltipProvider>
        <AcknowledgeButton onAcknowledge={vi.fn()} />
      </TooltipProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('acknowledge'), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('mark-read-auto')).toBeNull()
  })
})
