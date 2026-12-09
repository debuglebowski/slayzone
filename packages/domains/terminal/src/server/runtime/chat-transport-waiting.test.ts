/**
 * What a chat tab waits on the user for, as clients see it — the same pair a
 * terminal agent's hooks give (`pty.onWaitingOn`, `pty.sessionList`):
 *   - `awaitingUser`: the main loop is parked on a prompt (a permission card,
 *     AskUserQuestion, plan approval, an MCP elicitation);
 *   - `waitingOn`: the oldest such prompt (`permission` / `elicitation`) and the
 *     subagents with a prompt of their own.
 * Set when the prompt arrives; cleared by its answer, its withdrawal, the turn's
 * end, or the process's.
 */
import { afterEach, expect, test } from 'vitest'
import type { AgentWaitingOn } from '@slayzone/terminal-contracts'
import * as mgr from './chat-transport-manager'
import {
  emitLine,
  sendAndStart,
  sj,
  startTab,
  TAB_OPTS,
  transportHarness,
  until
} from './chat-transport-testkit'

afterEach(() => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
})

const SESSION = `${TAB_OPTS.taskId}:${TAB_OPTS.tabId}`

interface Published {
  waitingOn?: AgentWaitingOn
  awaitingUser: boolean
}

function waitingHarness() {
  const published: Published[] = []
  const relayed: Published[] = []
  const h = transportHarness({
    deps: {
      broadcastWaitingOn: (sessionId, waitingOn, awaitingUser) => {
        if (sessionId === SESSION)
          published.push({ ...(waitingOn ? { waitingOn } : {}), awaitingUser })
      },
      onWaitingOnChange: (sessionId, waitingOn, awaitingUser) => {
        if (sessionId === SESSION)
          relayed.push({ ...(waitingOn ? { waitingOn } : {}), awaitingUser })
      }
    }
  })
  return { h, published, relayed }
}

const last = (list: Published[]) => list.at(-1)
const entry = () => mgr.listChatSessions().find((s) => s.sessionId === SESSION)

const subagentPrompt = (requestId: string, agentId: string) => ({
  type: 'control_request',
  request_id: requestId,
  request: {
    subtype: 'can_use_tool',
    tool_name: 'Edit',
    input: {},
    tool_use_id: `tu_${requestId}`,
    agent_id: agentId
  }
})

test('a permission prompt blocks on the user until it is answered', async () => {
  const { h, published, relayed } = waitingHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('t1'))
  emitLine(f, sj.canUseTool('p1', 't1'))
  await until(() => last(published)?.awaitingUser === true)
  expect(last(published)?.waitingOn?.permission?.toolName).toBe('Bash')
  expect(typeof last(published)?.waitingOn?.permission?.since).toBe('number')
  expect(last(relayed)).toEqual(last(published))
  expect(entry()?.awaitingUser).toBe(true)
  expect(entry()?.waitingOn?.permission?.toolName).toBe('Bash')

  mgr.respondToPermissionRequest(TAB_OPTS.tabId, {
    requestId: 'p1',
    decision: { behavior: 'allow', updatedInput: {} }
  })
  await until(() => last(published)?.awaitingUser === false)
  expect(last(published)).toEqual({ awaitingUser: false })
  expect(last(relayed)).toEqual({ awaitingUser: false })
  expect(entry()?.awaitingUser).toBeUndefined()
  expect(entry()?.waitingOn).toBeUndefined()
  // Published only on change: one set, one clear.
  expect(published).toHaveLength(2)
})

test('the CLI withdrawing the prompt clears it', async () => {
  const { h, published } = waitingHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.canUseTool('p1', 't1'))
  await until(() => last(published)?.awaitingUser === true)
  emitLine(f, sj.cancel('p1'))
  await until(() => last(published)?.awaitingUser === false)
  expect(last(published)?.waitingOn).toBeUndefined()
})

test("the turn's end clears a prompt left pending", async () => {
  const { h, published } = waitingHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.canUseTool('p1', 't1'))
  await until(() => last(published)?.awaitingUser === true)
  emitLine(f, sj.success())
  await until(() => last(published)?.awaitingUser === false)
})

test("the process's end clears a pending prompt", async () => {
  const { h, published } = waitingHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.canUseTool('p1', 't1'))
  await until(() => last(published)?.awaitingUser === true)
  f.exit(1)
  await until(() => last(published)?.awaitingUser === false)
})

test("a subagent's prompt names the subagent, the main loop is not blocked", async () => {
  const { h, published } = waitingHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, subagentPrompt('s1', 'agent-1'))
  await until(() => (last(published)?.waitingOn?.subagents?.length ?? 0) > 0)
  expect(last(published)).toEqual({ awaitingUser: false, waitingOn: { subagents: ['agent-1'] } })
  expect(entry()?.waitingOn).toEqual({ subagents: ['agent-1'] })
  expect(entry()?.awaitingUser).toBeUndefined()

  emitLine(f, sj.canUseTool('p1', 't1'))
  await until(() => last(published)?.awaitingUser === true)
  expect(last(published)?.waitingOn?.subagents).toEqual(['agent-1'])
  mgr.respondToPermissionRequest(TAB_OPTS.tabId, {
    requestId: 's1',
    decision: { behavior: 'allow', updatedInput: {} }
  })
  await until(() => last(published)?.waitingOn?.subagents === undefined)
  expect(last(published)?.awaitingUser).toBe(true)
})
