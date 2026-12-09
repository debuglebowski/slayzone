/**
 * Tests for session-registry merge logic.
 *
 * Tests the pure `mergeSessions` helper. The IPC-facing `listSessions` /
 * `getSessionState` are thin wrappers around it + electron-bound modules,
 * exercised end-to-end via manual reload verification.
 */
import { expect, test } from 'vitest'
import { mergeSessions } from '../session-merge'

test('mergeSessions: tags PTY entries with kind:"pty"', () => {
  const out = mergeSessions({
    ptys: [{ sessionId: 'task-1', state: 'idle' }],
    chats: []
  })
  expect(out).toEqual([{ sessionId: 'task-1', state: 'idle', kind: 'pty' }])
})

test('mergeSessions: tags chat entries with kind:"chat"', () => {
  const out = mergeSessions({
    ptys: [],
    chats: [{ sessionId: 'task-1:tab-A', state: 'idle' }]
  })
  expect(out).toEqual([{ sessionId: 'task-1:tab-A', state: 'idle', kind: 'chat' }])
})

test('mergeSessions: merges both, PTY first', () => {
  const out = mergeSessions({
    ptys: [{ sessionId: 'task-pty', state: 'running' }],
    chats: [{ sessionId: 'task-chat:tab-A', state: 'idle' }]
  })
  expect(out.length).toBe(2)
  expect(out[0].kind).toBe('pty')
  expect(out[1].kind).toBe('chat')
})

test('mergeSessions: drops chat dup on collision, keeps PTY', () => {
  const warns: string[] = []
  const origWarn = console.warn
  console.warn = (msg: string) => warns.push(msg)
  try {
    const out = mergeSessions({
      ptys: [{ sessionId: 'task-1:tab-A', state: 'running' }],
      chats: [{ sessionId: 'task-1:tab-A', state: 'idle' }]
    })
    expect(out.length).toBe(1)
    expect(out[0].kind).toBe('pty')
    expect(out[0].state).toBe('running')
    expect(warns.length).toBe(1)
    expect(warns[0].includes('collision')).toBeTruthy()
  } finally {
    console.warn = origWarn
  }
})

test("mergeSessions: carries a PTY session's listening background jobs; omits none", () => {
  const servers = [{ jobId: 'dev', ports: [5173] }]
  expect(
    mergeSessions({
      ptys: [
        { sessionId: 'a', state: 'idle', backgroundJobs: 1, backgroundServers: servers },
        { sessionId: 'b', state: 'idle', backgroundJobs: 1, backgroundServers: [] }
      ],
      chats: []
    })
  ).toEqual([
    { sessionId: 'a', state: 'idle', kind: 'pty', backgroundJobs: 1, backgroundServers: servers },
    { sessionId: 'b', state: 'idle', kind: 'pty', backgroundJobs: 1 }
  ])
})

test("mergeSessions: carries a PTY session's waiting-on facts; omits none", () => {
  const waitingOn = { permission: { toolName: 'Bash', since: 1 } }
  expect(
    mergeSessions({
      ptys: [
        { sessionId: 'a', state: 'idle', waitingOn },
        { sessionId: 'b', state: 'idle' }
      ],
      chats: []
    })
  ).toEqual([
    { sessionId: 'a', state: 'idle', kind: 'pty', waitingOn },
    { sessionId: 'b', state: 'idle', kind: 'pty' }
  ])
})

test('mergeSessions: empty inputs → empty output', () => {
  const out = mergeSessions({ ptys: [], chats: [] })
  expect(out.length).toBe(0)
})

test('mergeSessions: preserves all chat states unchanged', () => {
  const states = ['starting', 'running', 'idle', 'error', 'dead'] as const
  for (const s of states) {
    const out = mergeSessions({
      ptys: [],
      chats: [{ sessionId: `t:${s}`, state: s }]
    })
    expect(out[0].state).toBe(s)
  }
})

test('session overview uses the computer chat mirror after hub restart', async () => {
  const registry = await import('./session-registry')
  const chats = [
    {
      sessionId: 'task:chat-tab',
      taskId: 'task',
      mode: 'claude-chat',
      state: 'idle' as const,
      lastOutputTime: 123
    }
  ]
  registry.setChatSessionSource({
    list: () => chats,
    get: (id) => chats.find((c) => c.sessionId === id)?.state ?? null
  })
  try {
    expect(await registry.listSessions()).toContainEqual({
      sessionId: 'task:chat-tab',
      state: 'idle',
      kind: 'chat'
    })
    expect(registry.getSessionState('task:chat-tab')).toBe('idle')
  } finally {
    registry.setChatSessionSource(null)
  }
})

test("mergeSessions: carries a PTY session's awaitingUser; omits false", () => {
  expect(
    mergeSessions({
      ptys: [
        { sessionId: 'a', state: 'idle', awaitingUser: true },
        { sessionId: 'b', state: 'idle', awaitingUser: false }
      ],
      chats: []
    })
  ).toEqual([
    { sessionId: 'a', state: 'idle', kind: 'pty', awaitingUser: true },
    { sessionId: 'b', state: 'idle', kind: 'pty' }
  ])
})

test("mergeSessions: carries a chat session's waitingOn + awaitingUser; omits false", () => {
  const waitingOn = { permission: { toolName: 'Bash', since: 5 } }
  expect(
    mergeSessions({
      ptys: [],
      chats: [
        { sessionId: 'a', state: 'idle', waitingOn, awaitingUser: true },
        { sessionId: 'b', state: 'idle', awaitingUser: false }
      ]
    })
  ).toEqual([
    { sessionId: 'a', state: 'idle', kind: 'chat', waitingOn, awaitingUser: true },
    { sessionId: 'b', state: 'idle', kind: 'chat' }
  ])
})
