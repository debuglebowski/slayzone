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

const { SlayModeQueuePanel } = await import('./SlayModeQueuePanel')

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

function renderPanel(props: Partial<Parameters<typeof SlayModeQueuePanel>[0]>): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SlayModeQueuePanel
          queue={[]}
          working={[]}
          leftOut={[]}
          onLeaveOut={() => undefined}
          projects={[]}
          currentId={null}
          onPick={() => undefined}
          {...props}
        />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

describe('SlayModeQueuePanel', () => {
  it('its header is the space menu in a space, else "Queue"; no order button', () => {
    renderPanel({})
    expect(screen.getByText('Queue')).toBeTruthy()
    expect(screen.queryByTestId('slay-mode-queue-order')).toBeNull()
    cleanup()
    renderPanel({ spaceMenu: <button type="button">Today</button> })
    expect(screen.getByRole('button', { name: 'Today' })).toBeTruthy()
    expect(screen.queryByText('Queue')).toBeNull()
  })

  it('only waiting rows select, and right-click uses the selected group or just its own row', async () => {
    const onPick = vi.fn()
    const selection = {
      selected: new Set(['a', 'b']),
      toggle: vi.fn(),
      openPicker: vi.fn(),
      clear: vi.fn(),
      run: vi.fn(),
      busy: false
    }
    renderPanel({
      queue: ['a', 'b', 'c'].map((id) => ({ task: task(id, id), since: null, reason: 'finished' })),
      working: [task('d', 'd')],
      currentId: 'a',
      onPick,
      selection
    })
    const row = (id: string) => screen.getByTestId(`slay-mode-queue-row-${id}`)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(row('a').getAttribute('aria-current')).toBe('true')
    for (const id of ['a', 'b']) {
      expect(row(id).getAttribute('aria-pressed')).toBe('true')
      expect(row(id).classList.contains('bg-primary/15')).toBe(true)
    }
    expect(row('c').getAttribute('aria-pressed')).toBe('false')
    expect(row('d').hasAttribute('aria-pressed')).toBe(false)
    fireEvent.click(row('a'), { ctrlKey: true })
    expect(selection.toggle).toHaveBeenCalledWith('a', false)
    fireEvent.click(row('b'), { metaKey: true })
    expect(selection.toggle).toHaveBeenLastCalledWith('b', false)
    fireEvent.click(row('c'), { shiftKey: true })
    expect(selection.toggle).toHaveBeenLastCalledWith('c', true)
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.contextMenu(row('b'))
    expect(await screen.findByText('Block 2 tasks…')).toBeTruthy()
    expect(screen.getByText('Mark 2 tasks done')).toBeTruthy()
    fireEvent.click(screen.getByText('Snooze 2 tasks…'))
    expect(selection.run).toHaveBeenCalledWith('snooze', 'b')
    fireEvent.contextMenu(row('c'))
    fireEvent.click(await screen.findByText('Snooze…'))
    expect(selection.run).toHaveBeenLastCalledWith('snooze', 'c')
    fireEvent.click(row('d'))
    expect(onPick).toHaveBeenCalledWith('d')
  })

  it('no Snoozed or Blocked group without such tasks', () => {
    renderPanel({})
    expect(screen.queryByTestId('slay-mode-queue-snoozed')).toBeNull()
    expect(screen.queryByTestId('slay-mode-queue-blocked')).toBeNull()
  })

  it('Snoozed: each task with its time left', () => {
    const timed = task('s1', 'Timed', { snoozed_until: inHours(3) })
    renderPanel({ snoozed: [timed], tasks: [timed] })
    const group = screen.getByTestId('slay-mode-queue-snoozed')
    fireEvent.click(within(group).getByText(/Snoozed · 1/i))
    const [first] = within(group).getAllByTestId('slay-mode-queue-row-wait')
    expect(first.textContent).toMatch(/^[23]h$/)
    expect(first.getAttribute('aria-label')).toMatch(/^Snoozed until /)
  })

  it('Blocked: by hand with its note; on tasks, naming them', async () => {
    const alpha = task('a', 'Alpha')
    const byHand = task('b1', 'By hand', { is_blocked: true, blocked_comment: 'design review' })
    const onTask = task('b2', 'On a task')
    waitsOf.b2 = [
      { blockerTaskId: 'a', state: { kind: 'category', category: 'completed' }, metAt: null }
    ]
    renderPanel({ blocked: [byHand, onTask], tasks: [alpha, byHand, onTask] })
    const group = screen.getByTestId('slay-mode-queue-blocked')
    fireEvent.click(within(group).getByText(/Blocked · 2/i))
    expect(within(group).getByText(/Blocked · 2/i)).toBeTruthy()
    const row = (id: string) =>
      within(screen.getByTestId(`slay-mode-queue-row-${id}`)).getByTestId(
        'slay-mode-queue-row-wait'
      )
    expect(row('b1').getAttribute('aria-label')).toBe('Blocked — design review')
    expect(await screen.findByLabelText('Blocked until Alpha is done')).toBeTruthy()
  })

  it('Snoozed and Blocked start folded; a click unfolds', () => {
    renderPanel({
      snoozed: [task('s1', 'Timed', { snoozed_until: inHours(1) })],
      blocked: [task('b1', 'By hand', { is_blocked: true })]
    })
    expect(screen.queryByTestId('slay-mode-queue-row-s1')).toBeNull()
    expect(screen.queryByTestId('slay-mode-queue-row-b1')).toBeNull()
    fireEvent.click(screen.getByText(/Snoozed · 1/i))
    expect(screen.getByTestId('slay-mode-queue-row-s1')).toBeTruthy()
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
    fireEvent.contextMenu(screen.getByTestId('slay-mode-queue-row-s1'))
    fireEvent.click(await screen.findByTestId('slay-mode-queue-row-unsnooze'))
    expect(onWake).toHaveBeenLastCalledWith('s1', 'unsnooze')
    fireEvent.contextMenu(screen.getByTestId('slay-mode-queue-row-b1'))
    fireEvent.click(await screen.findByTestId('slay-mode-queue-row-unblock'))
    expect(onWake).toHaveBeenLastCalledWith('b1', 'unblock')
  })
})
