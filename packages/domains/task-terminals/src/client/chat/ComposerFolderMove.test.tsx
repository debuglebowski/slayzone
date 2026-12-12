// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ComposerFolderMove } from './ComposerFolderMove'

const move = { from: '/repo', to: '/repo/.claude/worktrees/fix-auth' }

describe('ComposerFolderMove', () => {
  afterEach(cleanup)

  it('renders nothing while no move waits', () => {
    const { container } = render(
      <ComposerFolderMove move={null} turn={false} subAgents={0} jobs={0} onMoveNow={vi.fn()} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('names the new folder and what it waits for', () => {
    render(<ComposerFolderMove move={move} turn subAgents={2} jobs={1} onMoveNow={vi.fn()} />)
    const bar = screen.getByTestId('composer-folder-move')
    expect(bar.textContent).toContain('fix-auth')
    expect(bar.textContent).toContain('the turn')
    expect(bar.textContent).toContain('2 sub-agents')
    expect(bar.textContent).toContain('1 background job')
    expect(bar.getAttribute('title')).toContain(move.to)
  })

  it('Move now moves, once', () => {
    const onMoveNow = vi.fn(() => new Promise<void>(() => {}))
    render(
      <ComposerFolderMove move={move} turn={false} subAgents={1} jobs={0} onMoveNow={onMoveNow} />
    )
    const button = screen.getByRole('button', { name: 'Move now' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onMoveNow).toHaveBeenCalledTimes(1)
  })
})
