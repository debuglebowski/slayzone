/**
 * Open time of a task page, before and after `task.openPage`, against a hub that takes
 * LATENCY_MS per request. The page's reads run in the order the page makes them as it
 * mounts — each through `readPrimedOr`, exactly as the loader, the tab list, the agent
 * starter and the terminal call them:
 *
 *   loader:   task.get ∥ task.openDetails   (the page waits for both)
 *   pane:     taskTerminals.list            (mounts with the page)
 *   starter:  settings.effective ∥ pty.exists
 *   terminal: pty.attach                    (its first, whole-buffer attach)
 *
 * Before (an older hub): four round trips one after another. After: one `openPage`.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { readPrimedOr } from '@slayzone/transport/client'
import { AGENT_STARTUP_SETTING } from '@slayzone/terminal-contracts'
import { __resetTaskPageForTest, openTaskPageEarly } from './taskPage'

vi.mock('@slayzone/terminal/client', () => ({ hasDirectPty: () => false }))

const LATENCY_MS = 40
const task = { id: 't1', project_id: 'p1', main_agent_tab_id: null }
const details = { task, project: null, tags: [], taskTags: [], subTasks: [], parentTask: null }
const tab = { id: 't1', taskId: 't1', groupId: 't1', isMain: true, mode: 'claude-code' }
const snapshot = { exists: true, state: 'idle', buffer: { chunks: [], currentSeq: 3 }, size: null }
const effective = { value: 'auto', source: 'hub' }

function hub(features: string[]) {
  const calls: string[] = []
  const call =
    <T>(path: string, answer: () => T) =>
    () => {
      calls.push(path)
      return new Promise<T>((r) => setTimeout(() => r(answer()), LATENCY_MS))
    }
  return {
    calls,
    // Asked once per client, before the first open (the app asks at connect).
    hub: { describe: { query: async () => ({ features }) } },
    task: {
      get: { query: call('task.get', () => task) },
      openDetails: { query: call('task.openDetails', () => details) },
      openPage: {
        query: call('task.openPage', () => ({
          details,
          tabs: { value: [tab] },
          settings: { [AGENT_STARTUP_SETTING]: { value: effective } },
          main: { sessionId: 't1:t1', value: { kind: 'pty', ...snapshot } }
        }))
      }
    },
    taskTerminals: { list: { query: call('taskTerminals.list', () => [tab]) } },
    settings: { effective: { query: call('settings.effective', () => effective) } },
    pty: {
      exists: { query: call('pty.exists', () => true) },
      attach: { query: call('pty.attach', () => snapshot) }
    }
  }
}

/** The page's reads, in its mount order; ms from the click to the terminal's restore. */
async function openPage(client: ReturnType<typeof hub>, viaOpenPage: boolean): Promise<number> {
  const t0 = performance.now()
  if (viaOpenPage) openTaskPageEarly(client as never, 't1', task)
  const id = { id: 't1' }
  await Promise.all([
    readPrimedOr(client, 'task.get', id, () => client.task.get.query()),
    readPrimedOr(client, 'task.openDetails', id, () => client.task.openDetails.query())
  ])
  await readPrimedOr(client, 'taskTerminals.list', { taskId: 't1' }, () =>
    client.taskTerminals.list.query()
  )
  await Promise.all([
    readPrimedOr(client, 'settings.effective', { key: AGENT_STARTUP_SETTING, taskId: 't1' }, () =>
      client.settings.effective.query()
    ),
    readPrimedOr(client, 'pty.exists', { sessionId: 't1:t1' }, () => client.pty.exists.query())
  ])
  await readPrimedOr(client, 'pty.attach', { sessionId: 't1:t1', afterSeq: -1 }, () =>
    client.pty.attach.query()
  )
  return performance.now() - t0
}

afterEach(() => __resetTaskPageForTest())

describe('task page open time', () => {
  test('one round trip instead of four', async () => {
    const before = hub(['task-open-details'])
    const after = hub(['task-open-details', 'task-open-page'])
    const beforeMs = await openPage(before, false)
    const afterMs = await openPage(after, true)
    console.info(
      `[task open] ${LATENCY_MS}ms/request: before ${beforeMs.toFixed(0)}ms (${before.calls.length} requests, 4 in a row) → after ${afterMs.toFixed(0)}ms (${after.calls.length} request)`
    )
    expect(before.calls).toHaveLength(6)
    expect(after.calls).toEqual(['task.openPage'])
    expect(beforeMs).toBeGreaterThanOrEqual(4 * LATENCY_MS - 5)
    expect(afterMs).toBeLessThan(2 * LATENCY_MS)
  })
})
