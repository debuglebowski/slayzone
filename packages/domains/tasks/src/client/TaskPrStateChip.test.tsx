// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { TaskPrStateChip, showsPrStateChip } from './TaskPrStateChip'

afterEach(cleanup)

describe('TaskPrStateChip', () => {
  it('an approved PR shows ✅ on the card', () => {
    render(<TaskPrStateChip state="approved" />)
    const chip = screen.getByTestId('task-pr-state')
    expect(chip.getAttribute('data-state')).toBe('approved')
    expect(chip.textContent).toContain('✅')
    expect(chip.getAttribute('title')).toBe('Pull request approved')
  })

  it('a PR closed without merging flags the card', () => {
    render(<TaskPrStateChip state="closed" />)
    const chip = screen.getByTestId('task-pr-state')
    expect(chip.textContent).toContain('PR closed')
    expect(chip.getAttribute('title')).toBe('Pull request closed without merging')
  })

  it('other phases (they move the card instead) and no PR show nothing', () => {
    for (const state of [
      'draft',
      'ready',
      'changes_requested',
      'merged',
      null,
      undefined
    ] as const) {
      expect(showsPrStateChip(state)).toBe(false)
      const { container } = render(<TaskPrStateChip state={state} />)
      expect(container.textContent).toBe('')
      cleanup()
    }
    expect(showsPrStateChip('approved')).toBe(true)
    expect(showsPrStateChip('closed')).toBe(true)
  })
})
