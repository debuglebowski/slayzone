import http from 'node:http'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import type { ComputerConfig } from '../config'
import { createAgentHookServer } from './agent-hook'
import type { ComputerDialer } from './types'

interface Notify {
  method: string
  params: Record<string, unknown>
}

function makeCtx() {
  const notifies: Notify[] = []
  const dialer: ComputerDialer = {
    notify: (method, params) => {
      notifies.push({ method, params: (params ?? {}) as Record<string, unknown> })
      return true
    }
  }
  const config: ComputerConfig = {
    hubUrl: 'ws://localhost:0/computers',
    name: 'test',
    allowedRoots: [tmpdir()],
    capabilities: ['pty']
  }
  return { notifies, ctx: { dialer, config, log: () => {} } }
}

function post(url: string, body: string): Promise<{ status: number; body: string; type: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const req = http.request(
      {
        host: u.hostname,
        port: u.port,
        method: 'POST',
        path: u.pathname,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body)
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c as Buffer))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            type: String(res.headers['content-type'] ?? '')
          })
        )
      }
    )
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

describe('createAgentHookServer (computer loopback relay)', () => {
  it('binds a loopback /api/agent-hook URL and captures locally and relays sanitized lifecycle facts', async () => {
    const { notifies, ctx } = makeCtx()
    const server = await createAgentHookServer(ctx)
    try {
      // The bound URL is loopback (127.0.0.1) so the agent env can point at it.
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/agent-hook$/)

      const envelope = {
        ctx: { v: 1, taskId: 'task-1', agentId: 'claude-code', releaseChannel: 'stable' },
        raw: { hook_event_name: 'UserPromptSubmit', prompt: 'private prompt marker' },
        arg: null,
        agentId: 'claude-code'
      }
      const res = await post(server.url, JSON.stringify(envelope))

      // Fire-and-forget contract: always a fast 200 so the hook never blocks.
      expect(res.status).toBe(200)

      // Lifecycle facts preserve the hook state machine; prompt text stays local.
      const relayed = notifies.find((n) => n.method === 'event')
      expect(relayed).toBeDefined()
      expect(relayed!.params.name).toBe('agent-hook')
      expect(relayed!.params.payload).toMatchObject({
        agentId: 'claude-code',
        hookEvent: 'UserPromptSubmit',
        taskId: 'task-1'
      })
      expect(JSON.stringify(relayed)).not.toContain('private prompt marker')
    } finally {
      await server.close()
    }
  })

  it('says when a hook came from a warm agent it holds (fromWarm), never forwarding the agent’s own claim', async () => {
    const { notifies, ctx } = makeCtx()
    const asked: unknown[] = []
    const server = await createAgentHookServer(ctx, undefined, (hook) => {
      asked.push(hook)
      return hook.warmId === 'warm:1' ? 'warm:1' : null
    })
    try {
      const hook = (warmId: string) =>
        JSON.stringify({
          ctx: { v: 1, taskId: 'boot-task', agentId: 'claude-code', warmId },
          raw: { hook_event_name: 'SessionEnd' },
          agentId: 'claude-code'
        })
      await post(server.url, hook('warm:1'))
      await post(server.url, hook('warm:forged'))
      const relayed = notifies.filter((n) => n.method === 'event')
      expect(relayed).toHaveLength(2)
      expect(relayed[0]!.params.payload).toMatchObject({
        taskId: 'boot-task',
        hookEvent: 'SessionEnd',
        fromWarm: { warmId: 'warm:1' }
      })
      expect(relayed[1]!.params.payload).not.toHaveProperty('fromWarm')
      expect(JSON.stringify(relayed)).not.toContain('warm:forged')
      expect(asked[0]).toMatchObject({ warmId: 'warm:1', taskId: 'boot-task' })
    } finally {
      await server.close()
    }
  })

  it('acknowledges empty hooks without relaying arbitrary bodies', async () => {
    const { notifies, ctx } = makeCtx()
    const server = await createAgentHookServer(ctx)
    try {
      const res = await post(server.url, '')
      expect(res.status).toBe(200)
      // Malformed bodies have no lifecycle facts to forward.
      expect(notifies.some((n) => n.method === 'event')).toBe(false)
    } finally {
      await server.close()
    }
  })

  it('close() stops the listener (subsequent connects fail)', async () => {
    const { ctx } = makeCtx()
    const server = await createAgentHookServer(ctx)
    const url = server.url
    await server.close()
    await expect(post(url, '{}')).rejects.toBeTruthy()
  })

  it('still answers 200 when the ws relay (dialer.notify) throws (agent never blocks)', async () => {
    // The hook is fire-and-forget: even if the hub link is down / the dialer
    // throws, the loopback POST must return promptly so the agent TUI is never
    // blocked or shown an error. The relay failure is swallowed + logged.
    const logs: string[] = []
    const throwingDialer: ComputerDialer = {
      notify: () => {
        throw new Error('hub socket closed')
      }
    }
    const config: ComputerConfig = {
      hubUrl: 'ws://localhost:0/computers',
      name: 'test',
      allowedRoots: [tmpdir()],
      capabilities: ['pty']
    }
    const server = await createAgentHookServer({
      dialer: throwingDialer,
      config,
      log: (m) => logs.push(m)
    })
    try {
      const res = await post(
        server.url,
        JSON.stringify({ agentId: 'claude-code', taskId: 'task', hookEvent: 'Stop' })
      )
      expect(res.status).toBe(200)
      expect(logs.some((l) => l.includes('relay failed'))).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('ignores non-POST and non-hook paths with a fast 404 (no relay)', async () => {
    const { notifies, ctx } = makeCtx()
    const server = await createAgentHookServer(ctx)
    try {
      const u = new URL(server.url)
      const res = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          { host: u.hostname, port: u.port, method: 'GET', path: '/api/agent-hook' },
          (r) => {
            r.on('data', () => {})
            r.on('end', () => resolve(r.statusCode ?? 0))
          }
        )
        req.on('error', reject)
        req.end()
      })
      expect(res).toBe(404)
      expect(notifies.some((n) => n.method === 'event')).toBe(false)
    } finally {
      await server.close()
    }
  })
})

it('hook ack and relay wait for local durable capture; failed capture returns 503 without relay', async () => {
  const { ctx, notifies } = makeCtx()
  let release!: () => void, entered!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const capturing = new Promise<void>((resolve) => {
    entered = resolve
  })
  let fail = false
  const server = await createAgentHookServer(ctx, async () => {
    entered()
    await pending
    if (fail) throw new Error('native fence failed')
  })
  const payload = JSON.stringify({
    agentId: 'claude-code',
    taskId: 'task',
    hookEvent: 'UserPromptSubmit',
    prompt: 'private'
  })
  try {
    let acknowledged = false
    const request = post(server.url, payload).then((value) => {
      acknowledged = true
      return value
    })
    await capturing
    expect(acknowledged).toBe(false)
    expect(notifies).toEqual([])
    release()
    expect((await request).status).toBe(200)
    expect(notifies).toHaveLength(1)
    fail = true
    expect((await post(server.url, payload)).status).toBe(503)
    expect(notifies).toHaveLength(1)
  } finally {
    release()
    await server.close()
  }
})

describe('the Stop gate (report before you end a turn)', () => {
  const HOOK_OUTPUT = 'application/vnd.slayzone.hook-output+json'
  const envelope = (hookEvent: string, raw: Record<string, unknown> = {}) =>
    JSON.stringify({
      ctx: { v: 1, taskId: 'task-g', agentId: 'claude-code' },
      raw: { hook_event_name: hookEvent, session_id: 'sess-g', ...raw },
      arg: null,
      agentId: 'claude-code'
    })
  const block = { decision: 'block', reason: 'Report first.' }

  function gateCtx(answer: () => Promise<unknown>) {
    const base = makeCtx()
    const asked: Array<{ method: string; params: Record<string, unknown> }> = []
    base.ctx.dialer.request = (async (method: string, params?: unknown) => {
      asked.push({ method, params: params as Record<string, unknown> })
      return answer()
    }) as ComputerDialer['request']
    return { ...base, asked }
  }

  it('asks the hub with the sanitized hook and the turn age, and hands its block to the agent', async () => {
    const { ctx, asked, notifies } = gateCtx(async () => ({ output: block }))
    const server = await createAgentHookServer(ctx)
    try {
      await post(server.url, envelope('UserPromptSubmit', { prompt: 'private' }))
      expect(asked).toEqual([])
      const stop = await post(server.url, envelope('Stop'))
      expect(stop.status).toBe(200)
      expect(stop.type.startsWith(HOOK_OUTPUT)).toBe(true)
      expect(JSON.parse(stop.body)).toEqual(block)
      expect(asked).toHaveLength(1)
      expect(asked[0].method).toBe('agentHook.stopDecision')
      expect(asked[0].params.hook).toMatchObject({
        agentId: 'claude-code',
        hookEvent: 'Stop',
        taskId: 'task-g',
        sessionId: 'sess-g'
      })
      expect(typeof asked[0].params.turnAgeMs).toBe('number')
      expect(JSON.stringify(asked)).not.toContain('private')
      // The Stop still reaches the hub as a lifecycle event.
      expect(
        notifies
          .filter((n) => n.params.name === 'agent-hook')
          .map((n) => (n.params.payload as { hookEvent: string }).hookEvent)
      ).toEqual(['UserPromptSubmit', 'Stop'])
    } finally {
      await server.close()
    }
  })

  it('never asks for an unknown turn or a continued stop; a failing or older hub means no block', async () => {
    const { ctx, asked } = gateCtx(async () => {
      throw Object.assign(new Error('method not found'), { code: -32601 })
    })
    const server = await createAgentHookServer(ctx)
    try {
      const unknown = await post(server.url, envelope('Stop'))
      expect(unknown).toMatchObject({ status: 200, body: '{}' })
      expect(asked).toEqual([])
      await post(server.url, envelope('UserPromptSubmit'))
      const continued = await post(server.url, envelope('Stop', { stop_hook_active: true }))
      expect(continued.body).toBe('{}')
      expect(asked).toEqual([])
      const refused = await post(server.url, envelope('Stop'))
      expect(refused.status).toBe(200)
      expect(refused.type.startsWith(HOOK_OUTPUT)).toBe(false)
      expect(refused.body).toBe('{}')
      expect(asked).toHaveLength(1)
    } finally {
      await server.close()
    }
  })

  it('answers no block when the hub says so or answers something that is not a block', async () => {
    let answer: unknown = { output: null }
    const { ctx } = gateCtx(async () => answer)
    const server = await createAgentHookServer(ctx)
    try {
      await post(server.url, envelope('UserPromptSubmit'))
      expect((await post(server.url, envelope('Stop'))).body).toBe('{}')
      answer = { output: { decision: 'allow', reason: 'x' } }
      expect((await post(server.url, envelope('Stop'))).body).toBe('{}')
    } finally {
      await server.close()
    }
  })
})

describe('the mid-turn report nudge', () => {
  const HOOK_OUTPUT = 'application/vnd.slayzone.hook-output+json'
  const MIN = 60_000
  const envelope = (hookEvent: string, raw: Record<string, unknown> = {}) =>
    JSON.stringify({
      ctx: { v: 1, taskId: 'task-n', agentId: 'claude-code' },
      raw: { hook_event_name: hookEvent, session_id: 'sess-n', ...raw },
      arg: null,
      agentId: 'claude-code'
    })
  const nudge = {
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'Report.' }
  }

  function nudgeCtx(answer: () => Promise<unknown>) {
    const base = makeCtx()
    const asked: Array<{ method: string; params: Record<string, unknown> }> = []
    base.ctx.dialer.request = (async (method: string, params?: unknown) => {
      asked.push({ method, params: params as Record<string, unknown> })
      return answer()
    }) as ComputerDialer['request']
    return { ...base, asked }
  }

  it('asks the hub only once the turn is 10 minutes old, then as often as it says', async () => {
    let now = 1_000_000
    let answer: unknown = { output: nudge, recheckInMs: 10 * MIN }
    const { ctx, asked } = nudgeCtx(async () => answer)
    const server = await createAgentHookServer(ctx, undefined, undefined, { now: () => now })
    try {
      await post(server.url, envelope('UserPromptSubmit'))
      now += 9 * MIN
      const early = await post(server.url, envelope('PostToolUse', { tool_name: 'Bash' }))
      expect(early).toMatchObject({ status: 200, body: '{}' })
      expect(asked).toEqual([])
      now += 1 * MIN
      const due = await post(server.url, envelope('PostToolUse', { tool_name: 'Bash' }))
      expect(due.type.startsWith(HOOK_OUTPUT)).toBe(true)
      expect(JSON.parse(due.body)).toEqual(nudge)
      expect(asked).toHaveLength(1)
      expect(asked[0].method).toBe('agentHook.nudgeDecision')
      expect(asked[0].params.hook).toMatchObject({ hookEvent: 'PostToolUse', taskId: 'task-n' })
      expect(asked[0].params.turnAgeMs).toBe(10 * MIN)
      // Deferred: the hot path does not ask again within the window.
      now += 5 * MIN
      expect((await post(server.url, envelope('PostToolUse'))).body).toBe('{}')
      expect(asked).toHaveLength(1)
      // A "not yet" defers by what the hub says.
      now += 5 * MIN
      answer = { output: null, recheckInMs: 2 * MIN }
      expect((await post(server.url, envelope('PostToolUse'))).body).toBe('{}')
      expect(asked).toHaveLength(2)
      now += 1 * MIN
      await post(server.url, envelope('PostToolUse'))
      expect(asked).toHaveLength(2)
      now += 1 * MIN
      await post(server.url, envelope('PostToolUse'))
      expect(asked).toHaveLength(3)
    } finally {
      await server.close()
    }
  })

  it('an older or failing hub means no nudge, and no asking again for a window', async () => {
    let now = 0
    const { ctx, asked } = nudgeCtx(async () => {
      throw Object.assign(new Error('method not found'), { code: -32601 })
    })
    const server = await createAgentHookServer(ctx, undefined, undefined, { now: () => now })
    try {
      // An unknown turn is never asked about.
      now += 11 * MIN
      expect((await post(server.url, envelope('PostToolUse'))).body).toBe('{}')
      expect(asked).toEqual([])
      await post(server.url, envelope('UserPromptSubmit'))
      now += 11 * MIN
      const refused = await post(server.url, envelope('PostToolUse'))
      expect(refused.type.startsWith(HOOK_OUTPUT)).toBe(false)
      expect(refused.body).toBe('{}')
      expect(asked).toHaveLength(1)
      now += 5 * MIN
      await post(server.url, envelope('PostToolUse'))
      expect(asked).toHaveLength(1)
    } finally {
      await server.close()
    }
  })
})
