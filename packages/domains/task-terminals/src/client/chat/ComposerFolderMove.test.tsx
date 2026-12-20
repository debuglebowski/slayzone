// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ComposerFolderMove } from './ComposerFolderMove'

const move = { from: '/repo/slayzone', to: '/repo/slayzone/.claude/worktrees/fix-auth' }
const never = () => new Promise<void>(() => {})

describe('ComposerFolderMove', () => {
  afterEach(cleanup)

  it('renders nothing while no move waits', () => {
    const { container } = render(
      <ComposerFolderMove move={null} turn={false} subAgents={0} jobs={0} onMoveNow={vi.fn()} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('a linked worktree: names it, where the agent runs until then, and offers Unlink', () => {
    render(
      <ComposerFolderMove
        move={move}
        turn
        subAgents={0}
        jobs={0}
        onMoveNow={vi.fn()}
        worktree={{ onUnlink: vi.fn() }}
      />
    )
    const card = screen.getByTestId('composer-folder-move')
    expect(card.textContent).toContain('Worktree linked: fix-auth')
    expect(card.textContent).toContain(
      'The agent finishes this reply in slayzone, then restarts in the worktree.'
    )
    expect(card.getAttribute('title')).toContain(move.to)
    expect(screen.getByRole('button', { name: /Restart there now/ }).textContent).toContain(
      'stops reply'
    )
    expect(screen.getByRole('button', { name: 'Unlink' })).toBeTruthy()
  })

  it('another folder change: no worktree wording, no Unlink', () => {
    render(<ComposerFolderMove move={move} turn subAgents={0} jobs={0} onMoveNow={vi.fn()} />)
    const card = screen.getByTestId('composer-folder-move')
    expect(card.textContent).toContain('Folder changed: fix-auth')
    expect(card.textContent).toContain('then restarts there.')
    expect(screen.queryByRole('button', { name: 'Unlink' })).toBeNull()
  })

  it('names the background work it waits for', () => {
    render(
      <ComposerFolderMove move={move} turn={false} subAgents={2} jobs={1} onMoveNow={vi.fn()} />
    )
    const card = screen.getByTestId('composer-folder-move')
    expect(card.textContent).toContain('its 2 sub-agents and its 1 background job')
    expect(screen.getByRole('button', { name: /Restart there now/ }).textContent).toContain(
      'stops background work'
    )
  })

  it('a schedule the agent set: it waits until done; restarting now deletes it', () => {
    render(
      <ComposerFolderMove
        move={move}
        turn={false}
        subAgents={0}
        jobs={0}
        schedules={1}
        onMoveNow={vi.fn()}
      />
    )
    const card = screen.getByTestId('composer-folder-move')
    expect(card.textContent).toContain('The agent keeps its schedule until done in')
    expect(screen.getByRole('button', { name: /Restart there now/ }).textContent).toContain(
      'deletes schedule'
    )
  })

  it('background work and schedules together', () => {
    render(
      <ComposerFolderMove
        move={move}
        turn={false}
        subAgents={0}
        jobs={1}
        schedules={2}
        onMoveNow={vi.fn()}
      />
    )
    expect(screen.getByTestId('composer-folder-move').textContent).toContain(
      'finishes its 1 background job and keeps its 2 schedules until done in'
    )
  })

  it('a question waits for the answer', () => {
    render(
      <ComposerFolderMove
        move={move}
        turn={false}
        question
        subAgents={0}
        jobs={0}
        onMoveNow={vi.fn()}
      />
    )
    expect(screen.getByTestId('composer-folder-move').textContent).toContain(
      'The agent waits for your answer in slayzone'
    )
  })

  it('Restart there now moves, once', () => {
    const onMoveNow = vi.fn(never)
    render(
      <ComposerFolderMove move={move} turn={false} subAgents={1} jobs={0} onMoveNow={onMoveNow} />
    )
    const button = screen.getByRole('button', { name: /Restart there now/ })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onMoveNow).toHaveBeenCalledTimes(1)
  })

  it('Unlink unlinks, once', () => {
    const onUnlink = vi.fn(never)
    render(
      <ComposerFolderMove
        move={move}
        turn
        subAgents={0}
        jobs={0}
        onMoveNow={vi.fn()}
        worktree={{ onUnlink }}
      />
    )
    const button = screen.getByRole('button', { name: 'Unlink' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onUnlink).toHaveBeenCalledTimes(1)
  })

  it('the ? button explains the wait and both actions', async () => {
    render(
      <ComposerFolderMove
        move={move}
        turn
        subAgents={0}
        jobs={0}
        onMoveNow={vi.fn()}
        worktree={{ onUnlink: vi.fn() }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'How this works' }))
    const help = await screen.findByTestId('composer-folder-move-help')
    expect(help.textContent).toContain('Why the agent waits')
    expect(help.textContent).toContain('Files are not moved or copied.')
    expect(help.textContent).toContain('Stops the reply and restarts in fix-auth.')
    expect(help.textContent).toContain('No restart. The agent stays in slayzone.')
  })
})
