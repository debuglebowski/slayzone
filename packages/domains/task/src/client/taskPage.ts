/**
 * Opening a task's page in one round trip (`task.openPage`, task/server/task-page.ts).
 *
 * A click (`openTaskPageEarly`) asks the task's hub for everything the page reads as it
 * mounts — the full row, the terminal tabs, the agent startup setting, and the main
 * agent's live state (its terminal's scrollback, or its chat's availability) — and
 * primes each answer under the read it replaces (`primeRead`). The loader, the tab
 * list, the agent starter and the terminal each still make their own read through
 * `readPrimedOr`: it takes the primed answer, or waits for it while the request is in
 * flight, and reads as before when there is none (an older hub, a refused section, a
 * failed request, an answer older than a few seconds).
 *
 * A hover (`prefetchTaskPage`) asks for the same minus anything live: never the
 * scrollback, which is large and stale by the click. A click after a hover sends no
 * second `openPage` — only the live read the hover left out (`pty.attach`, or
 * `pty.exists` on a direct link, or `chat.availability`).
 *
 * @module task/client/taskPage
 */
import {
  hubHasFeature,
  PRIMED_READ_TTL_MS,
  primeRead,
  type PrimedAnswer
} from '@slayzone/transport/client'
import { hasDirectPty } from '@slayzone/terminal/client'
import {
  AGENT_STARTUP_SETTING,
  COMPOSER_SUGGESTIONS_SETTING,
  isChatSupported
} from '@slayzone/terminal-contracts'
import { mainAgentSessionId, mainAgentTabId, type Task } from '@slayzone/task-contracts'
import type { TaskTrpcClient } from './trpc'

/** The hub settings a task page reads through `settings.effective` as it opens. */
export const TASK_PAGE_SETTING_KEYS = [AGENT_STARTUP_SETTING, COMPOSER_SUGGESTIONS_SETTING]

type Page = NonNullable<Awaited<ReturnType<TaskTrpcClient['task']['openPage']['query']>>>
type MainRow = Pick<Task, 'id' | 'main_agent_tab_id'>

interface PageRequest {
  /** The answer: null = no page (an older hub, a missing task, a failed request). */
  page: Promise<Page | null>
  /** The live part was asked for (a click), not just the page (a hover). */
  live: boolean
  /** While pending: never stale. Then: when it may no longer stand in for a read. */
  expiresAt: number
}

// Per hub client (one per hub, as long-lived as the app); emptied as requests age out.
const requests = new Map<object, Map<string, PageRequest>>()

function sweep(now: number): void {
  for (const [client, byTask] of requests) {
    for (const [taskId, request] of byTask) if (request.expiresAt <= now) byTask.delete(taskId)
    if (byTask.size === 0) requests.delete(client)
  }
}

function current(client: object, taskId: string): PageRequest | null {
  const request = requests.get(client)?.get(taskId)
  return request && request.expiresAt > Date.now() ? request : null
}

/**
 * The user opens the task (a click): its page and its main agent's live state, in one
 * request — or, after a hover already asked for the page, only the live read.
 * `row` (the board's card row) names the main agent's tab before the answer does.
 */
export function openTaskPageEarly(client: TaskTrpcClient, taskId: string, row?: MainRow): void {
  const earlier = current(client, taskId)
  if (earlier?.live) return
  const expected = row ?? { id: taskId, main_agent_tab_id: null }
  // The direct link carries the scrollback from the computer: not through the hub.
  const buffer = !hasDirectPty(mainAgentSessionId(expected))
  if (earlier) {
    earlier.live = true
    const live = earlier.page.then((page) => (page ? readLive(client, page, buffer) : null))
    primeLive(client, expected, buffer, live)
    return
  }
  const page = ask(client, taskId, { buffer })
  primeLive(
    client,
    expected,
    buffer,
    page.then((p) =>
      p?.main && 'value' in p.main ? { sessionId: p.main.sessionId, main: p.main.value } : null
    )
  )
}

/** The pointer rests on the task (a hover): its page, without anything live. */
export function prefetchTaskPage(client: TaskTrpcClient, taskId: string): void {
  if (current(client, taskId)) return
  ask(client, taskId, null)
}

function ask(
  client: TaskTrpcClient,
  taskId: string,
  main: { buffer: boolean } | null
): Promise<Page | null> {
  // The open's steps, beside its `sz:taskOpen:<id>:start` and the page's
  // `sz:taskDetail:<id>:mount` (TaskDetailDataLoader).
  const kind = main ? 'click' : 'hover'
  markStep(taskId, 'page:asked', kind)
  const page: Promise<Page | null> = hubHasFeature(
    client as unknown as Parameters<typeof hubHasFeature>[0],
    'task-open-page'
  )
    .then((supported) =>
      supported
        ? client.task.openPage.query({
            id: taskId,
            settingKeys: TASK_PAGE_SETTING_KEYS,
            ...(main ? { main } : {})
          })
        : null
    )
    .catch(() => null)
    .then((answer) => {
      markStep(taskId, answer ? 'page:answered' : 'page:none', kind)
      return answer
    })
  const request: PageRequest = { page, live: main !== null, expiresAt: Number.POSITIVE_INFINITY }
  sweep(Date.now())
  let byTask = requests.get(client)
  if (!byTask) requests.set(client, (byTask = new Map()))
  byTask.set(taskId, request)

  // What the page reads first is primed at once (pending): the loader may mount
  // before the answer comes, and must wait for it rather than ask again.
  const part = <T>(pick: (p: Page) => PrimedAnswer<T>) => page.then((p) => (p ? pick(p) : null))
  primeRead(
    client,
    'task.get',
    { id: taskId },
    part((p) => ({ value: p.details.task }))
  )
  primeRead(
    client,
    'task.openDetails',
    { id: taskId },
    part((p) => ({ value: p.details }))
  )

  void page.then((p) => {
    request.expiresAt = Date.now() + PRIMED_READ_TTL_MS
    if (!p) return
    if ('value' in p.tabs)
      primeRead(client, 'taskTerminals.list', { taskId }, { value: p.tabs.value })
    for (const [key, setting] of Object.entries(p.settings ?? {})) {
      if ('value' in setting)
        primeRead(client, 'settings.effective', { key, taskId }, { value: setting.value })
    }
  })
  return page
}

function markStep(taskId: string, step: string, detail: string): void {
  performance.mark(`sz:taskOpen:${taskId}:${step}`, { detail })
}

type PageMain =
  NonNullable<Page['main']> extends infer M ? (M extends { value: infer V } ? V : never) : never
interface LiveMain {
  sessionId: string
  main: PageMain
}

/**
 * Prime the main agent's live reads with `live`. The ones the row names are primed
 * at once (pending), so a terminal or chat that mounts before the answer waits for
 * it; a main tab the row did not know (promoted meanwhile) is primed on arrival.
 */
function primeLive(
  client: object,
  row: MainRow,
  buffer: boolean,
  live: Promise<LiveMain | null>
): void {
  const prime = (sessionId: string, tabId: string, answer: Promise<LiveMain | null>) => {
    const pty = answer.then((l) =>
      l?.sessionId === sessionId && l.main.kind === 'pty' ? l.main : null
    )
    primeRead(
      client,
      'pty.exists',
      { sessionId },
      pty.then((m) => (m ? { value: m.exists } : null))
    )
    if (buffer) {
      primeRead(
        client,
        'pty.attach',
        { sessionId, afterSeq: -1 },
        pty.then((m) => {
          if (!m) return null
          const { kind: _kind, ...snapshot } = m
          return { value: snapshot }
        })
      )
    }
    primeRead(
      client,
      'chat.availability',
      { tabId },
      answer.then((l) =>
        l?.main.kind === 'chat' && l.main.tabId === tabId ? { value: l.main.availability } : null
      )
    )
  }
  const sessionId = mainAgentSessionId(row)
  prime(sessionId, mainAgentTabId(row), live)
  void live.then((l) => {
    if (!l || l.sessionId === sessionId) return
    const tabId = l.sessionId.slice(l.sessionId.indexOf(':') + 1)
    prime(l.sessionId, tabId, Promise.resolve(l))
  })
}

/** After a hover's page: the live read it left out, through its own procedure. */
async function readLive(
  client: TaskTrpcClient,
  page: Page,
  buffer: boolean
): Promise<LiveMain | null> {
  if (!('value' in page.tabs)) return null
  const task = page.details.task
  const tabId = mainAgentTabId(task)
  const tab = page.tabs.value.find((t) => t.id === tabId)
  if (!tab) return null
  const sessionId = mainAgentSessionId(task)
  if (isChatSupported(tab.mode)) {
    const availability = await client.chat.availability.query({ tabId })
    return { sessionId, main: { kind: 'chat', tabId, availability } }
  }
  if (buffer) {
    const attached = await client.pty.attach.query({ sessionId, afterSeq: -1 })
    return { sessionId, main: { kind: 'pty', ...attached } }
  }
  const exists = await client.pty.exists.query({ sessionId })
  return { sessionId, main: { kind: 'pty', exists, state: null, buffer: null } }
}

/** Test seam. */
export function __resetTaskPageForTest(): void {
  requests.clear()
}
