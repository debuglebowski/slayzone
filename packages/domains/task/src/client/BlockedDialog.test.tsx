// @vitest-environment jsdom
/**
 * The Blocked dialog: blocked on tasks (each until a state) and/or a note; blocked by
 * hand, when to look again. Enter on an empty search or in the note, or ⌘⏎ anywhere,
 * marks it blocked. Clock pinned to Wed 2026-12-09 11:30.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BlockedDialog, type BlockedInput } from './BlockedDialog'

const board = {
  tasks: [
    { id: 'me', title: 'Me', status: 'todo', project_id: 'p' },
    { id: 'a', title: 'Alpha', status: 'in_progress', project_id: 'p' },
    { id: 'd', title: 'Delta', status: 'done', project_id: 'p' }
  ],
  projects: [{ id: 'p', columns_config: null }]
}
vi.mock('./useBoardTasks', () => ({ useBoardTasksAndProjects: () => board }))

const NOW = new Date(2026, 11, 9, 11, 30)
const NONE: BlockedInput = { watches: [], comment: null, until: null }

function setup(props: Partial<React.ComponentProps<typeof BlockedDialog>> = {}) {
  const h = {
    onBlock: vi.fn<(input: BlockedInput) => Promise<void>>().mockResolvedValue(undefined),
    onUnblock: vi.fn(),
    onOpenChange: vi.fn()
  }
  render(
    <BlockedDialog open taskId="me" title="Me" blocked={false} initial={NONE} {...h} {...props} />
  )
  return { ...h, search: screen.getByTestId('blocked-search') }
}

/** Lets the write's promise settle. */
const settle = () => act(async () => {})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('BlockedDialog', () => {
  it('Enter on the empty search marks it blocked by hand, then closes', async () => {
    const h = setup()
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(h.onBlock).toHaveBeenCalledWith(NONE)
    await settle()
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('a task picked: blocked on it until it is done; no "look again" then', async () => {
    const h = setup()
    fireEvent.change(h.search, { target: { value: 'alp' } })
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(screen.getAllByTestId('blocked-watch')).toHaveLength(1)
    expect(screen.queryByTestId('blocked-until')).toBeNull()
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(h.onBlock).toHaveBeenCalledWith({
      watches: [{ taskId: 'a', state: { kind: 'category', category: 'completed' } }],
      comment: null,
      until: null
    })
  })

  it('never offers the task itself', () => {
    const h = setup()
    fireEvent.change(h.search, { target: { value: 'me' } })
    expect(screen.queryAllByTestId('blocked-result').map((r) => r.textContent)).toEqual([])
  })

  it('a note and when to look again; Enter in the note marks it blocked', () => {
    const h = setup()
    fireEvent.change(screen.getByTestId('blocked-until'), { target: { value: 'in 2 days' } })
    const note = screen.getByTestId('blocked-comment')
    fireEvent.change(note, { target: { value: '  waiting on legal  ' } })
    fireEvent.keyDown(note, { key: 'Enter' })
    expect(h.onBlock).toHaveBeenCalledTimes(1)
    const input = h.onBlock.mock.calls[0][0]
    expect(input.comment).toBe('waiting on legal')
    expect(new Date(input.until!).getDate()).toBe(11)
  })

  it('⌘⏎ marks it blocked once, from any field', () => {
    const h = setup()
    fireEvent.keyDown(screen.getByTestId('blocked-comment'), { key: 'Enter', metaKey: true })
    expect(h.onBlock).toHaveBeenCalledTimes(1)
  })

  it('every task picked already there: refused, says why', () => {
    const h = setup()
    fireEvent.change(h.search, { target: { value: 'delta' } })
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(screen.getByTestId('blocked-hint').textContent).toBe('Delta is done already')
    expect(screen.getByTestId('blocked-submit')).toHaveProperty('disabled', true)
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(h.onBlock).not.toHaveBeenCalled()
  })

  it("the hub's refusal shows, and the dialog stays", async () => {
    const h = setup()
    h.onBlock.mockRejectedValue(new Error('A task cannot block itself.'))
    fireEvent.keyDown(h.search, { key: 'Enter' })
    await settle()
    expect(screen.getByTestId('blocked-hint').textContent).toBe('A task cannot block itself.')
    expect(h.onOpenChange).not.toHaveBeenCalled()
  })

  it('starts from the block it has; Unblock while blocked', () => {
    const h = setup({
      blocked: true,
      initial: {
        watches: [{ taskId: 'a', state: { kind: 'agent', agent: 'stopped' } }],
        comment: 'after Alpha',
        until: null
      }
    })
    expect(screen.getAllByTestId('blocked-watch')).toHaveLength(1)
    expect((screen.getByTestId('blocked-comment') as HTMLTextAreaElement).value).toBe('after Alpha')
    fireEvent.click(screen.getByTestId('blocked-unblock'))
    expect(h.onUnblock).toHaveBeenCalled()
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('no Unblock while not blocked', () => {
    setup()
    expect(screen.queryByTestId('blocked-unblock')).toBeNull()
  })
})
