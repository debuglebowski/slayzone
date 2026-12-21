// @vitest-environment jsdom
/**
 * Settings › Needs you: the user's Needs you rules (one per-user setting), edited with
 * the rules' condition editor, saved at once; Reset to default saves the default rules;
 * beside them how many tasks stand in Needs you now, by the rules as they are edited.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import {
  defaultNeedsYouRules,
  parseNeedsYouRules,
  type NeedsYouRules
} from '@slayzone/task-contracts'

globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => null
}))

const { NeedsYouSettingsPage } = await import('./NeedsYouSettingsPage')
const { ViewBoardContext } = await import('../views/ViewContext')
const { useTerminalStateStore } = await import('@slayzone/terminal')

const row = (id: string, status: string) => ({
  id,
  title: `Task ${id}`,
  project_id: 'p1',
  status,
  priority: 3,
  parent_id: null,
  archived_at: null,
  snoozed_until: null,
  is_blocked: false
})

/** t1 in progress and t2 in Todo, both stopped; t3 in review, its agent working. */
const board = {
  projects: [{ id: 'p1', name: 'Alpha', color: '#f00' }],
  tasks: [row('t1', 'in_progress'), row('t2', 'todo'), row('t3', 'review')]
}

const agentState = (taskId: string, state: string): void =>
  act(() =>
    useTerminalStateStore.setState((s) => ({
      byId: { ...s.byId, [`${taskId}:${taskId}`]: state as never }
    }))
  )

let stored: string | null = null
const saved: NeedsYouRules[] = []

function show(opts: { withBoard?: boolean } = {}) {
  const t = createTrpcTest({
    procedures: {
      'settings.get': ({ key }: { key: string }) => (key === 'needs_you_rules' ? stored : null),
      'settings.set': ({ key, value }: { key: string; value: string }) => {
        if (key === 'needs_you_rules') {
          stored = value
          saved.push(JSON.parse(value) as NeedsYouRules)
        }
      }
    }
  })
  const page = <NeedsYouSettingsPage />
  render(
    opts.withBoard === false ? (
      page
    ) : (
      <ViewBoardContext value={board as never}>{page}</ViewBoardContext>
    ),
    { wrapper: t.wrapper }
  )
}

const fields = () => screen.getAllByTestId('condition').map((c) => c.getAttribute('data-field'))
const count = () => screen.getByTestId('needs-you-settings-count').textContent
const chip = (field: string) =>
  screen.getAllByTestId('condition').find((c) => c.getAttribute('data-field') === field)!

afterEach(() => {
  cleanup()
  stored = null
  saved.length = 0
  useTerminalStateStore.setState({ byId: {} })
})

describe('NeedsYouSettingsPage', () => {
  it('unset: shows the default rules, reset off, and how many tasks match now', async () => {
    agentState('t1', 'idle')
    agentState('t2', 'idle')
    agentState('t3', 'running')
    show()
    expect(
      screen.getByText(/A task needs you when it matches these rules and its agent isn't working/)
    ).toBeTruthy()
    await waitFor(() => expect(fields()).toEqual(['column', 'asks']))
    expect(chip('column').textContent).toContain('Started')
    expect(chip('asks').textContent).toContain('An agent asks you')
    // Only t1: started and stopped. t2 is in Todo, t3's agent works.
    expect(count()).toBe('1 task matches now')
    expect((screen.getByTestId('needs-you-settings-reset') as HTMLButtonElement).disabled).toBe(
      true
    )
    // Live: t3's agent stops in Review (a started column).
    agentState('t3', 'idle')
    expect(count()).toBe('2 tasks match now')
  })

  it('shows the saved rules', async () => {
    stored = JSON.stringify({
      op: 'and',
      items: [
        { field: 'column', op: 'is', values: ['started', 'unstarted'] },
        { field: 'subtask', op: 'not', values: [] }
      ]
    })
    show()
    await waitFor(() => expect(fields()).toEqual(['column', 'subtask']))
    expect(chip('subtask').textContent).toContain('Is not a sub-task')
    expect(chip('column').textContent).toContain('is any of')
  })

  it('removing a condition saves the rest; the count follows', async () => {
    agentState('t1', 'idle')
    agentState('t2', 'idle')
    agentState('t3', 'running')
    show()
    await waitFor(() => expect(fields()).toEqual(['column', 'asks']))
    expect(count()).toBe('1 task matches now')
    fireEvent.click(within(chip('column')).getByRole('button', { name: 'Remove condition' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toEqual({ op: 'or', items: [{ field: 'asks', op: 'is', values: [] }] })
    expect(fields()).toEqual(['asks'])
    // Stopped agents count only while an agent asks now: none does.
    expect(count()).toBe('0 tasks match now')
    expect((screen.getByTestId('needs-you-settings-reset') as HTMLButtonElement).disabled).toBe(
      false
    )
  })

  it('no rules: every stopped task can need you', async () => {
    agentState('t1', 'idle')
    agentState('t2', 'idle')
    agentState('t3', 'running')
    stored = JSON.stringify({ op: 'and', items: [] })
    show()
    await waitFor(() => expect(screen.getByTestId('conditions-empty')).toBeTruthy())
    expect(count()).toBe('2 tasks match now')
  })

  it('Reset to default saves the default rules', async () => {
    stored = JSON.stringify({
      op: 'and',
      items: [{ field: 'orchestrated', op: 'not', values: [] }]
    })
    show()
    await waitFor(() => expect(fields()).toEqual(['orchestrated']))
    fireEvent.click(screen.getByTestId('needs-you-settings-reset'))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(parseNeedsYouRules(saved[0])).toEqual(parseNeedsYouRules(defaultNeedsYouRules()))
    expect(fields()).toEqual(['column', 'asks'])
  })

  it('without a board: the rules, no count', async () => {
    show({ withBoard: false })
    await waitFor(() => expect(fields()).toEqual(['column', 'asks']))
    expect(screen.queryByTestId('needs-you-settings-count')).toBeNull()
  })
})
