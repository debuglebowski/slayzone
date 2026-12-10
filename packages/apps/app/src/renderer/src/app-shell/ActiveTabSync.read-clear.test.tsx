// @vitest-environment jsdom
// Opening a task clears its unread flag (the unread dot only; the task's group is
// left alone — Acknowledge moves it out of Needs you) on the hub that OWNS the task.
// A task on a federated (remote) hub must not have its clear sent to the default
// hub — that write no-ops there and the dot never goes away.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'

const defaultMutate = vi.fn(async () => undefined)
const remoteMutate = vi.fn(async () => undefined)
const defaultClient = {
  task: { update: { mutate: defaultMutate } },
  app: {
    taskWindows: { setPrimaryActive: { mutate: vi.fn(async () => undefined) } }
  }
}
const remoteClient = { task: { update: { mutate: remoteMutate } } }

vi.mock('../trpc', () => ({
  useTRPCClient: () => defaultClient,
  getClientForHub: (hubId: string | undefined, fallback: unknown) =>
    hubId === 'hub-remote' ? remoteClient : fallback
}))
vi.mock('@/hooks/useDiagnosticsSync', () => ({
  useDiagnosticsSync: () => undefined
}))
vi.mock('@/hooks/useTabLifecycle', () => ({
  useTabPageViews: () => undefined
}))

const { useTabStore, noteMarkedUnread } = await import('@slayzone/tabs-state')
const { useHubOwnershipStore } = await import('@slayzone/transport/client')
const { ActiveTabSync } = await import('./ActiveTabSync')

function view(taskId: string, unread: boolean, active = true) {
  const tabs = [{ type: 'home' }, { type: 'task', taskId, title: 't' }] as never
  useTabStore.setState({ activeTabIndex: active ? 1 : 0 })
  const task = { id: taskId, needs_attention: unread, project_id: 'p1' } as Task
  return (
    <ActiveTabSync
      tabs={tabs}
      tasksMap={new Map([[taskId, task]])}
      selectedProjectId="p1"
      activeView="tabs"
      projects={[]}
      taskCount={1}
      displayTaskCount={1}
      selectedProjectPathMissing={null}
    />
  )
}

function renderFor(taskId: string): void {
  render(view(taskId, true))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ActiveTabSync read-clear', () => {
  it('clears a remote-hub task on its own hub', () => {
    useHubOwnershipStore.getState().noteTaskHub('t-remote', 'hub-remote')
    renderFor('t-remote')
    expect(remoteMutate).toHaveBeenCalledWith({
      id: 't-remote',
      needsAttention: false
    })
    expect(defaultMutate).not.toHaveBeenCalled()
  })

  it('clears a default-hub task on the default hub', () => {
    renderFor('t-local')
    expect(defaultMutate).toHaveBeenCalledWith({
      id: 't-local',
      needsAttention: false
    })
    expect(remoteMutate).not.toHaveBeenCalled()
  })

  it('clears an unread that rises while the task is open (agent finished on screen)', () => {
    const r = render(view('t-open', false))
    expect(defaultMutate).not.toHaveBeenCalled()
    r.rerender(view('t-open', true))
    expect(defaultMutate).toHaveBeenCalledWith({ id: 't-open', needsAttention: false })
  })

  it('clears every later rise while the task stays open', () => {
    const r = render(view('t-again', false))
    r.rerender(view('t-again', true))
    r.rerender(view('t-again', false))
    r.rerender(view('t-again', true))
    expect(defaultMutate).toHaveBeenCalledTimes(2)
  })

  it("keeps the user's own Mark as unread on the open task", () => {
    const r = render(view('t-mark', false))
    noteMarkedUnread('t-mark')
    r.rerender(view('t-mark', true))
    expect(defaultMutate).not.toHaveBeenCalled()
  })

  it('a mark made before opening does not shield a later agent rise', () => {
    noteMarkedUnread('t-stale')
    const r = render(view('t-stale', true))
    expect(defaultMutate).toHaveBeenCalledTimes(1) // opening clears
    r.rerender(view('t-stale', false))
    r.rerender(view('t-stale', true))
    expect(defaultMutate).toHaveBeenCalledTimes(2)
  })
})
