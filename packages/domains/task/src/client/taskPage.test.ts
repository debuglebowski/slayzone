import { afterEach, describe, expect, test, vi } from 'vitest'
import { readPrimedOr } from '@slayzone/transport/client'
import { AGENT_STARTUP_SETTING } from '@slayzone/terminal-contracts'
import { __resetTaskPageForTest, prefetchTaskPage, openTaskPageEarly } from './taskPage'

vi.mock('@slayzone/terminal/client', () => ({ hasDirectPty: (id: string) => direct.has(id) }))
const direct = new Set<string>()

const task = { id: 't1', project_id: 'p1', main_agent_tab_id: null }
const tab = (mode: string) => ({ id: 't1', taskId: 't1', groupId: 't1', isMain: true, mode })
const snapshot = {
  exists: true,
  state: 'running',
  buffer: { chunks: [], currentSeq: 4 },
  size: null
}

function fakeClient(opts: { features?: string[]; mode?: string } = {}) {
  const calls: Array<{ path: string; input: unknown }> = []
  const log =
    <T>(path: string, answer: (input: never) => T) =>
    async (input: never) => {
      calls.push({ path, input })
      return answer(input)
    }
  const mode = opts.mode ?? 'claude-code'
  const client = {
    calls,
    hub: {
      describe: {
        query: async () => ({ features: opts.features ?? ['task-open-details', 'task-open-page'] })
      }
    },
    task: {
      openPage: {
        query: log('task.openPage', (input: { main?: { buffer: boolean } }) => ({
          details: { task, project: null, tags: [], taskTags: [], subTasks: [], parentTask: null },
          tabs: { value: [tab(mode)] },
          settings: { [AGENT_STARTUP_SETTING]: { value: { value: 'auto', source: 'hub' } } },
          ...(input.main
            ? {
                main: {
                  sessionId: 't1:t1',
                  value: mode.endsWith('-chat')
                    ? { kind: 'chat', tabId: 't1', availability: { state: 'ready' } }
                    : input.main.buffer
                      ? { kind: 'pty', ...snapshot }
                      : { kind: 'pty', exists: true, state: 'running', buffer: null }
                }
              }
            : {})
        }))
      }
    },
    pty: {
      attach: { query: log('pty.attach', () => snapshot) },
      exists: { query: log('pty.exists', () => true) }
    },
    chat: { availability: { query: log('chat.availability', () => ({ state: 'ready' })) } }
  }
  return client
}

const own = <T>(value: T) => vi.fn(async () => value)
const settle = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  __resetTaskPageForTest()
  direct.clear()
})

describe('openTaskPageEarly (a click)', () => {
  test('one openPage answers the row, tabs, startup setting and the terminal snapshot', async () => {
    const client = fakeClient()
    openTaskPageEarly(client as never, 't1')
    const read = own('own')

    expect(await readPrimedOr(client, 'task.get', { id: 't1' }, read)).toEqual(task)
    expect(await readPrimedOr(client, 'taskTerminals.list', { taskId: 't1' }, read)).toEqual([
      tab('claude-code')
    ])
    expect(
      await readPrimedOr(
        client,
        'settings.effective',
        { key: AGENT_STARTUP_SETTING, taskId: 't1' },
        read
      )
    ).toEqual({ value: 'auto', source: 'hub' })
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 't1:t1' }, read)).toBe(true)
    expect(
      await readPrimedOr(client, 'pty.attach', { sessionId: 't1:t1', afterSeq: -1 }, read)
    ).toEqual(snapshot)
    expect(read).not.toHaveBeenCalled()
    expect(client.calls).toEqual([
      {
        path: 'task.openPage',
        input: expect.objectContaining({ id: 't1', main: { buffer: true } })
      }
    ])
  })

  test('a session on the direct link: no scrollback through the hub', async () => {
    direct.add('t1:t1')
    const client = fakeClient()
    openTaskPageEarly(client as never, 't1', { id: 't1', main_agent_tab_id: null })
    await settle()
    expect(client.calls[0]?.input).toMatchObject({ main: { buffer: false } })
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 't1:t1' }, own(false))).toBe(true)
    // Not primed: the terminal attaches through its direct link as before.
    expect(
      await readPrimedOr(client, 'pty.attach', { sessionId: 't1:t1', afterSeq: -1 }, own('own'))
    ).toBe('own')
  })

  test('a chat main tab: its availability, and no pty reads', async () => {
    const client = fakeClient({ mode: 'claude-chat' })
    openTaskPageEarly(client as never, 't1')
    expect(await readPrimedOr(client, 'chat.availability', { tabId: 't1' }, own('own'))).toEqual({
      state: 'ready'
    })
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 't1:t1' }, own('own'))).toBe('own')
  })

  test('two clicks: one request', async () => {
    const client = fakeClient()
    openTaskPageEarly(client as never, 't1')
    openTaskPageEarly(client as never, 't1')
    await settle()
    expect(client.calls.filter((c) => c.path === 'task.openPage')).toHaveLength(1)
  })

  test('an older hub: nothing is asked, every read runs as before', async () => {
    const client = fakeClient({ features: ['task-open-details'] })
    openTaskPageEarly(client as never, 't1')
    expect(await readPrimedOr(client, 'task.get', { id: 't1' }, own('own'))).toBe('own')
    expect(client.calls).toEqual([])
  })

  test('a failed openPage: every read runs as before', async () => {
    const client = fakeClient()
    client.task.openPage.query = async () => {
      throw new Error('socket dropped')
    }
    openTaskPageEarly(client as never, 't1')
    expect(await readPrimedOr(client, 'task.get', { id: 't1' }, own('own'))).toBe('own')
    expect(await readPrimedOr(client, 'taskTerminals.list', { taskId: 't1' }, own('own'))).toBe(
      'own'
    )
  })
})

describe('prefetchTaskPage (a hover)', () => {
  test('never asks for the live state or the scrollback', async () => {
    const client = fakeClient()
    prefetchTaskPage(client as never, 't1')
    await settle()
    expect(client.calls).toEqual([
      { path: 'task.openPage', input: expect.not.objectContaining({ main: expect.anything() }) }
    ])
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 't1:t1' }, own('own'))).toBe('own')
  })

  test('hovering twice: one request', async () => {
    const client = fakeClient()
    prefetchTaskPage(client as never, 't1')
    prefetchTaskPage(client as never, 't1')
    await settle()
    expect(client.calls).toHaveLength(1)
  })

  test('a click after a hover sends no second openPage: only the live read (pty.attach)', async () => {
    const client = fakeClient()
    prefetchTaskPage(client as never, 't1')
    openTaskPageEarly(client as never, 't1')
    await settle()
    await settle()
    expect(client.calls.map((c) => c.path)).toEqual(['task.openPage', 'pty.attach'])
    expect(await readPrimedOr(client, 'task.get', { id: 't1' }, own('own'))).toEqual(task)
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 't1:t1' }, own(false))).toBe(true)
    expect(
      await readPrimedOr(client, 'pty.attach', { sessionId: 't1:t1', afterSeq: -1 }, own('own'))
    ).toEqual(snapshot)
  })

  test('a click after a hover, direct link: pty.exists only', async () => {
    direct.add('t1:t1')
    const client = fakeClient()
    prefetchTaskPage(client as never, 't1')
    openTaskPageEarly(client as never, 't1')
    await settle()
    await settle()
    expect(client.calls.map((c) => c.path)).toEqual(['task.openPage', 'pty.exists'])
  })

  test('a click after a hover on a chat task: chat.availability only', async () => {
    const client = fakeClient({ mode: 'claude-chat' })
    prefetchTaskPage(client as never, 't1')
    openTaskPageEarly(client as never, 't1')
    await settle()
    await settle()
    expect(client.calls.map((c) => c.path)).toEqual(['task.openPage', 'chat.availability'])
  })

  test('a hover after a click asks nothing', async () => {
    const client = fakeClient()
    openTaskPageEarly(client as never, 't1')
    prefetchTaskPage(client as never, 't1')
    await settle()
    expect(client.calls).toHaveLength(1)
  })
})
