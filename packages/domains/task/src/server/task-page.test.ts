import { describe, expect, test } from 'vitest'
import { TRPCError } from '@trpc/server'
import type { Task } from '@slayzone/task-contracts'
import type { TerminalTab } from '@slayzone/task-terminals/shared'
import { openTaskPage, type TaskPageReads } from './task-page'

const task = { id: 't1', project_id: 'p1', main_agent_tab_id: null } as unknown as Task
const details = {
  task,
  project: null,
  tags: [],
  taskTags: [],
  subTasks: [],
  parentTask: null
}
const terminalTab: TerminalTab = {
  id: 't1',
  taskId: 't1',
  groupId: 't1',
  label: null,
  mode: 'claude-code',
  isMain: true,
  position: 0,
  createdAt: '2026-01-01',
  agentState: 'new',
  chatFontSize: null
}
const chatTab: TerminalTab = { ...terminalTab, mode: 'claude-chat' }

function reads(overrides: Partial<TaskPageReads> = {}): TaskPageReads & { calls: string[] } {
  const calls: string[] = []
  const log =
    <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) =>
    (...a: A) => {
      calls.push(`${name}(${a.map((x) => JSON.stringify(x)).join(',')})`)
      return fn(...a)
    }
  const base: TaskPageReads = {
    details: async () => details,
    tabs: async () => [terminalTab],
    effective: async (key) => ({ value: `${key}-v`, source: 'hub' }),
    attach: async () => ({
      exists: true,
      state: 'running',
      buffer: { chunks: [{ seq: 1, data: 'hi' }], currentSeq: 1 },
      size: null
    }),
    exists: async () => true,
    state: async () => 'running',
    chatAvailability: async () => ({ state: 'ready', computer: null }),
    ...overrides
  }
  const out = {} as TaskPageReads
  for (const [k, fn] of Object.entries(base)) {
    ;(out as unknown as Record<string, unknown>)[k] = log(k, fn as never)
  }
  return Object.assign(out, { calls })
}

describe('openTaskPage', () => {
  test('a missing task answers null and reads nothing else', async () => {
    const r = reads({ details: async () => null })
    expect(await openTaskPage(r, { id: 't1', settingKeys: ['a'], main: { buffer: true } })).toBe(
      null
    )
    expect(r.calls).toEqual(['details({"id":"t1"})'])
  })

  test('details + tabs + each requested setting, nothing live unless asked', async () => {
    const r = reads()
    const page = await openTaskPage(r, { id: 't1', settingKeys: ['a', 'b'] })
    expect(page).toEqual({
      details,
      tabs: { value: [terminalTab] },
      settings: {
        a: { value: { value: 'a-v', source: 'hub' } },
        b: { value: { value: 'b-v', source: 'hub' } }
      }
    })
    expect(r.calls.some((c) => /attach|exists|state|chat/.test(c))).toBe(false)
  })

  test('the main terminal session: its attach snapshot when the buffer is asked for', async () => {
    const r = reads()
    const page = await openTaskPage(r, { id: 't1', main: { buffer: true } })
    expect(page?.main).toEqual({
      sessionId: 't1:t1',
      value: {
        kind: 'pty',
        exists: true,
        state: 'running',
        buffer: { chunks: [{ seq: 1, data: 'hi' }], currentSeq: 1 },
        size: null
      }
    })
    expect(r.calls).toContain('attach("t1:t1")')
  })

  test('without the buffer: only whether it runs and its state (no scrollback read)', async () => {
    const r = reads()
    const page = await openTaskPage(r, { id: 't1', main: { buffer: false } })
    expect(page?.main).toEqual({
      sessionId: 't1:t1',
      value: { kind: 'pty', exists: true, state: 'running', buffer: null }
    })
    expect(r.calls.some((c) => c.startsWith('attach'))).toBe(false)
  })

  test("a chat main tab: the chat's availability instead of a pty", async () => {
    const r = reads({ tabs: async () => [chatTab] })
    const page = await openTaskPage(r, { id: 't1', main: { buffer: true } })
    expect(page?.main).toEqual({
      sessionId: 't1:t1',
      value: { kind: 'chat', tabId: 't1', availability: { state: 'ready', computer: null } }
    })
    expect(r.calls.some((c) => /attach|exists|state\(/.test(c))).toBe(false)
  })

  test('the main tab is the one the task names (main_agent_tab_id)', async () => {
    const promoted: TerminalTab = { ...terminalTab, id: 'tab2', isMain: false, mode: 'codex-chat' }
    const r = reads({
      details: async () => ({ ...details, task: { ...task, main_agent_tab_id: 'tab2' } }),
      tabs: async () => [terminalTab, promoted]
    })
    const page = await openTaskPage(r, { id: 't1', main: { buffer: true } })
    expect(page?.main).toEqual({
      sessionId: 't1:tab2',
      value: { kind: 'chat', tabId: 'tab2', availability: { state: 'ready', computer: null } }
    })
  })

  test('each section fails on its own, with the refusal code its own call would have', async () => {
    const r = reads({
      tabs: async () => {
        throw new TRPCError({ code: 'NOT_FOUND' })
      },
      effective: async () => {
        throw new TRPCError({ code: 'FORBIDDEN' })
      },
      attach: async () => {
        throw new Error('computer gone')
      }
    })
    const page = await openTaskPage(r, { id: 't1', settingKeys: ['a'], main: { buffer: true } })
    expect(page?.details).toEqual(details)
    expect(page?.tabs).toEqual({ error: 'NOT_FOUND' })
    expect(page?.settings).toEqual({ a: { error: 'FORBIDDEN' } })
    // Without its tabs the main tab's mode is unknown: no live section.
    expect(page?.main).toBeUndefined()
  })

  test('a failed live read is a section error, not a failed page', async () => {
    const r = reads({
      attach: async () => {
        throw new Error('computer gone')
      }
    })
    const page = await openTaskPage(r, { id: 't1', main: { buffer: true } })
    expect(page?.main).toEqual({ sessionId: 't1:t1', error: 'INTERNAL_SERVER_ERROR' })
    expect(page?.tabs).toEqual({ value: [terminalTab] })
  })

  test('a task without its main tab yet has no live section (the client creates the tab)', async () => {
    const r = reads({ tabs: async () => [] })
    const page = await openTaskPage(r, { id: 't1', main: { buffer: true } })
    expect(page?.tabs).toEqual({ value: [] })
    expect(page?.main).toBeUndefined()
  })

  test('the details refusal fails the whole page (the input gate already checked it)', async () => {
    const r = reads({
      details: async () => {
        throw new TRPCError({ code: 'FORBIDDEN' })
      }
    })
    await expect(openTaskPage(r, { id: 't1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
