// @vitest-environment jsdom
// The header's Back to Todo button: named for the column it moves the task to; a click
// moves it there ("not now").
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { BackToTodoButton } from './BackToTodoButton'

afterEach(cleanup)

describe('BackToTodoButton', () => {
  it('names its column, and moves the task there', () => {
    const onBackToTodo = vi.fn()
    render(
      <TooltipProvider>
        <BackToTodoButton target="Queued" onBackToTodo={onBackToTodo} />
      </TooltipProvider>
    )
    expect(screen.getByTestId('back-to-todo').textContent).toBe('Back to Queued')
    fireEvent.click(screen.getByTestId('back-to-todo'))
    expect(onBackToTodo).toHaveBeenCalledTimes(1)
  })
})
