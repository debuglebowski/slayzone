// @vitest-environment jsdom
/**
 * The Blocked dialog: a Task tab (blocked on tasks, each until a state; at least one) or
 * a Reason tab (blocked by hand; the reason optional), and "at the latest" in both.
 * Enter on an empty search or in the reason, or ⌘⏎ anywhere, marks it blocked. Clock
 * pinned to Wed 2026-12-09 11:30.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BlockedDialog, type BlockedInput } from './BlockedDialog'

const board = {
  tasks: [
    { id: 'me', title: 'Me', status: 'todo', project_id: 'p' },
    {
      id: 'd',
      title: 'Delta',
      status: 'done',
      project_id: 'p',
      updated_at: '2026-12-09T10:00:00Z'
    },
    {
      id: 'a',
      title: 'Alpha',
      status: 'in_progress',
      project_id: 'p',
      updated_at: '2026-12-01T10:00:00Z'
    },
    { id: 'b', title: 'Beta', status: 'todo', project_id: 'p', updated_at: '2026-12-08T10:00:00Z' }
  ],
  projects: [{ id: 'p', name: 'Web', color: '#ef4444', columns_config: null }]
}
vi.mock('./useBoardTasks', () => ({ useBoardTasksAndProjects: () => board }))

const NOW = new Date(2026, 11, 9, 11, 30)
const NONE: BlockedInput = { watches: [], match: 'all', comment: null, until: null }

function setup(props: Partial<React.ComponentProps<typeof BlockedDialog>> = {}) {
  const h = {
    onBlock: vi.fn<(input: BlockedInput) => Promise<void>>().mockResolvedValue(undefined),
    onUnblock: vi.fn(),
    onOpenChange: vi.fn()
  }
  render(
    <BlockedDialog open taskId="me" title="Me" blocked={false} initial={NONE} {...h} {...props} />
  )
  return { ...h, search: screen.queryByTestId('blocked-search') as HTMLElement }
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
  const ALPHA = [{ taskId: 'a', state: { kind: 'category', category: 'completed' } }]
  const pick = (search: HTMLElement, q: string) => {
    fireEvent.change(search, { target: { value: q } })
    fireEvent.keyDown(search, { key: 'Enter' })
  }
  const toReason = () => fireEvent.click(screen.getByTestId('blocked-mode-reason'))

  it('opens on tasks: none picked, it cannot be blocked yet', () => {
    const h = setup()
    expect(screen.getByTestId('blocked-mode-task').getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(h.onBlock).not.toHaveBeenCalled()
    expect(screen.queryByTestId('blocked-hint')).toBeNull()
    expect(screen.getByTestId('blocked-submit')).toHaveProperty('disabled', true)
  })

  it('a task picked: blocked on it until it is done, then closes', async () => {
    const h = setup()
    pick(h.search, 'alp')
    expect(screen.getAllByTestId('blocked-watch')).toHaveLength(1)
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(h.onBlock).toHaveBeenCalledWith({
      watches: ALPHA,
      match: 'all',
      comment: null,
      until: null
    })
    await settle()
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('on tasks with a fallback: back at the latest then', () => {
    const h = setup()
    pick(h.search, 'alp')
    fireEvent.change(screen.getByTestId('blocked-until'), { target: { value: 'in 2 days' } })
    fireEvent.keyDown(screen.getByTestId('blocked-until'), { key: 'Enter' })
    const input = h.onBlock.mock.calls[0][0]
    expect(input.watches).toEqual(ALPHA)
    expect(new Date(input.until!).getDate()).toBe(11)
  })

  it('open tasks first, most recent first; a query: titles starting with it first', () => {
    const h = setup()
    const titles = () =>
      screen
        .queryAllByTestId('blocked-result')
        .map((r) => r.querySelector('[data-part="title"]')?.textContent)
    expect(titles()).toEqual(['Beta', 'Alpha', 'Delta'])
    expect(screen.getAllByTestId('blocked-result')[0].textContent).toContain('Web')
    fireEvent.change(h.search, { target: { value: 'a' } })
    expect(titles()).toEqual(['Alpha', 'Beta', 'Delta'])
  })

  it('never offers the task itself', () => {
    const h = setup()
    fireEvent.change(h.search, { target: { value: 'me' } })
    expect(screen.queryAllByTestId('blocked-result').map((r) => r.textContent)).toEqual([])
  })

  it('a reason, empty: blocked by hand', () => {
    const h = setup()
    toReason()
    expect(screen.queryByTestId('blocked-search')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('blocked-comment'), { key: 'Enter' })
    expect(h.onBlock).toHaveBeenCalledWith(NONE)
  })

  it('a reason and a fallback; tasks picked first are not sent with it', () => {
    const h = setup()
    pick(h.search, 'alp')
    toReason()
    fireEvent.change(screen.getByTestId('blocked-until'), { target: { value: 'in 2 days' } })
    const note = screen.getByTestId('blocked-comment')
    fireEvent.change(note, { target: { value: '  waiting on legal  ' } })
    fireEvent.keyDown(note, { key: 'Enter' })
    expect(h.onBlock).toHaveBeenCalledTimes(1)
    const input = h.onBlock.mock.calls[0][0]
    expect(input.watches).toEqual([])
    expect(input.comment).toBe('waiting on legal')
    expect(new Date(input.until!).getDate()).toBe(11)
  })

  it('back to tasks keeps what was picked; the reason is not sent with them', () => {
    const h = setup()
    pick(h.search, 'alp')
    toReason()
    fireEvent.change(screen.getByTestId('blocked-comment'), { target: { value: 'legal' } })
    fireEvent.click(screen.getByTestId('blocked-mode-task'))
    expect(screen.getAllByTestId('blocked-watch')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('blocked-submit'))
    expect(h.onBlock).toHaveBeenCalledWith({
      watches: ALPHA,
      match: 'all',
      comment: null,
      until: null
    })
  })

  it('⌘1 / ⌘2 pick the tab, each focusing its field', () => {
    const h = setup()
    fireEvent.keyDown(h.search, { key: '2', code: 'Digit2', metaKey: true })
    expect(screen.getByTestId('blocked-mode-reason').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByTestId('blocked-comment'))
    fireEvent.keyDown(screen.getByTestId('blocked-comment'), {
      key: '1',
      code: 'Digit1',
      metaKey: true
    })
    expect(screen.getByTestId('blocked-mode-task').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByTestId('blocked-search'))
  })

  it('Tab / ⇧Tab jump between the choice and "at the latest"', () => {
    const h = setup()
    const until = screen.getByTestId('blocked-until')
    fireEvent.keyDown(h.search, { key: 'Tab' })
    expect(document.activeElement).toBe(until)
    fireEvent.keyDown(until, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(h.search)
    toReason()
    const reason = screen.getByTestId('blocked-comment')
    reason.focus()
    fireEvent.keyDown(reason, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByTestId('blocked-until'))
    fireEvent.keyDown(screen.getByTestId('blocked-until'), { key: 'Tab' })
    expect(document.activeElement).toBe(reason)
    expect(screen.getByTestId('blocked-mode-reason').getAttribute('aria-checked')).toBe('true')
  })

  it('a preset sets "at the latest"; × clears it', () => {
    const h = setup()
    toReason()
    expect(screen.getByTestId('blocked-until-at').textContent).toBe('not set')
    fireEvent.click(screen.getByTestId('blocked-until-preset-next-week'))
    expect(screen.getByTestId('blocked-until-at').textContent).not.toBe('not set')
    fireEvent.click(screen.getByTestId('blocked-until-clear'))
    expect(screen.getByTestId('blocked-until-at').textContent).toBe('not set')
    fireEvent.click(screen.getByTestId('blocked-until-preset-next-week'))
    fireEvent.click(screen.getByTestId('blocked-submit'))
    // Mon 2026-12-14, the snooze's wake hour.
    expect(new Date(h.onBlock.mock.calls[0][0].until!).getDate()).toBe(14)
  })

  it('a typed time shows when it means, in English or Swedish', () => {
    const h = setup()
    toReason()
    const until = screen.getByTestId('blocked-until')
    fireEvent.change(until, { target: { value: 'imorgon kl 14' } })
    expect(screen.getByTestId('blocked-until-at').textContent).toMatch(/^Thu, (14:00|2:00\sPM)$/)
    expect(screen.queryByTestId('blocked-hint')).toBeNull()
    fireEvent.change(screen.getByTestId('blocked-comment'), { target: { value: 'legal' } })
    fireEvent.click(screen.getByTestId('blocked-submit'))
    expect(new Date(h.onBlock.mock.calls[0][0].until!)).toEqual(new Date(2026, 11, 10, 14))
  })

  it('a typed time that is no time, or gone, says which', () => {
    setup()
    toReason()
    const until = screen.getByTestId('blocked-until')
    fireEvent.change(until, { target: { value: 'banana' } })
    expect(screen.getByTestId('blocked-hint').textContent).toBe('no time in “banana”')
    fireEvent.change(until, { target: { value: 'yesterday' } })
    expect(screen.getByTestId('blocked-hint').textContent).toBe('that time has passed')
    expect(screen.getByTestId('blocked-submit').hasAttribute('disabled')).toBe(true)
  })

  it('its current time can be cleared', () => {
    const h = setup({
      blocked: true,
      initial: { watches: [], match: 'all', comment: null, until: '2026-12-11T09:00:00.000Z' }
    })
    fireEvent.click(screen.getByTestId('blocked-until-clear'))
    fireEvent.click(screen.getByTestId('blocked-submit'))
    expect(h.onBlock).toHaveBeenCalledWith(NONE)
  })

  it('⌘⏎ marks it blocked once, from any field', () => {
    const h = setup()
    toReason()
    fireEvent.keyDown(screen.getByTestId('blocked-comment'), { key: 'Enter', metaKey: true })
    expect(h.onBlock).toHaveBeenCalledTimes(1)
  })

  it('every task picked already there: refused, says why', () => {
    const h = setup()
    pick(h.search, 'delta')
    expect(screen.getByTestId('blocked-hint').textContent).toBe('Delta is done already')
    expect(screen.getByTestId('blocked-submit')).toHaveProperty('disabled', true)
    fireEvent.keyDown(h.search, { key: 'Enter' })
    expect(h.onBlock).not.toHaveBeenCalled()
  })

  it('two tasks or more: all of them or the first one there (a hub that has it)', () => {
    const h = setup({ offerMatch: true })
    pick(h.search, 'alp')
    expect(screen.queryByTestId('blocked-match-any')).toBeNull()
    pick(h.search, 'bet')
    fireEvent.click(screen.getByTestId('blocked-match-any'))
    fireEvent.click(screen.getByTestId('blocked-submit'))
    expect(h.onBlock.mock.calls[0][0]).toMatchObject({ match: 'any' })
  })

  it('no choice on a hub without it', () => {
    const h = setup()
    pick(h.search, 'alp')
    pick(h.search, 'bet')
    expect(screen.queryByTestId('blocked-match-any')).toBeNull()
  })

  it('the first one there, one there already: refused, says why', () => {
    const h = setup({ offerMatch: true })
    pick(h.search, 'alp')
    pick(h.search, 'delta')
    fireEvent.click(screen.getByTestId('blocked-match-any'))
    expect(screen.getByTestId('blocked-hint').textContent).toBe('Delta is done already')
    expect(screen.getByTestId('blocked-submit')).toHaveProperty('disabled', true)
  })

  it("the hub's refusal shows, and the dialog stays", async () => {
    const h = setup()
    h.onBlock.mockRejectedValue(new Error('A task cannot block itself.'))
    pick(h.search, 'alp')
    fireEvent.keyDown(h.search, { key: 'Enter' })
    await settle()
    expect(screen.getByTestId('blocked-hint').textContent).toBe('A task cannot block itself.')
    expect(h.onOpenChange).not.toHaveBeenCalled()
  })

  it('blocked on tasks: opens on them; Unblock', () => {
    const h = setup({
      blocked: true,
      initial: {
        watches: [{ taskId: 'a', state: { kind: 'agent', agent: 'stopped' } }],
        match: 'all',
        comment: null,
        until: null
      }
    })
    expect(screen.getAllByTestId('blocked-watch')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('blocked-unblock'))
    expect(h.onUnblock).toHaveBeenCalled()
    expect(h.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('blocked by hand: opens on its reason and its time', () => {
    render(
      <BlockedDialog
        open
        taskId="me"
        title="Me"
        blocked
        initial={{
          watches: [],
          match: 'all',
          comment: 'after legal',
          until: '2026-12-11T09:00:00.000Z'
        }}
        onBlock={vi.fn()}
        onUnblock={vi.fn()}
        onOpenChange={vi.fn()}
      />
    )
    expect(screen.getByTestId('blocked-mode-reason').getAttribute('aria-checked')).toBe('true')
    expect((screen.getByTestId('blocked-comment') as HTMLTextAreaElement).value).toBe('after legal')
    expect(screen.getByTestId('blocked-until-at').textContent).not.toBe('not set')
  })

  it('no Unblock while not blocked', () => {
    setup()
    expect(screen.queryByTestId('blocked-unblock')).toBeNull()
  })
})
