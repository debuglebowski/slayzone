/**
 * Plan Phase 1 ("never lose anything") at the transport: process generations,
 * the insert-only log, live vs saved events, the resume guard, the outbox and
 * the tool-aware watchdog — driven through the real transport with fake
 * children speaking Claude's stream-json.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import * as mgr from './chat-transport-manager'
import { childProcessToHandle } from './chat-proc-handle'

interface Fake {
  child: ChildProcess
  emitter: EventEmitter
  stdout: PassThrough
  stderr: PassThrough
  /** Every stdin line, parsed. */
  stdin: Array<Record<string, unknown>>
  kills: string[]
  exit(code: number | null, signal?: string | null): void
}

/** `answerProbe`: the CLI's input loop is alive and answers the watchdog's `mcp_status`. */
function fake(opts: { exitOnKill?: boolean; answerProbe?: boolean } = {}): Fake {
  const emitter = new EventEmitter()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  emitter.once('exit', (code, signal) => {
    const drained = Promise.all(
      [stdout, stderr].map((stream) =>
        stream.readableEnded
          ? Promise.resolve()
          : new Promise<void>((resolve) => stream.once('end', resolve))
      )
    )
    stdout.end()
    stderr.end()
    void drained.then(() => emitter.emit('close', code, signal))
  })
  const stdin: Array<Record<string, unknown>> = []
  const kills: string[] = []
  let buf = ''
  const child = Object.assign(emitter, {
    stdout,
    stderr,
    stdin: {
      write: (s: string, cb?: (err?: Error | null) => void) => {
        buf += s
        let i = buf.indexOf('\n')
        while (i !== -1) {
          const msg = JSON.parse(buf.slice(0, i)) as Record<string, unknown>
          stdin.push(msg)
          buf = buf.slice(i + 1)
          const request = msg.request as { subtype?: string } | undefined
          if (
            opts.answerProbe &&
            msg.type === 'control_request' &&
            request?.subtype === 'mcp_status'
          )
            setImmediate(() =>
              stdout.write(
                JSON.stringify({
                  type: 'control_response',
                  response: { subtype: 'success', request_id: msg.request_id, response: {} }
                }) + '\n'
              )
            )
          i = buf.indexOf('\n')
        }
        cb?.()
        return true
      }
    },
    pid: 4242,
    kill: (sig?: string) => {
      kills.push(sig ?? 'SIGTERM')
      if (opts.exitOnKill) setImmediate(() => emitter.emit('exit', null, sig ?? 'SIGTERM'))
      return true
    }
  }) as unknown as ChildProcess
  return {
    child,
    emitter,
    stdout,
    stderr,
    stdin,
    kills,
    exit: (code, signal = null) => emitter.emit('exit', code, signal)
  }
}

const line = (fakeChild: Fake, obj: unknown): void => {
  fakeChild.stdout.write(JSON.stringify(obj) + '\n')
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const userMessages = (f: Fake): Array<Record<string, unknown>> =>
  f.stdin.filter((m) => m.type === 'user')

const init = (sessionId: string) => ({
  type: 'system',
  subtype: 'init',
  session_id: sessionId,
  model: 'haiku',
  cwd: '/tmp',
  tools: [],
  claude_code_version: '2.1.312'
})
const text = (t: string, id = 'msg_1') => ({
  type: 'assistant',
  message: { id, content: [{ type: 'text', text: t }] }
})
const toolUse = (id: string, input: Record<string, unknown>) => ({
  type: 'assistant',
  message: { id: 'msg_t', content: [{ type: 'tool_use', id, name: 'Bash', input }] }
})
const success = (numTurns = 1) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 1,
  duration_api_ms: 1,
  num_turns: numTurns,
  total_cost_usd: 0,
  result: 'ok'
})
const lifecycle = (uuid: string, state: string) => ({
  type: 'command_lifecycle',
  command_uuid: uuid,
  state
})

interface Harness {
  fakes: Fake[]
  /** Every broadcast: saved (no `live`) and live. */
  broadcasts: Array<{ kind: string; seq: number; live?: number; event: AgentEvent }>
  /** Rows written to the store, in write order. */
  rows: Array<{ seq: number; event: AgentEvent }>
  clashes: number
  exits: number
  /** Each spawn's CLI args, in spawn order. */
  spawnArgs: string[][]
}

function harness(
  opts: {
    exitOnKill?: boolean
    answerProbe?: boolean
    timings?: { startingBoundMs: number; runningStallMs: number; killGraceMs: number }
    alive?: () => boolean
    suspendClock?: { lastResumeAt(): number }
  } = {}
): Harness {
  mgr.__resetForTests()
  const h: Harness = { fakes: [], broadcasts: [], rows: [], clashes: 0, exits: 0, spawnArgs: [] }
  const seen = new Set<number>()
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_binary, args) => {
      const f = fake({ exitOnKill: opts.exitOnKill, answerProbe: opts.answerProbe })
      h.fakes.push(f)
      h.spawnArgs.push([...args])
      setImmediate(() => f.emitter.emit('spawn'))
      return f.child
    },
    broadcastEvent: (_tab, event, seq, live) =>
      h.broadcasts.push({ kind: event.kind, seq, ...(live !== undefined ? { live } : {}), event }),
    broadcastExit: () => {
      h.exits++
    },
    broadcastStateChange: () => {},
    eventStore: {
      insert: async (_tab, seq, event) => {
        if (seen.has(seq)) {
          h.clashes++
          return 'clash'
        }
        seen.add(seq)
        h.rows.push({ seq, event })
        return 'inserted'
      },
      ...mgr.memoryChatEventReads(() => [...h.rows].sort((a, b) => a.seq - b.seq))
    },
    ...(opts.alive ? { isProcessAlive: opts.alive } : {}),
    ...(opts.timings ? { watchdogTimings: opts.timings } : {}),
    ...(opts.suspendClock ? { suspendClock: opts.suspendClock } : {})
  })
  return h
}

const OPTS = {
  tabId: 'tab',
  taskId: 'task',
  mode: 'claude-chat',
  cwd: '/tmp',
  conversationId: null as string | null,
  providerFlags: [] as string[]
}

async function start(over: Partial<typeof OPTS> = {}): Promise<void> {
  await mgr.hydrateSession({ ...OPTS, ...over })
  await mgr.ensureSpawned(OPTS.tabId)
}

const saved = (h: Harness): AgentEvent[] =>
  h.broadcasts.filter((b) => b.live === undefined).map((b) => b.event)

afterEach(() => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
})

// ---- 1.1 generations ----

test('a replaced process: nothing it says after the respawn reaches the history or the screen', async () => {
  const h = harness({ exitOnKill: true })
  await start()
  const old = h.fakes[0]
  await mgr.respawn(OPTS.tabId, { ...OPTS })
  expect(h.fakes).toHaveLength(2)
  const before = h.broadcasts.length
  // The old process's late output (it was writing when it was replaced).
  line(old, text('late words from the old process', 'msg_old'))
  old.stderr.write('old stderr\n')
  await wait(150)
  expect(h.broadcasts.slice(before)).toEqual([])
  expect(h.rows.some((r) => JSON.stringify(r.event).includes('old process'))).toBe(false)
})

test('a respawn waits for the old process to exit (SIGKILL after the grace) before starting the next', async () => {
  const h = harness()
  await start()
  const old = h.fakes[0]
  const respawned = mgr.respawn(OPTS.tabId, { ...OPTS })
  await wait(50)
  expect(old.kills).toEqual(['SIGTERM'])
  expect(h.fakes).toHaveLength(1)
  await wait(2100)
  expect(old.kills).toEqual(['SIGTERM', 'SIGKILL'])
  old.exit(null, 'SIGKILL')
  await respawned
  expect(h.fakes).toHaveLength(2)
}, 10_000)

test('seqs are the tab’s: a respawn never re-uses one, nothing is overwritten', async () => {
  const h = harness({ exitOnKill: true })
  await start()
  await mgr.sendUserMessage(OPTS.tabId, 'one')
  line(h.fakes[0], init('s1'))
  line(h.fakes[0], text('reply one'))
  await wait(30)
  await mgr.respawn(OPTS.tabId, { ...OPTS })
  await mgr.sendUserMessage(OPTS.tabId, 'two')
  line(h.fakes[1], init('s1'))
  line(h.fakes[1], text('reply two', 'msg_2'))
  await wait(30)
  const seqs = h.rows.map((r) => r.seq)
  expect(h.clashes).toBe(0)
  expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
  expect(new Set(seqs).size).toBe(seqs.length)
})

test('Codex-style late result after exit is dropped (the session stays dead, not error)', async () => {
  const h = harness()
  await start()
  const f = h.fakes[0]
  f.exit(0)
  await wait(10)
  // A late line from the dead process (e.g. a teardown-time result).
  line(f, success())
  await wait(50)
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('dead')
  expect(saved(h).filter((e) => e.kind === 'result')).toEqual([])
})

// ---- N1 / 1.5 outbox ----

test('the message that lazily starts the agent reaches it (ready before the write)', async () => {
  const h = harness()
  await mgr.hydrateSession({ ...OPTS })
  const sent = await mgr.dispatchUserMessage(OPTS.tabId, {
    id: 'm-first',
    content: [{ type: 'text', text: 'first message' }]
  })
  expect(sent.state).toBe('queued')
  await wait(50)
  expect(userMessages(h.fakes[0])).toEqual([
    { type: 'user', uuid: 'm-first', message: { role: 'user', content: 'first message' } }
  ])
})

test('delivery states come from the CLI: queued → delivered, completed → answered (saved)', async () => {
  const h = harness()
  await start()
  await mgr.dispatchUserMessage(OPTS.tabId, { id: 'm1', content: [{ type: 'text', text: 'hi' }] })
  const f = h.fakes[0]
  line(f, lifecycle('m1', 'queued'))
  line(f, lifecycle('m1', 'started'))
  line(f, init('s1'))
  line(f, text('hello'))
  line(f, lifecycle('m1', 'completed'))
  line(f, success())
  // `answered` lands once the turn's result is saved: wait for it, not a fixed time
  // (30 ms was too short on a loaded CI runner). An extra or reordered state still fails.
  const states = () =>
    h.broadcasts
      .filter((b) => b.kind === 'user-message-delivery')
      .map((b) => [(b.event as { state: string }).state, b.live !== undefined])
  await vi.waitFor(() => expect(states().length).toBeGreaterThanOrEqual(3), {
    timeout: 5_000,
    interval: 5
  })
  await wait(30) // a late, unexpected 4th state still shows up below
  expect(states()).toEqual([
    ['sending', true],
    ['delivered', false],
    ['answered', false]
  ])
  expect(h.rows.some((r) => r.event.kind === 'command-lifecycle')).toBe(false)
})

test('a process that dies before confirming fails the message, visibly', async () => {
  const h = harness()
  await start()
  await mgr.dispatchUserMessage(OPTS.tabId, { id: 'm1', content: [{ type: 'text', text: 'hi' }] })
  h.fakes[0].exit(1)
  await wait(30)
  const failed = saved(h).find((e) => e.kind === 'user-message-delivery' && e.state === 'failed')
  expect(failed).toBeTruthy()
})

test('a start failure is a typed error in the chat and fails the message', async () => {
  harness()
  mgr.setTransportDepsForTests({
    whichBinary: async () => null,
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const errors: AgentEvent[] = []
  mgr.configureTransport({ broadcastEvent: (_t, e) => errors.push(e) })
  await mgr.hydrateSession({ ...OPTS })
  await mgr.dispatchUserMessage(OPTS.tabId, { id: 'm1', content: [{ type: 'text', text: 'hi' }] })
  await wait(50)
  expect(errors.find((e) => e.kind === 'error')).toMatchObject({
    detail: { code: 'cli-not-installed', binary: 'claude' }
  })
  expect(errors.find((e) => e.kind === 'user-message-delivery')).toMatchObject({
    id: 'm1',
    state: 'failed'
  })
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('dead')
})

// ---- 1.4 resume guard ----

test('failed resume: the fresh start receives the user’s message (same id), history kept', async () => {
  const h = harness({ exitOnKill: true })
  let invalid = 0
  await mgr.hydrateSession({ ...OPTS, conversationId: 'gone', onInvalidResume: () => invalid++ })
  await mgr.dispatchUserMessage(OPTS.tabId, {
    id: 'm1',
    content: [{ type: 'text', text: 'hello again' }]
  })
  await wait(30)
  const first = h.fakes[0]
  first.stderr.write('No conversation found with session ID: gone\n')
  line(first, {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    num_turns: 0,
    result: 'No conversation found with session ID: gone'
  })
  await wait(150)
  first.exit(1)
  await wait(200)
  expect(invalid).toBe(1)
  expect(h.fakes).toHaveLength(2)
  expect(userMessages(h.fakes[1])).toEqual([
    { type: 'user', uuid: 'm1', message: { role: 'user', content: 'hello again' } }
  ])
  // Withheld: the failure itself. Shown: the notice and the message (once).
  const kinds = saved(h).map((e) => e.kind)
  expect(kinds).not.toContain('stderr')
  expect(kinds).not.toContain('process-exit')
  expect(kinds).toContain('notice')
  expect(kinds.filter((k) => k === 'user-message')).toHaveLength(1)
})

test('a resumed first turn that fails for another reason shows the error', async () => {
  const h = harness()
  await mgr.hydrateSession({ ...OPTS, conversationId: 'exists' })
  await mgr.dispatchUserMessage(OPTS.tabId, { id: 'm1', content: [{ type: 'text', text: 'hi' }] })
  // Condition waits, not fixed sleeps: a loaded runner outlasts any fixed delay.
  await vi.waitFor(() => expect(h.fakes).toHaveLength(1), { timeout: 5_000, interval: 5 })
  const f = h.fakes[0]
  line(f, init('exists'))
  line(f, {
    type: 'result',
    subtype: 'success',
    is_error: true,
    num_turns: 1,
    result: 'Invalid API key · Please run /login'
  })
  await vi.waitFor(
    () =>
      expect(saved(h).find((e) => e.kind === 'result')).toMatchObject({
        isError: true,
        text: 'Invalid API key · Please run /login'
      }),
    { timeout: 5_000, interval: 5 }
  )
  expect(h.fakes).toHaveLength(1)
})

// ---- 1.3 live vs saved ----

test('streaming fragments are live only; one saved event per block; the replay snapshot redraws an open block', async () => {
  const h = harness()
  await start()
  const f = h.fakes[0]
  const se = (event: unknown) => ({ type: 'stream_event', event })
  line(f, se({ type: 'message_start', message: { id: 'msg_s' } }))
  line(f, se({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }))
  line(f, se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } }))
  line(f, se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } }))
  await wait(30)
  expect(h.rows.some((r) => r.event.kind.startsWith('stream-'))).toBe(false)
  const replay = await mgr.getReplay(OPTS.tabId, -1)
  expect(replay.live.events.at(-1)).toMatchObject({ kind: 'stream-block-delta', text: 'Hello' })
  expect(replay.live.afterSeq).toBe(replay.events.at(-1)!.seq)
  // Claude's consolidated block, then the stop.
  line(f, text('Hello', 'msg_s'))
  line(f, se({ type: 'content_block_stop', index: 0 }))
  line(f, se({ type: 'message_stop' }))
  await wait(30)
  expect(h.rows.filter((r) => r.event.kind === 'assistant-text')).toHaveLength(1)
  // Nothing streaming is left open (the server's turn status stays, by design).
  expect(
    (await mgr.getReplay(OPTS.tabId, -1)).live.events.filter((e) => e.kind !== 'turn-status')
  ).toEqual([])
  const live = h.broadcasts.filter((b) => b.live !== undefined)
  expect(live.every((b, i) => i === 0 || b.live! > live[i - 1].live!)).toBe(true)
})

// ---- 1.6 tool-aware watchdog ----

test('a silent tool call within its own timeout is not killed; a silent turn without one is', async () => {
  const h = harness({
    timings: { startingBoundMs: 5000, runningStallMs: 150, killGraceMs: 50 },
    alive: () => true
  })
  await start()
  const f = h.fakes[0]
  await mgr.dispatchUserMessage(OPTS.tabId, {
    id: 'm1',
    content: [{ type: 'text', text: 'build' }]
  })
  line(f, toolUse('toolu_1', { command: 'sleep 600', timeout: 600_000 }))
  await wait(600)
  expect(f.kills).toEqual([])
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('running')
  // Tool returns; the turn then goes silent with nothing open → stall → killed.
  line(f, {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }] }
  })
  await wait(400)
  expect(f.kills[0]).toBe('SIGTERM')
  expect(saved(h).some((e) => e.kind === 'notice' && e.code === 'watchdog-killed')).toBe(true)
})

// Task aee8264f: Claude prints nothing while the model writes a tool input (a big
// HTML file took longer than the silence window), so healthy turns were killed and
// every "Resume" was killed again. The CLI still answers a control request.
test('a silent Claude turn whose CLI answers the liveness probe is not killed', async () => {
  const h = harness({
    answerProbe: true,
    timings: { startingBoundMs: 5000, runningStallMs: 150, killGraceMs: 50 },
    alive: () => true
  })
  await start()
  const f = h.fakes[0]
  await mgr.dispatchUserMessage(OPTS.tabId, {
    id: 'm1',
    content: [{ type: 'text', text: 'write the big file' }]
  })
  await wait(700)
  expect(f.kills).toEqual([])
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('running')
  const probes = f.stdin.filter(
    (m) =>
      m.type === 'control_request' && (m.request as { subtype?: string }).subtype === 'mcp_status'
  )
  expect(probes.length).toBeGreaterThanOrEqual(2)
  expect(saved(h).some((e) => e.kind === 'notice' && e.code === 'watchdog-killed')).toBe(false)
  // The write lands: the turn ends normally.
  line(f, toolUse('toolu_1', { command: 'cat > big.html <<EOF ... EOF' }))
  line(f, {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }
  })
  line(f, success())
  await vi.waitFor(() => expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('idle'))
  expect(f.kills).toEqual([])
})

test('a turn frozen by host sleep is not judged on wake: it gets a fresh silence window', async () => {
  let resumeAt = 0
  const h = harness({
    timings: { startingBoundMs: 5000, runningStallMs: 300, killGraceMs: 50 },
    alive: () => true,
    suspendClock: { lastResumeAt: () => resumeAt }
  })
  await start()
  const f = h.fakes[0]
  await mgr.dispatchUserMessage(OPTS.tabId, {
    id: 'm1',
    content: [{ type: 'text', text: 'build' }]
  })
  await wait(200)
  // The host slept through most of the window and just woke: the silence before
  // now was never observed, so it is not the agent's.
  resumeAt = Date.now()
  await wait(250)
  expect(f.kills).toEqual([])
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('running')
  // Silent for a whole window this process WAS awake for: stuck.
  await wait(300)
  expect(f.kills[0]).toBe('SIGTERM')
})

test('a watchdog-killed agent restarts by itself, resuming its conversation', async () => {
  const h = harness({
    exitOnKill: true,
    timings: { startingBoundMs: 5000, runningStallMs: 150, killGraceMs: 50 },
    alive: () => true
  })
  await start()
  // The CLI confirms the conversation it was started with.
  const sessionId = h.spawnArgs[0][h.spawnArgs[0].indexOf('--session-id') + 1]
  line(h.fakes[0], init(sessionId))
  await wait(30)
  await mgr.dispatchUserMessage(OPTS.tabId, {
    id: 'm1',
    content: [{ type: 'text', text: 'build' }]
  })
  await wait(450)
  expect(h.fakes[0].kills[0]).toBe('SIGTERM')
  expect(h.fakes).toHaveLength(2)
  const resumeAt = h.spawnArgs[1].indexOf('--resume')
  expect(resumeAt).toBeGreaterThan(-1)
  expect(h.spawnArgs[1][resumeAt + 1]).toBe(sessionId)
  const notice = saved(h).find((e) => e.kind === 'notice' && e.code === 'watchdog-killed')
  expect(notice && 'text' in notice ? notice.text : '').toMatch(/restarted/)
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('idle')
})

test('an agent that keeps stalling is restarted at most twice in a row, then stays stopped', async () => {
  const h = harness({
    exitOnKill: true,
    timings: { startingBoundMs: 5000, runningStallMs: 150, killGraceMs: 50 },
    alive: () => true
  })
  await start()
  for (let i = 0; i < 3; i++) {
    line(h.fakes[i], init('s1'))
    await wait(30)
    await mgr.dispatchUserMessage(OPTS.tabId, {
      id: `m${i}`,
      content: [{ type: 'text', text: 'build' }]
    })
    await wait(450)
  }
  expect(h.fakes).toHaveLength(3)
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('dead')
  const notices = saved(h).filter((e) => e.kind === 'notice' && e.code === 'watchdog-killed')
  expect(notices).toHaveLength(3)
  expect(notices[2] && 'text' in notices[2] ? notices[2].text : '').not.toMatch(/restarted/)
})

test('routed process that never confirms its kill still reaches dead (no endless loop)', async () => {
  mgr.__resetForTests()
  const kills: string[] = []
  const emitter = new EventEmitter()
  const child = Object.assign(emitter, {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: { write: (_s: string, cb?: () => void) => (cb?.(), true) },
    pid: 0,
    kill: (sig?: string) => (kills.push(sig ?? 'SIGTERM'), true)
  }) as unknown as ChildProcess
  mgr.setTransportDepsForTests({
    backend: {
      spawn: async () => {
        setImmediate(() => emitter.emit('spawn'))
        return childProcessToHandle(child)
      }
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {},
    watchdogTimings: { startingBoundMs: 5000, runningStallMs: 100, killGraceMs: 50 }
  })
  await start()
  await mgr.dispatchUserMessage(OPTS.tabId, { id: 'm1', content: [{ type: 'text', text: 'hi' }] })
  await wait(600)
  expect(kills).toEqual(['SIGTERM', 'SIGKILL'])
  expect(mgr.getSessionTerminalState(OPTS.tabId)).toBe('dead')
})

// ---- 1.9 version notice ----

test('an untested (older) CLI version gets a notice, once', async () => {
  const h = harness()
  await start()
  line(h.fakes[0], { ...init('s1'), claude_code_version: '2.1.100' })
  line(h.fakes[0], { ...init('s1'), claude_code_version: '2.1.100' })
  await wait(30)
  const notices = saved(h).filter((e) => e.kind === 'notice' && e.code === 'cli-version-untested')
  expect(notices).toHaveLength(1)
  expect((notices[0] as { text: string }).text).toContain('Untested Claude Code version 2.1.100')
})

// The refusal comes back in milliseconds: before, during or after whatever else the
// restart waits for.
test.each([0, 5, 30])('a restart whose start fails after %i ms is one start', async (refusalMs) => {
  mgr.__resetForTests()
  const errors: AgentEvent[] = []
  let spawns = 0
  mgr.setTransportDepsForTests({
    // A computer that refuses: the handle exists, then reports the failed start.
    backend: {
      spawn: async () => {
        spawns++
        const emitter = new EventEmitter()
        const child = Object.assign(emitter, {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          stdin: { write: (_s: string, cb?: () => void) => (cb?.(), true) },
          pid: 0,
          kill: () => true
        }) as unknown as ChildProcess
        const handle = childProcessToHandle(child)
        handle.onError = (cb) => {
          setTimeout(() => cb(new Error('working folder is gone')), refusalMs)
          return { dispose: () => undefined }
        }
        return handle
      }
    },
    beforeSpawn: () => wait(15),
    broadcastEvent: (_t, e) => errors.push(e),
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  await mgr.hydrateSession({ ...OPTS })
  await expect(mgr.ensureSpawned(OPTS.tabId)).rejects.toThrow()
  expect(spawns).toBe(1)
  await expect(mgr.respawn(OPTS.tabId, { ...OPTS })).rejects.toThrow()
  await wait(60)
  expect(spawns).toBe(2)
  expect(errors.filter((e) => e.kind === 'error')).toHaveLength(2)
})

test('a respawn resumes the conversation the tab already confirmed, even before the DB has its id', async () => {
  const h = harness({ exitOnKill: true })
  const spawned: string[][] = []
  mgr.configureTransport({
    spawn: (_cmd, args) => {
      spawned.push(args)
      const f = fake({ exitOnKill: true })
      h.fakes.push(f)
      setImmediate(() => f.emitter.emit('spawn'))
      return f.child
    }
  })
  await start()
  const sessionId = spawned[0][spawned[0].indexOf('--session-id') + 1]
  await mgr.sendUserMessage(OPTS.tabId, 'hi')
  line(h.fakes[0], init(sessionId))
  await wait(30)
  // A model change rebuilt the opts from a DB that has no conversation id yet.
  await mgr.respawn(OPTS.tabId, { ...OPTS, conversationId: null })
  expect(spawned[1]).toContain('--resume')
  expect(spawned[1][spawned[1].indexOf('--resume') + 1]).toBe(sessionId)
})

test('a respawn of a tab whose conversation never started keeps its unused id', async () => {
  const h = harness({ exitOnKill: true })
  const spawned: string[][] = []
  mgr.configureTransport({
    spawn: (_cmd, args) => {
      spawned.push(args)
      const f = fake({ exitOnKill: true })
      h.fakes.push(f)
      setImmediate(() => f.emitter.emit('spawn'))
      return f.child
    }
  })
  await start()
  await mgr.respawn(OPTS.tabId, { ...OPTS, conversationId: null })
  expect(spawned[1]).not.toContain('--resume')
  expect(spawned[1][spawned[1].indexOf('--session-id') + 1]).toBe(
    spawned[0][spawned[0].indexOf('--session-id') + 1]
  )
})

test('an output gap on a routed agent: the torn line is dropped (never merged), a notice says so', async () => {
  const {
    transportHarness,
    fakeChild,
    startTab,
    until: waitUntil,
    sj,
    TAB_OPTS
  } = await import('./chat-transport-testkit')
  const f = fakeChild({ exitOnKill: true })
  let reportGap: ((g: { fromSeq: number; toSeq: number }) => void) | undefined
  const h = transportHarness({
    deps: {
      backend: {
        spawn: async () => {
          setImmediate(() => f.emitter.emit('spawn'))
          return {
            ...childProcessToHandle(f.child),
            onGap: (cb: (g: { fromSeq: number; toSeq: number }) => void) => {
              reportGap = cb
              return { dispose: () => undefined }
            }
          }
        }
      }
    }
  })
  await startTab()
  await waitUntil(() => reportGap !== undefined)
  f.stdout.write(JSON.stringify(sj.init('s1')) + '\n' + '{"type":"assistant","mess')
  await wait(5)
  reportGap!({ fromSeq: 4, toSeq: 6 })
  f.stdout.write('age":{"id":"lost"}}\n' + JSON.stringify(sj.text('after the gap')) + '\n')
  await waitUntil(() => h.saved().some((e) => e.kind === 'assistant-text'))
  const notices = h.saved().filter((e) => e.kind === 'notice')
  expect(notices).toContainEqual(expect.objectContaining({ code: 'output-gap', level: 'warning' }))
  const texts = h.saved().flatMap((e) => (e.kind === 'assistant-text' ? [e.text] : []))
  expect(texts).toEqual(['after the gap'])
  expect(h.saved().some((e) => e.kind === 'error')).toBe(false)
  await mgr.removeSession(TAB_OPTS.tabId)
})

test('an agent on a computer that cannot confirm writes: the chat says so once, with what to do', async () => {
  const {
    transportHarness,
    fakeChild,
    startTab,
    until: waitUntil,
    TAB_OPTS
  } = await import('./chat-transport-testkit')
  const f = fakeChild({ exitOnKill: true })
  let report: ((info: { computerId: string }) => void) | undefined
  const h = transportHarness({
    deps: {
      backend: {
        spawn: async () => {
          setImmediate(() => f.emitter.emit('spawn'))
          return {
            ...childProcessToHandle(f.child),
            onWritesUnconfirmed: (cb: (info: { computerId: string }) => void) => {
              report = cb
              return { dispose: () => undefined }
            }
          }
        }
      }
    }
  })
  await startTab()
  await waitUntil(() => report !== undefined)
  report!({ computerId: 'computer-1' })
  report!({ computerId: 'computer-1' })
  await waitUntil(() => h.saved().some((e) => e.kind === 'notice'))
  await wait(10)
  const notices = h.saved().filter((e) => e.kind === 'notice' && e.code === 'computer-outdated')
  expect(notices).toHaveLength(1)
  expect(notices[0]).toMatchObject({ level: 'warning' })
  expect((notices[0] as { text: string }).text).toContain('Settings')
  await mgr.removeSession(TAB_OPTS.tabId)
})

// The hub restores every chat that ran at shutdown in the computer's background
// lane. A user start of the same tab meanwhile joins that start — and must move it
// to the front of the queue instead of waiting its FIFO turn.
test('a user start joining a queued restore asks its computer to start it next', async () => {
  const {
    transportHarness,
    fakeChild,
    until: waitUntil,
    TAB_OPTS
  } = await import('./chat-transport-testkit')
  const f = fakeChild({ exitOnKill: true })
  const prioritized: string[] = []
  let release!: () => void
  const admitted = new Promise<void>((r) => {
    release = r
  })
  let spawns = 0
  transportHarness({
    deps: {
      backend: {
        prioritize: (sessionId: string) => {
          prioritized.push(sessionId)
        },
        // Waits for its admission slot until released.
        spawn: async () => {
          spawns++
          await admitted
          setImmediate(() => f.emitter.emit('spawn'))
          return childProcessToHandle(f.child)
        }
      }
    }
  })
  await mgr.hydrateSession({ ...TAB_OPTS, admission: 'background' })
  const restore = mgr.ensureSpawned(TAB_OPTS.tabId)
  // A restore joining a restore is not a reason to jump the queue.
  const again = mgr.ensureSpawned(TAB_OPTS.tabId)
  expect(prioritized).toEqual([])
  const user = mgr.ensureSpawned(TAB_OPTS.tabId, { prioritize: true })
  await waitUntil(() => prioritized.length === 1)
  expect(prioritized).toHaveLength(1)
  release()
  await Promise.all([restore, again, user])
  expect(spawns).toBe(1)
  // Up: a later user start has nothing to move.
  await mgr.ensureSpawned(TAB_OPTS.tabId, { prioritize: true })
  expect(prioritized).toHaveLength(1)
  await waitUntil(() => true)
  await mgr.removeSession(TAB_OPTS.tabId)
})

// A start still queued on its computer, replaced by a restart (the user's, or the
// hub's own on boot): stopping it cancels it there, and that cancellation is the
// stop we asked for — never "The agent couldn't start".
test('a queued start cancelled by a restart is not a start failure', async () => {
  const {
    transportHarness,
    fakeChild,
    until: waitUntil,
    TAB_OPTS
  } = await import('./chat-transport-testkit')
  const queued = fakeChild()
  const live = fakeChild({ exitOnKill: true })
  // The queued start never runs; its kill is answered by the computer's refusal.
  ;(queued.child as unknown as { kill: (s?: string) => boolean }).kill = () => {
    setImmediate(() =>
      queued.emitter.emit(
        'error',
        Object.assign(new Error('Process start was cancelled'), { syscall: 'spawn' })
      )
    )
    return true
  }
  let spawns = 0
  const h = transportHarness({
    deps: {
      backend: {
        spawn: async () => {
          spawns++
          if (spawns === 1) return childProcessToHandle(queued.child)
          setImmediate(() => live.emitter.emit('spawn'))
          return childProcessToHandle(live.child)
        }
      }
    }
  })
  await mgr.hydrateSession(TAB_OPTS)
  const first = mgr.ensureSpawned(TAB_OPTS.tabId).catch((err: unknown) => err)
  await waitUntil(() => spawns === 1)
  await mgr.respawn(TAB_OPTS.tabId, TAB_OPTS)
  await first
  expect(spawns).toBe(2)
  expect(h.saved().filter((e) => e.kind === 'error')).toEqual([])
  expect(h.states.at(-1)).toBe('idle')
  expect(h.states).not.toContain('dead')
  await mgr.removeSession(TAB_OPTS.tabId)
})
