// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('./trpc', () => ({ useTRPC: () => ({}) }))

const { LinkWorktreeDialog } = await import('./general-tab-shared')

const worktrees = [
  { path: '/Users/k/slayzone-spatial', branch: null },
  { path: '/Users/k/slayzone/.claude/worktrees/agent-a1b2', branch: null },
  { path: '/Users/k/slayzone-workspaces/fix-panel', branch: 'fix-panel' }
] as never

afterEach(cleanup)

describe('LinkWorktreeDialog', () => {
  it('names a detached worktree by its folder, and shows the whole path on hover', () => {
    render(
      <LinkWorktreeDialog open onOpenChange={() => {}} worktrees={worktrees} onSelect={() => {}} />
    )
    expect(screen.getByText('agent-a1b2')).toBeTruthy()
    expect(screen.getByText('slayzone-spatial')).toBeTruthy()
    expect(screen.getByText('fix-panel')).toBeTruthy()
    expect(screen.getAllByText('detached')).toHaveLength(2)
    expect(screen.getByTitle('/Users/k/slayzone/.claude/worktrees/agent-a1b2')).toBeTruthy()
  })

  it('search matches the path of a worktree with a branch too', () => {
    render(
      <LinkWorktreeDialog open onOpenChange={() => {}} worktrees={worktrees} onSelect={() => {}} />
    )
    fireEvent.change(screen.getByPlaceholderText('Search worktrees...'), {
      target: { value: 'workspaces' }
    })
    expect(screen.getByText('fix-panel')).toBeTruthy()
    expect(screen.queryByText('agent-a1b2')).toBeNull()
  })
})
