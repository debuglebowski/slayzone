// @vitest-environment jsdom
// Pins the Queue panel's Snoozed and Blocked groups: out of the queue, each task with
// what it waits for — the time left (or how many cleared) and the sentence on hover.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@slayzone/ui'
import type { BlockerWait, Task } from '@slayzone/task-contracts'

globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

const waitsOf: Record<string, BlockerWait[]> = {}
vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HubScope: ({ children }: { children: ReactNode }) => children,
  useHubId: () => 'local',
  useHubOwnershipStore: (pick: (s: { hubIdByTask: Map<string, string> }) => unknown) =>
    pick({ hubIdByTask: new Map() })
}))
vi.mock('../useHubHasFeature', () => ({ useHubHasFeature: () => true }))
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    task: {
      getBlockerWaits: {
        queryOptions: ({ taskId }: { taskId: string }) => ({
          queryKey: ['getBlockerWaits', taskId],
          queryFn: async () => waitsOf[taskId] ?? []
        })
      }
    }
  })
}))

const { SuperSlayQueuePanel } = await import('./SuperSlayQueuePanel')

afterEach(cleanup)

const task = (id: string, title: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    title,
    project_id: 'p1',
    is_blocked: false,
    blocked_comment: null,
    snoozed_until: null,
    ...over
  }) as Task

const inHours = (h: number): string => new Date(Date.now() + h * 3_600_000).toISOString()

function renderPanel(props: Partial<Parameters<typeof SuperSlayQueuePanel>[0]>): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SuperSlayQueuePanel
          queue={[]}
          working={[]}
          leftOut={[]}
          onLeaveOut={() => undefined}
          projects={[]}
          currentId={null}
          order="oldest"
          onOrder={() => undefined}
          onPick={() => undefined}
          {...props}
        />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

describe('SuperSlayQueuePanel', () => {
  it('no Snoozed or Blocked group without such tasks', () => {
    renderPanel({})
    expect(screen.queryByTestId('superslay-queue-snoozed')).toBeNull()
    expect(screen.queryByTestId('superslay-queue-blocked')).toBeNull()
  })

  it('Snoozed: each task with its time left, or what it waits on', () => {
    const alpha = task('a', 'Alpha')
    const timed = task('s1', 'Timed', { snoozed_until: inHours(3) })
    const waits = task('s2', 'Waits', {
      snooze_wake_on: {
        match: 'any',
        watches: [{ taskId: 'a', state: { kind: 'category', category: 'completed' } }]
      }
    })
    renderPanel({ snoozed: [timed, waits], tasks: [alpha, timed, waits] })
    const group = screen.getByTestId('superslay-queue-snoozed')
    fireEvent.click(within(group).getByText(/Snoozed · 2/i))
    expect(within(group).getByText(/Snoozed · 2/i)).toBeTruthy()
    const [first, second] = within(group).getAllByTestId('superslay-queue-row-wait')
    expect(first.textContent).toMatch(/^[23]h$/)
    expect(first.getAttribute('aria-label')).toMatch(/^Snoozed until /)
    expect(second.textContent).toBe('waiting')
    expect(second.getAttribute('aria-label')).toBe('Snoozed until Alpha is done')
  })

  it('Blocked: by hand with its note; on tasks, naming them', async () => {
    const alpha = task('a', 'Alpha')
    const byHand = task('b1', 'By hand', { is_blocked: true, blocked_comment: 'design review' })
    const onTask = task('b2', 'On a task')
    waitsOf.b2 = [
      { blockerTaskId: 'a', state: { kind: 'category', category: 'completed' }, metAt: null }
    ]
    renderPanel({ blocked: [byHand, onTask], tasks: [alpha, byHand, onTask] })
    const group = screen.getByTestId('superslay-queue-blocked')
    fireEvent.click(within(group).getByText(/Blocked · 2/i))
    expect(within(group).getByText(/Blocked · 2/i)).toBeTruthy()
    const row = (id: string) =>
      within(screen.getByTestId(`superslay-queue-row-${id}`)).getByTestId(
        'superslay-queue-row-wait'
      )
    expect(row('b1').getAttribute('aria-label')).toBe('Blocked — design review')
    expect(await screen.findByLabelText('Blocked until Alpha is done')).toBeTruthy()
  })

  it('Snoozed and Blocked start folded; a click unfolds', () => {
    renderPanel({
      snoozed: [task('s1', 'Timed', { snoozed_until: inHours(1) })],
      blocked: [task('b1', 'By hand', { is_blocked: true })]
    })
    expect(screen.queryByTestId('superslay-queue-row-s1')).toBeNull()
    expect(screen.queryByTestId('superslay-queue-row-b1')).toBeNull()
    fireEvent.click(screen.getByText(/Snoozed · 1/i))
    expect(screen.getByTestId('superslay-queue-row-s1')).toBeTruthy()
  })

  it('right-click: Unsnooze on a snoozed task, Unblock on a blocked one', async () => {
    const onWake = vi.fn()
    renderPanel({
      snoozed: [task('s1', 'Timed', { snoozed_until: inHours(1) })],
      blocked: [task('b1', 'By hand', { is_blocked: true })],
      onWake
    })
    fireEvent.click(screen.getByText(/Snoozed · 1/i))
    fireEvent.click(screen.getByText(/Blocked · 1/i))
    fireEvent.contextMenu(screen.getByTestId('superslay-queue-row-s1'))
    fireEvent.click(await screen.findByTestId('superslay-queue-row-unsnooze'))
    expect(onWake).toHaveBeenLastCalledWith('s1', 'unsnooze')
    fireEvent.contextMenu(screen.getByTestId('superslay-queue-row-b1'))
    fireEvent.click(await screen.findByTestId('superslay-queue-row-unblock'))
    expect(onWake).toHaveBeenLastCalledWith('b1', 'unblock')
  })
})
