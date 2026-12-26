#!/usr/bin/env node
/**
 * Deterministic fake `agy acp` stdio JSON-RPC 2.0 server for tests.
 *
 * Scenarios are driven by prompt text substrings:
 *   - "use-tool"       → emits read/edit tool_call + diff + completed result
 *   - "ask-permission" → emits tool_call + session/request_permission (string id "1")
 *   - "slow-stream"    → streams chunks slowly so session/cancel interrupts it
 *   - "fail-turn"      → replies with a JSON-RPC error on session/prompt
 *   - "/compact"       → succeeds cleanly
 *   - anything else    → emits thought chunk + streamed text echo + usage_update
 *
 * Side-question forks (`session/fork`) reply with `"side-answer: <q>"` on the
 * forked sessionId only.
 */
import readline from 'node:readline'

const skipPerms = process.argv.includes('--dangerously-skip-permissions')
const sessions = new Map()
let nextSessionNum = 1
let nextPermNum = 1
const pendingPerms = new Map()
const activeTimers = new Map()

const AVAILABLE_MODELS = [
  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
  { modelId: 'gemini-helium-low', name: 'Gemini Helium (Low)' },
  { modelId: 'gemini-helium-high', name: 'Gemini Helium (High)' },
  { modelId: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' }
]

const AVAILABLE_MODES = [
  { id: 'default', name: 'Default', description: 'Ask before edits and commands.' },
  { id: 'accept-edits', name: 'Accept edits', description: 'Approve file edits without asking.' },
  { id: 'auto', name: 'Auto', description: 'Approve edits and safe commands.' },
  { id: 'plan', name: 'Plan', description: 'Plan carefully before executing.' }
]

function configOptionsFor(session) {
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: session.model,
      options: [
        { value: 'gemini-4-neon', name: 'Gemini Neon' },
        { value: 'gemini-helium', name: 'Gemini Helium' },
        { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' }
      ]
    },
    {
      id: 'thought_level',
      name: 'Thinking Level',
      category: 'thought_level',
      type: 'select',
      currentValue: session.effort,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' }
      ]
    },
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: session.mode,
      options: AVAILABLE_MODES.map((m) => ({
        value: m.id,
        name: m.name,
        description: m.description
      }))
    }
  ]
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

function notifyUpdate(sessionId, update) {
  send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } })
}

function makeSession(sessionId, cwd) {
  const session = {
    sessionId,
    cwd,
    model: 'gemini-4-neon',
    effort: 'high',
    mode: 'default',
    history: [],
    cancelled: false
  }
  sessions.set(sessionId, session)
  return session
}

function sessionResult(session) {
  return {
    sessionId: session.sessionId,
    models: {
      availableModels: AVAILABLE_MODELS,
      currentModelId: `${session.model}-${session.effort}`
    },
    modes: { currentModeId: session.mode, availableModes: AVAILABLE_MODES },
    configOptions: configOptionsFor(session)
  }
}

function promptTextOf(params) {
  const blocks = Array.isArray(params?.prompt) ? params.prompt : []
  return blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
}

function sendCommands(sessionId) {
  notifyUpdate(sessionId, {
    sessionUpdate: 'available_commands_update',
    availableCommands: [
      { name: 'compact', description: 'Compact conversation' },
      { name: 'usage', description: 'Show quota usage' }
    ]
  })
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch {
    return
  }

  // Response to server→client permission request
  if (msg.id !== undefined && !msg.method && ('result' in msg || 'error' in msg)) {
    const resolve = pendingPerms.get(String(msg.id))
    if (resolve) {
      pendingPerms.delete(String(msg.id))
      resolve(msg.result)
    }
    return
  }

  const { id, method, params } = msg

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Fake Antigravity ACP Server', version: '1.6.4' },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, audio: true, embeddedContext: true },
          sessionCapabilities: { resume: {}, close: {}, load: {}, list: {}, fork: {} }
        }
      }
    })
    return
  }

  if (method === 'session/new') {
    const sid = `fake-agy-${nextSessionNum++}`
    const session = makeSession(sid, params?.cwd ?? '/tmp')
    send({ jsonrpc: '2.0', id, result: sessionResult(session) })
    sendCommands(sid)
    return
  }

  if (method === 'session/resume') {
    const sid = params?.sessionId
    if (sid === 'missing-session') {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'session not found' } })
      return
    }
    const session = sessions.get(sid) ?? makeSession(sid, params?.cwd ?? '/tmp')
    send({ jsonrpc: '2.0', id, result: sessionResult(session) })
    sendCommands(sid)
    return
  }

  if (method === 'session/load') {
    const sid = params?.sessionId
    if (sid === 'missing-session') {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'session not found' } })
      return
    }
    const session = sessions.get(sid) ?? makeSession(sid, params?.cwd ?? '/tmp')
    const replay =
      session.history.length > 0
        ? session.history
        : [
            {
              sessionUpdate: 'user_message_chunk',
              content: { type: 'text', text: 'earlier question' }
            },
            {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'earlier answer' },
              messageId: 'hist-1'
            }
          ]
    for (const update of replay) notifyUpdate(sid, update)
    send({ jsonrpc: '2.0', id, result: sessionResult(session) })
    sendCommands(sid)
    return
  }

  if (method === 'session/fork') {
    const sid = `fake-agy-fork-${nextSessionNum++}`
    const session = makeSession(sid, params?.cwd ?? '/tmp')
    session.isFork = true
    send({ jsonrpc: '2.0', id, result: sessionResult(session) })
    return
  }

  if (method === 'session/close') {
    sessions.delete(params?.sessionId)
    send({ jsonrpc: '2.0', id, result: {} })
    return
  }

  if (method === 'session/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        sessions: [...sessions.values()].map((s) => ({
          sessionId: s.sessionId,
          cwd: s.cwd,
          title: 'Fake Session',
          updatedAt: new Date().toISOString()
        }))
      }
    })
    return
  }

  if (method === 'session/set_config_option') {
    const session = sessions.get(params?.sessionId)
    if (!session) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'unknown session' } })
      return
    }
    if (params.configId === 'model') session.model = params.value
    else if (params.configId === 'thought_level') session.effort = params.value
    else if (params.configId === 'mode') session.mode = params.value
    const configOptions = configOptionsFor(session)
    send({ jsonrpc: '2.0', id, result: { configOptions } })
    notifyUpdate(session.sessionId, { sessionUpdate: 'config_option_update', configOptions })
    return
  }

  if (method === 'session/cancel') {
    const sid = params?.sessionId
    const session = sessions.get(sid)
    if (session) session.cancelled = true
    const timer = activeTimers.get(sid)
    if (timer) {
      clearTimeout(timer)
      activeTimers.delete(sid)
    }
    return
  }

  if (method === 'session/prompt') {
    const sid = params?.sessionId
    const session = sessions.get(sid)
    if (!session) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'unknown session' } })
      return
    }
    session.cancelled = false
    const text = promptTextOf(params)

    if (session.isFork) {
      const answer = `side-answer: ${text.split('\n').pop()}`
      notifyUpdate(sid, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: answer },
        messageId: 'side-1'
      })
      send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } })
      return
    }

    if (text.includes('fail-turn')) {
      send({ jsonrpc: '2.0', id, error: { code: -32001, message: 'simulated failure' } })
      return
    }

    if (text.includes('slow-stream')) {
      notifyUpdate(sid, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'working...' },
        messageId: 'slow-1'
      })
      const finish = () => {
        activeTimers.delete(sid)
        send({
          jsonrpc: '2.0',
          id,
          result: {
            stopReason: session.cancelled ? 'cancelled' : 'end_turn',
            usage: { inputTokens: 10, outputTokens: 5, cachedReadTokens: 0, cachedWriteTokens: 0 }
          }
        })
      }
      const interval = setInterval(() => {
        if (session.cancelled) {
          clearInterval(interval)
          finish()
        }
      }, 20)
      activeTimers.set(sid, interval)
      setTimeout(() => {
        clearInterval(interval)
        if (activeTimers.has(sid)) finish()
      }, 5000).unref?.()
      return
    }

    if (text.includes('ask-permission') && !skipPerms) {
      const toolCall = {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc-perm-1',
        name: 'run_command',
        args: { CommandLine: 'echo ALLOWED', toolSummary: 'Echo test' },
        rawInput: { CommandLine: 'echo ALLOWED', toolSummary: 'Echo test' },
        status: 'pending',
        kind: 'execute',
        title: 'echo ALLOWED'
      }
      notifyUpdate(sid, toolCall)
      const permId = String(nextPermNum++)
      new Promise((resolve) => {
        pendingPerms.set(permId, resolve)
        send({
          jsonrpc: '2.0',
          id: permId,
          method: 'session/request_permission',
          params: {
            sessionId: sid,
            toolCall,
            options: [
              { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
              { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
            ]
          }
        })
      }).then((result) => {
        const chosen = result?.outcome?.optionId
        const failed = chosen !== 'allow'
        notifyUpdate(sid, {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-perm-1',
          name: 'run_command',
          status: failed ? 'failed' : 'completed',
          rawInput: { CommandLine: 'echo ALLOWED', toolSummary: 'Echo test' },
          rawOutput: { output: failed ? 'denied' : 'ALLOWED\n', exit_code: failed ? 1 : 0 }
        })
        notifyUpdate(sid, {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: failed ? 'denied' : 'ran echo' },
          messageId: 'perm-reply-1'
        })
        send({
          jsonrpc: '2.0',
          id,
          result: {
            stopReason: 'end_turn',
            usage: {
              inputTokens: 100,
              outputTokens: 20,
              cachedReadTokens: 10,
              cachedWriteTokens: 0
            }
          }
        })
      })
      return
    }

    if (text.includes('use-tool')) {
      notifyUpdate(sid, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc-edit-1',
        name: 'edit_file',
        rawInput: { Path: '/tmp/foo.ts', Target: 'old line', Replacement: 'new line' },
        status: 'in_progress',
        kind: 'edit',
        title: 'File foo.ts'
      })
      notifyUpdate(sid, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc-edit-1',
        name: 'edit_file',
        rawInput: { Path: '/tmp/foo.ts', Target: 'old line', Replacement: 'new line' },
        status: 'completed',
        kind: 'edit',
        content: [
          {
            type: 'diff',
            path: '/tmp/foo.ts',
            oldText: 'a\nold line\nb\n',
            newText: 'a\nnew line\nb\n'
          }
        ]
      })
      notifyUpdate(sid, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Edited foo.ts.' },
        messageId: 'tool-reply-1'
      })
      send({
        jsonrpc: '2.0',
        id,
        result: {
          stopReason: 'end_turn',
          usage: { inputTokens: 50, outputTokens: 15, cachedReadTokens: 0, cachedWriteTokens: 0 }
        }
      })
      return
    }

    notifyUpdate(sid, {
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'Thinking briefly.' },
      messageId: 'think-1'
    })
    notifyUpdate(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `echo: ${text}` },
      messageId: 'msg-1'
    })
    notifyUpdate(sid, {
      sessionUpdate: 'usage_update',
      used: 1234,
      size: 1048576,
      _meta: {
        antigravity: {
          turnUsage: {
            inputTokens: 1000,
            outputTokens: 234,
            cachedReadTokens: 50,
            cachedWriteTokens: 0
          }
        }
      }
    })
    send({
      jsonrpc: '2.0',
      id,
      result: {
        stopReason: 'end_turn',
        usage: { inputTokens: 1000, outputTokens: 234, cachedReadTokens: 50, cachedWriteTokens: 0 }
      }
    })
  }
})
