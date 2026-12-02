// @vitest-environment jsdom
/**
 * Notify me: what is there on the first read is history; each new report notifies at
 * most once, through a view that wants it; what people write and what is on screen
 * stay quiet.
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

type Author = { type: string; id: string | null }
const agent: Author = { type: 'agent', id: 'claude-code' }
let clock = 0
const at = (): string => new Date(Date.UTC(2026, 11, 1, 10, 0, clock++)).toISOString()

const askRow = (id: string, taskId: string, question: string, author = agent) => ({
  id,
  taskId,
  question,
  context: null,
  options: [],
  artifacts: [],
  author,
  createdAt: at(),
  answer: null,
  forwardedAt: null,
  source: null,
  handedTo: null,
  taskTitle: `Task ${taskId}`,
  projectId: 'p1'
})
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

const board = {
  tasks: [
    { id: 't1', project_id: 'p1', status: 'todo', archived_at: null },
    { id: 't2', project_id: 'p1', status: 'todo', archived_at: null }
  ]
}

function setup() {
  const asks: ReturnType<typeof askRow>[] = [askRow('old-ask', 't1', 'Old question?')]
  const recent: ReturnType<typeof report>[] = [report('old-note', 't1', 'note', 'Old note')]
  const t = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-reports'] }),
      'reports.asks': () => [...asks],
      'reports.recent': () => [...recent].reverse()
    }
  })
  render(<ViewNotifier board={board} />, { wrapper: t.wrapper })
  const refetch = () => act(() => t.queryClient.invalidateQueries())
  return { asks, recent, refetch }
}

beforeEach(() => {
  shown.length = 0
  vi.stubGlobal('Notification', FakeNotification)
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

it('what is there on the first read is history; a new ask notifies once', async () => {
  const { asks, refetch } = setup()
  await new Promise((r) => setTimeout(r, 50))
  expect(shown).toEqual([])
  asks.push(askRow('new-ask', 't2', 'Ship it?'))
  await refetch()
  await waitFor(() => expect(shown).toEqual([{ title: 'Task t2', body: 'Asks: Ship it?' }]))
  await refetch()
  await new Promise((r) => setTimeout(r, 50))
  expect(shown).toHaveLength(1)
})

it('New questions ignore notes; Everything takes them', async () => {
  const { recent, refetch } = setup()
  await new Promise((r) => setTimeout(r, 50))
  recent.push(report('n1', 't1', 'note', 'Halfway'))
  await refetch()
  await new Promise((r) => setTimeout(r, 50))
  expect(shown).toEqual([])

  // A view of everything: the next note notifies (the first read of recent reports,
  // when it starts being read, is history too).
  act(() => useTabStore.getState().updateView('view-overview', { notify: 'all' }))
  await new Promise((r) => setTimeout(r, 50))
  recent.push(report('n2', 't1', 'note', 'Tests pass'))
  await refetch()
  await waitFor(() => expect(shown).toEqual([{ title: 'Task t1', body: 'Tests pass' }]))
})

it('what people write, and the task on screen, stay quiet', async () => {
  useTabStore.getState().updateView('view-overview', { notify: 'all' })
  const { asks, recent, refetch } = setup()
  await new Promise((r) => setTimeout(r, 50))
  recent.push(report('answer', 't1', 'answer', 'Yes', { type: 'user', id: 'u1' }))
  await refetch()
  await new Promise((r) => setTimeout(r, 50))
  expect(shown).toEqual([])

  // Looking at t2 in a focused window: its new ask doesn't notify.
  useTabStore.setState({
    tabs: [{ type: 'home' }, { type: 'task', taskId: 't2', title: 'Task t2' }],
    activeTabIndex: 1
  })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  asks.push(askRow('seen-ask', 't2', 'Seen?'))
  await refetch()
  await new Promise((r) => setTimeout(r, 50))
  expect(shown).toEqual([])
  // Another task's ask does.
  asks.push(askRow('other-ask', 't1', 'Other?'))
  await refetch()
  await waitFor(() => expect(shown).toEqual([{ title: 'Task t1', body: 'Asks: Other?' }]))
})

it('nothing notifies when no view does', async () => {
  for (const v of defaultViews()) useTabStore.getState().updateView(v.id, { notify: 'off' })
  const { asks, refetch } = setup()
  await new Promise((r) => setTimeout(r, 50))
  asks.push(askRow('quiet', 't2', 'Anyone?'))
  await refetch()
  await new Promise((r) => setTimeout(r, 50))
  expect(shown).toEqual([])
})
