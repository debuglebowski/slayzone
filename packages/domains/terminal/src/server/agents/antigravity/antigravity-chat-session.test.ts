import { describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import type { ChatDriverContext } from '../types'
import { AntigravityChatSession } from './antigravity-chat-session'

interface FakeRig {
  driver: AntigravityChatSession
  written: Array<Record<string, unknown>>
  events: AgentEvent[]
  history: AgentEvent[]
  send(msg: Record<string, unknown>): void
  respondHandshake(sessionId?: string, extra?: Record<string, unknown>): void
}

function makeRig(overrides: Partial<ChatDriverContext> = {}): FakeRig {
  const driver = new AntigravityChatSession()
  const written: Array<Record<string, unknown>> = []
  const events: AgentEvent[] = []
  const history: AgentEvent[] = []
  const ctx: ChatDriverContext = {
    cwd: '/repo',
    sessionId: 'sess-1',
    resume: false,
    providerFlags: [],
    chatModel: null,
    chatEffort: null,
    chatMode: null,
    chatCollaboration: null,
    chatFastMode: false,
    write: (line) => written.push(JSON.parse(line) as Record<string, unknown>),
    emit: (event) => events.push(event),
    addHistory: (evs) => history.push(...evs),
    ...overrides
  }
  const send = (msg: Record<string, unknown>): void => {
    driver.handleLine(JSON.stringify(msg))
  }
  const respondHandshake = (sessionId = 'agy-1', extra: Record<string, unknown> = {}): void => {
    send({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.6.4' }
      }
    })
    setImmediate(() => {
      send({
        jsonrpc: '2.0',
        id: 2,
        result: {
          sessionId,
          models: {
            currentModelId: 'gemini-4-neon-high',
            availableModels: [
              { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
              { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
              { modelId: 'gemini-helium-low', name: 'Gemini Helium (Low)' }
            ]
          },
          configOptions: [
            {
              id: 'model',
              currentValue: 'gemini-4-neon',
              options: [
                { value: 'gemini-4-neon', name: 'Gemini Neon' },
                { value: 'gemini-helium', name: 'Gemini Helium' }
              ]
            },
            {
              id: 'thought_level',
              currentValue: 'high',
              options: [
                { value: 'low', name: 'Low' },
                { value: 'high', name: 'High' }
              ]
            },
            {
              id: 'mode',
              currentValue: 'default',
              options: [
                { value: 'default', name: 'Default' },
                { value: 'accept-edits', name: 'Accept edits' },
                { value: 'auto', name: 'Auto' },
                { value: 'plan', name: 'Plan' }
              ]
            }
          ],
          ...extra
        }
      })
    })
  }
  void driver.start(ctx)
  return { driver, written, events, history, send, respondHandshake }
}

const flush = () => new Promise<void>((r) => setTimeout(r, 10))

describe('AntigravityChatSession', () => {
  it('handshakes, emits cli-models, turn-init, cli-effort, and applies requested config', async () => {
    const rig = makeRig({
      chatModel: 'gemini-helium',
      chatEffort: 'low',
      chatMode: 'accept-edits'
    })
    expect(rig.written[0].method).toBe('initialize')

    rig.send({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: 1, agentInfo: { version: '1.6.4' } }
    })
    await flush()
    expect(rig.written[1].method).toBe('session/new')

    rig.send({
      jsonrpc: '2.0',
      id: 2,
      result: {
        sessionId: 'agy-100',
        models: {
          currentModelId: 'gemini-4-neon-high',
          availableModels: [{ modelId: 'gemini-4-neon-high' }, { modelId: 'gemini-helium-low' }]
        },
        configOptions: [
          {
            id: 'model',
            currentValue: 'gemini-4-neon',
            options: [
              { value: 'gemini-4-neon', name: 'Gemini Neon' },
              { value: 'gemini-helium', name: 'Gemini Helium' }
            ]
          },
          {
            id: 'thought_level',
            currentValue: 'high',
            options: [
              { value: 'low', name: 'Low' },
              { value: 'high', name: 'High' }
            ]
          },
          { id: 'mode', currentValue: 'default', options: [] }
        ]
      }
    })
    await flush()
    // set_config_option model
    expect(rig.written[2]).toMatchObject({
      method: 'session/set_config_option',
      params: { sessionId: 'agy-100', configId: 'model', value: 'gemini-helium' }
    })
    rig.send({
      jsonrpc: '2.0',
      id: 3,
      result: {
        configOptions: [
          { id: 'model', currentValue: 'gemini-helium' },
          { id: 'thought_level', currentValue: 'high' }
        ]
      }
    })
    await flush()
    // set_config_option thought_level
    expect(rig.written[3]).toMatchObject({
      method: 'session/set_config_option',
      params: { sessionId: 'agy-100', configId: 'thought_level', value: 'low' }
    })
    rig.send({
      jsonrpc: '2.0',
      id: 4,
      result: {
        configOptions: [
          { id: 'model', currentValue: 'gemini-helium' },
          { id: 'thought_level', currentValue: 'low' }
        ]
      }
    })
    await flush()
    // set_config_option mode
    expect(rig.written[4]).toMatchObject({
      method: 'session/set_config_option',
      params: { sessionId: 'agy-100', configId: 'mode', value: 'accept-edits' }
    })
    rig.send({ jsonrpc: '2.0', id: 5, result: { configOptions: [] } })
    await flush()

    expect(rig.events.find((e) => e.kind === 'cli-models')).toBeTruthy()
    expect(rig.events.find((e) => e.kind === 'turn-init')).toMatchObject({
      kind: 'turn-init',
      sessionId: 'agy-100',
      model: 'gemini-helium',
      permissionMode: 'accept-edits',
      cliVersion: '1.6.4'
    })
    expect(rig.events.find((e) => e.kind === 'cli-effort')).toEqual({
      kind: 'cli-effort',
      effort: 'low'
    })
    rig.driver.dispose()
  })

  it('streams thoughts + text via stream-* without duplicate assistant-text events', async () => {
    const rig = makeRig()
    rig.respondHandshake('agy-stream')
    await flush()
    await flush()

    rig.driver.sendUserMessage('hello')
    const promptReq = rig.written.find((m) => m.method === 'session/prompt')!
    expect(promptReq.params).toEqual({
      sessionId: 'agy-stream',
      prompt: [{ type: 'text', text: 'hello' }]
    })

    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-stream',
        update: {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: 'hmm' },
          messageId: 't1'
        }
      }
    })
    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-stream',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'world' },
          messageId: 'm1'
        }
      }
    })
    rig.send({
      jsonrpc: '2.0',
      id: promptReq.id,
      result: { stopReason: 'end_turn', usage: { inputTokens: 12, outputTokens: 3 } }
    })
    await flush()

    expect(rig.events.some((e) => e.kind === 'assistant-text')).toBe(false)
    expect(rig.events.some((e) => e.kind === 'assistant-thinking')).toBe(false)
    const deltas = rig.events.filter((e) => e.kind === 'stream-block-delta')
    expect(deltas).toHaveLength(2)
    expect(rig.events.at(-1)).toMatchObject({ kind: 'result', subtype: 'success', isError: false })
    rig.driver.dispose()
  })

  it('preserves string JSON-RPC id for session/request_permission and emits resolved', async () => {
    const rig = makeRig()
    rig.respondHandshake('agy-perm')
    await flush()
    await flush()

    rig.send({
      jsonrpc: '2.0',
      id: '1',
      method: 'session/request_permission',
      params: {
        sessionId: 'agy-perm',
        toolCall: {
          toolCallId: 'tc-1',
          name: 'run_command',
          rawInput: { CommandLine: 'ls' },
          title: 'ls'
        },
        options: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
        ]
      }
    })

    const reqEv = rig.events.find((e) => e.kind === 'permission-request')
    expect(reqEv).toMatchObject({
      kind: 'permission-request',
      requestId: '1',
      toolName: 'Bash',
      toolUseId: 'tc-1'
    })

    expect(
      rig.driver.respondPermission({
        requestId: '1',
        decision: { behavior: 'allow' },
        optionId: 'allow'
      })
    ).toBe(true)

    expect(rig.written.at(-1)).toEqual({
      jsonrpc: '2.0',
      id: '1',
      result: { outcome: { outcome: 'selected', optionId: 'allow' } }
    })
    expect(rig.events.at(-1)).toMatchObject({
      kind: 'permission-resolved',
      requestId: '1',
      optionId: 'allow'
    })
    rig.driver.dispose()
  })

  it('imports history during session/load without leaking into live events', async () => {
    const rig = makeRig({ resume: true, importHistory: true, sessionId: 'old-1' })
    rig.send({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: 1, agentInfo: { version: '1.6.4' } }
    })
    await flush()
    expect(rig.written[1]).toMatchObject({
      method: 'session/load',
      params: { sessionId: 'old-1', cwd: '/repo', mcpServers: [] }
    })

    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'old-1',
        update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } }
      }
    })
    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'old-1',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'hello' },
          messageId: 'h1'
        }
      }
    })
    rig.send({ jsonrpc: '2.0', id: 2, result: { sessionId: 'old-1', configOptions: [] } })
    await flush()

    expect(rig.history).toMatchObject([
      { kind: 'user-message', text: 'hi', history: true },
      { kind: 'assistant-text', text: 'hello', messageId: 'h1' }
    ])
    expect(rig.events.some((e) => e.kind === 'assistant-text')).toBe(false)
    rig.driver.dispose()
  })

  it('rejects set_permission_mode across bypass boundary and applies other modes live', async () => {
    const rig = makeRig({ chatMode: 'default' })
    rig.respondHandshake('agy-mode')
    await flush()
    await flush()

    await expect(
      rig.driver.applyControl({ subtype: 'set_permission_mode', mode: 'bypass' }, 1000)
    ).rejects.toThrow(/restart/i)

    const p = rig.driver.applyControl({ subtype: 'set_permission_mode', mode: 'auto' }, 1000)
    const req = rig.written.find(
      (m) =>
        m.method === 'session/set_config_option' &&
        (m.params as Record<string, unknown>).configId === 'mode'
    )!
    expect(req.params).toMatchObject({ sessionId: 'agy-mode', configId: 'mode', value: 'auto' })
    rig.send({ jsonrpc: '2.0', id: req.id, result: { configOptions: [] } })
    await expect(p).resolves.toEqual({ ok: true })
    expect(rig.events.some((e) => e.kind === 'permission-mode-changed' && e.mode === 'auto')).toBe(
      true
    )
    rig.driver.dispose()
  })

  it('isolates /btw side questions to forkSessionId', async () => {
    const rig = makeRig()
    rig.respondHandshake('main-1')
    await flush()
    await flush()

    const sidePromise = rig.driver.askSideQuestion(
      { requestId: 'sq-1', question: 'what is x?', history: [] },
      5000
    )
    const forkReq = rig.written.find((m) => m.method === 'session/fork')!
    rig.send({ jsonrpc: '2.0', id: forkReq.id, result: { sessionId: 'fork-1' } })
    await flush()

    const modeReq = rig.written.find(
      (m) =>
        m.method === 'session/set_config_option' &&
        (m.params as Record<string, unknown>).sessionId === 'fork-1'
    )!
    rig.send({ jsonrpc: '2.0', id: modeReq.id, result: { configOptions: [] } })
    await flush()

    const promptReq = rig.written.find(
      (m) =>
        m.method === 'session/prompt' &&
        (m.params as Record<string, unknown>).sessionId === 'fork-1'
    )!
    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'fork-1',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'x is 42' },
          messageId: 's1'
        }
      }
    })
    rig.send({ jsonrpc: '2.0', id: promptReq.id, result: { stopReason: 'end_turn' } })

    const answer = await sidePromise
    expect(answer).toEqual({ text: 'x is 42' })
    expect(rig.events.some((e) => e.kind === 'stream-block-delta')).toBe(false)
    expect(
      rig.written.some(
        (m) =>
          m.method === 'session/close' &&
          (m.params as Record<string, unknown>).sessionId === 'fork-1'
      )
    ).toBe(true)
    rig.driver.dispose()
  })

  it('emits stderr resume-missing hint on session not found', async () => {
    const spy = vi.fn()
    const rig = makeRig({ resume: true, sessionId: 'gone-1', emit: spy })
    rig.send({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: 1, agentInfo: { version: '1.6.4' } }
    })
    await flush()
    rig.send({
      jsonrpc: '2.0',
      id: 2,
      error: { code: -32000, message: 'session not found' }
    })
    await flush()
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'stderr',
        text: expect.stringContaining('No conversation found for Antigravity session gone-1')
      })
    )
    rig.driver.dispose()
  })

  it('emits permission-mode-changed on current_mode_update', async () => {
    const rig = makeRig({ chatMode: 'default' })
    rig.respondHandshake('agy-cmode')
    await flush()
    await flush()

    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-cmode',
        update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' }
      }
    })
    expect(rig.events).toContainEqual({ kind: 'permission-mode-changed', mode: 'plan' })
    rig.driver.dispose()
  })

  it('emits paired sub-agent events for invoke_subagent live and in history', async () => {
    const rig = makeRig()
    rig.respondHandshake('agy-sub')
    await flush()
    await flush()

    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-sub',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'sub-1',
          name: 'invoke_subagent',
          status: 'in_progress',
          rawInput: { TypeName: 'research', Role: 'Codebase Researcher' }
        }
      }
    })
    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-sub',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'sub-1',
          status: 'completed',
          rawOutput: { output: 'found 3 matches' }
        }
      }
    })

    const subEvents = rig.events.filter((e) => e.kind === 'sub-agent')
    expect(subEvents).toMatchObject([
      { phase: 'in-flight', toolUseId: 'sub-1', description: 'Codebase Researcher' },
      { phase: 'completed', toolUseId: 'sub-1', status: 'completed', summary: 'found 3 matches' }
    ])
    rig.driver.dispose()

    const histRig = makeRig({ resume: true, importHistory: true, sessionId: 'old-sub' })
    histRig.send({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: 1, agentInfo: { version: '1.6.4' } }
    })
    await flush()
    histRig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'old-sub',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'hsub-1',
          name: 'invoke_subagent',
          status: 'in_progress',
          rawInput: { TypeName: 'self', Role: 'Fixer' }
        }
      }
    })
    histRig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'old-sub',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'hsub-1',
          status: 'failed',
          rawOutput: { output: 'boom' }
        }
      }
    })
    histRig.send({ jsonrpc: '2.0', id: 2, result: { sessionId: 'old-sub', configOptions: [] } })
    await flush()

    expect(histRig.history.filter((e) => e.kind === 'sub-agent')).toMatchObject([
      { phase: 'in-flight', toolUseId: 'hsub-1', description: 'Fixer' },
      { phase: 'failed', toolUseId: 'hsub-1', status: 'failed', summary: 'boom' }
    ])
    histRig.driver.dispose()
  })

  it('tracks run_command as command-task and serves 8 KiB tail output', async () => {
    const rig = makeRig()
    rig.respondHandshake('agy-cmd')
    await flush()
    await flush()

    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-cmd',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'cmd-1',
          name: 'run_command',
          status: 'in_progress',
          rawInput: { CommandLine: 'pnpm test', toolSummary: 'Run tests' }
        }
      }
    })

    const longOutput = `${'a'.repeat(9000)}END`
    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-cmd',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'cmd-1',
          status: 'in_progress',
          content: [{ type: 'content', content: { type: 'text', text: longOutput } }]
        }
      }
    })

    const mid = await rig.driver.commandTaskOutput('cmd-1')
    expect(mid.state).toBe('running')
    if (mid.state === 'running') {
      expect(mid.totalBytes).toBe(9003)
      expect(mid.truncated).toBe(true)
      expect(mid.output.length).toBe(8192)
      expect(mid.output.endsWith('END')).toBe(true)
    }

    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-cmd',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'cmd-1',
          status: 'completed',
          rawOutput: { output: 'all good' }
        }
      }
    })

    const done = await rig.driver.commandTaskOutput('cmd-1')
    expect(done).toMatchObject({ state: 'ended', output: 'all good', truncated: false })
    expect(rig.events.filter((e) => e.kind === 'command-task')).toMatchObject([
      { taskId: 'cmd-1', toolUseId: 'cmd-1', status: 'running', description: 'Run tests' },
      { taskId: 'cmd-1', toolUseId: 'cmd-1', status: 'completed', description: 'Run tests' }
    ])
    expect(await rig.driver.commandTaskOutput('missing')).toEqual({ state: 'gone' })
    rig.driver.dispose()
  })

  it('marks unclosed command-task killed on cancelled turn', async () => {
    const rig = makeRig()
    rig.respondHandshake('agy-cmd-cancel')
    await flush()
    await flush()

    rig.driver.sendUserMessage('run slow')
    const promptReq = rig.written.find((m) => m.method === 'session/prompt')!
    rig.send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-cmd-cancel',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'cmd-2',
          name: 'run_command',
          status: 'in_progress',
          rawInput: { CommandLine: 'sleep 99' }
        }
      }
    })
    rig.send({ jsonrpc: '2.0', id: promptReq.id, result: { stopReason: 'cancelled' } })
    await flush()

    expect(rig.events.filter((e) => e.kind === 'command-task')).toMatchObject([
      { taskId: 'cmd-2', status: 'running' },
      { taskId: 'cmd-2', status: 'killed' }
    ])
    rig.driver.dispose()
  })

  it('translates auth errors during handshake and turn failure', async () => {
    const rig = makeRig()
    rig.send({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32001, message: 'UNAUTHENTICATED: login required' }
    })
    await flush()
    expect(rig.events.find((e) => e.kind === 'error')).toMatchObject({
      kind: 'error',
      message: 'Antigravity is not signed in. Run `agy login` in a terminal, then press Retry.'
    })
    rig.driver.dispose()
  })
})
