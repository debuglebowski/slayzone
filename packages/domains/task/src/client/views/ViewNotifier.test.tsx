// @vitest-environment jsdom
/**
 * Notify me: what is there on the first read is history; each new report notifies at
 * most once, through a view that wants it (Everything); a task entering Needs you
 * (the default Needs you rules: a started task whose agent stopped) notifies through a
 * Needs you view; what people write and what is on
 * screen stay quiet.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'

vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => null
}))

const { ViewNotifier } = await import('./ViewNotifier')
const { defaultViews, useTabStore } = await import('@slayzone/tabs-state')
const { useTerminalStateStore } = await import('@slayzone/terminal')

type Author = { type: string; id: string | null }
const agent: Author = { type: 'agent', id: 'claude-code' }
let clock = 0
const at = (): string => new Date(Date.UTC(2026, 11, 1, 10, 0, clock++)).toISOString()

const report = (id: string, taskId: string, type: string, text: string, author = agent) => ({
  id,
  taskId,
  type,
  text,
  ref: null,
  item: null,
  payload: null,
  author,
  createdAt: at(),
  taskTitle: `Task ${taskId}`,
  projectId: 'p1'
})

const shown: { title: string; body?: string }[] = []
class FakeNotification {
  onclick: (() => void) | null = null
  constructor(title: string, opts?: { body?: string }) {
    shown.push({ title, body: opts?.body })
  }
}

const row = (id: string) => ({
  id,
  title: `Task ${id}`,
  project_id: 'p1',
  status: 'in_progress',
  priority: 3,
  parent_id: null,
  archived_at: null,
  needs_attention: true,
  snoozed_until: null,
  is_blocked: false
})
const board = { tasks: [row('t1'), row('t2')] }

const agentState = (taskId: string, state: string): void =>
  act(() =>
    useTerminalStateStore.setState((s) => ({
      byId: { ...s.byId, [`${taskId}:${taskId}`]: state as never }
    }))
  )

function setup() {
  const recent: ReturnType<typeof report>[] = [report('old-note', 't1', 'note', 'Old note')]
  const t = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      // No Needs you rules saved: the default ones.
      'settings.get': () => null,
      'reports.recent': () => [...recent].reverse()
    }
  })
  render(<ViewNotifier board={board} />, { wrapper: t.wrapper })
  const refetch = () => act(() => t.queryClient.invalidateQueries())
  return { recent, refetch }
}

const settle = () => new Promise((r) => setTimeout(r, 50))

beforeEach(() => {
  shown.length = 0
  vi.stubGlobal('Notification', FakeNotification)
  useTerminalStateStore.setState({ byId: {}, waitingById: {} })
  useTabStore.setState({
    ...useTabStore.getInitialState(),
    views: defaultViews(),
    tabs: [{ type: 'home' }],
    activeTabIndex: 0
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('a task whose agent finishes its turn enters Needs you: notified once', async () => {
  agentState('t2', 'running')
  setup()
  await settle()
  expect(shown).toEqual([])
  agentState('t2', 'idle')
  await waitFor(() => expect(shown).toEqual([{ title: 'Task t2', body: 'Finished its turn' }]))
  agentState('t2', 'error')
  await settle()
  expect(shown).toHaveLength(1)
})

it('already in Needs you, or its agent not known yet, is no entry', async () => {
  agentState('t1', 'idle')
  setup()
  await settle()
  // Its agent appears already stopped (the app starting): nothing.
  agentState('t2', 'idle')
  await settle()
  expect(shown).toEqual([])
})

it('Needs you views do not notify of reports; Everything does', async () => {
  const { recent, refetch } = setup()
  await settle()
  recent.push(report('n1', 't1', 'reply', 'Halfway'))
  await refetch()
  await settle()
  expect(shown).toEqual([])

  // A view of everything: the next report notifies (the first read of recent reports,
  // when it starts being read, is history too).
  act(() => useTabStore.getState().updateView('view-overview', { notify: 'all' }))
  await settle()
  recent.push(report('n2', 't1', 'reply', 'Tests pass'))
  await refetch()
  await waitFor(() => expect(shown).toEqual([{ title: 'Task t1', body: 'Tests pass' }]))
})

it('what people write, and the task on screen, stay quiet', async () => {
  useTabStore.getState().updateView('view-overview', { notify: 'all' })
  agentState('t1', 'running')
  agentState('t2', 'running')
  const { recent, refetch } = setup()
  await settle()
  recent.push(report('mine', 't1', 'note', 'Yes', { type: 'user', id: 'u1' }))
  await refetch()
  await settle()
  expect(shown).toEqual([])

  // Looking at t2 in a focused window: its stop doesn't notify.
  useTabStore.setState({
    tabs: [{ type: 'home' }, { type: 'task', taskId: 't2', title: 'Task t2' }],
    activeTabIndex: 1
  })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  agentState('t2', 'idle')
  await settle()
  expect(shown).toEqual([])
  // Another task's does.
  agentState('t1', 'idle')
  await waitFor(() => expect(shown).toEqual([{ title: 'Task t1', body: 'Finished its turn' }]))
})

it('nothing notifies when no view does', async () => {
  for (const v of defaultViews()) useTabStore.getState().updateView(v.id, { notify: 'off' })
  agentState('t2', 'running')
  const { recent, refetch } = setup()
  await settle()
  agentState('t2', 'idle')
  recent.push(report('quiet', 't2', 'reply', 'Done'))
  await refetch()
  await settle()
  expect(shown).toEqual([])
})
