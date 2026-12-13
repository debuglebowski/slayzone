// @vitest-environment jsdom
// Pins Slay Mode's field dialogs (P X C # U): number keys pick while nothing is typed,
// typing filters, Enter picks the row lit (the current value's first), tags toggle.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TaskFieldDialog, type TaskFieldOption } from './TaskFieldDialog'

globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

afterEach(cleanup)

const PRIORITIES: TaskFieldOption[] = [
  { id: '1', label: 'Urgent', numberKey: '1' },
  { id: '2', label: 'High', numberKey: '2' },
  { id: '3', label: 'Medium', numberKey: '3', current: true }
]

function open(props: Partial<Parameters<typeof TaskFieldDialog>[0]> = {}) {
  const onPick = vi.fn()
  const onClose = vi.fn()
  render(
    <TaskFieldDialog
      open
      onClose={onClose}
      icon={null}
      title="Priority"
      description="Fix login"
      placeholder=""
      options={(text) =>
        PRIORITIES.filter((o) => o.label.toLowerCase().includes(text.toLowerCase()))
      }
      onPick={onPick}
      testId="field"
      {...props}
    />
  )
  return { onPick, onClose, input: screen.getByTestId('field-input') }
}

describe('Slay Mode field dialog', () => {
  it('a number key picks its row and closes', () => {
    const { onPick, onClose, input } = open()
    fireEvent.keyDown(input, { key: '2' })
    expect(onPick).toHaveBeenCalledWith('2')
    expect(onClose).toHaveBeenCalled()
  })

  it('Enter picks the current value first; ↑ moves', () => {
    const { onPick, input } = open()
    expect(screen.getByTestId('field-option-3').getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('2')
  })

  it('typing filters; digits then type, not pick', () => {
    const { onPick, input } = open({ numberKeys: false })
    fireEvent.change(input, { target: { value: 'urg' } })
    expect(screen.queryByTestId('field-option-2')).toBeNull()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('1')
  })

  it('multi: Enter toggles and the dialog stays', () => {
    const { onPick, onClose, input } = open({ multi: true })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('3')
    expect(onClose).not.toHaveBeenCalled()
  })
})
