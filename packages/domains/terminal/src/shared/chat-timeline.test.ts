/**
 * Tests for chat-timeline reducer (correlation + pairing + in-flight).
 */
import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import { claudeCodeAdapter } from '../server/agents/claude-code-adapter'
import {
  initialState,
  reducer,
  isInFlight,
  isTurnOpen,
  isAwaitingUserQuestion,
  deriveLoadingLabel,
  selectActiveUserIds,
  selectFoldedIndexes,
  selectUsageSummary,
  selectConversationAttachmentBytes,
  selectBackgroundJobs,
  type ChatTimelineState,
  type TimelineItem
} from './chat-timeline'
import { selectPendingPrompts, selectPromptForTool, hasPendingPrompt } from './chat-prompts'
import { selectBackgroundSubAgents } from './background-sub-agents'
import { decodeTimelineState, encodeTimelineState } from './chat-timeline-checkpoint'

/** A test state holds every row: its timeline as plain items. */
const rowsOf = (s: { timeline: ReadonlyArray<TimelineItem | undefined> }): TimelineItem[] =>
  s.timeline as TimelineItem[]

const ev = {
  turnInit: (sessionId = 'sid-1'): AgentEvent => ({
    kind: 'turn-init',
    sessionId,
    model: 'opus',
    cwd: '/tmp',
    tools: []
  }),
  text: (id = 'msg-1', text = 'hello'): AgentEvent => ({
    kind: 'assistant-text',
    messageId: id,
    text
  }),
  call: (id = 't-1', name = 'Bash'): AgentEvent => ({
    kind: 'tool-call',
    id,
    name,
    input: {}
  }),
  result: (toolUseId = 't-1', isError = false): AgentEvent => ({
    kind: 'tool-result',
    toolUseId,
    isError,
    rawContent: 'done',
    structured: null
  }),
  turnResult: (): AgentEvent => ({
    kind: 'result',
    subtype: 'success',
    isError: false,
    durationMs: 100,
    durationApiMs: 50,
    numTurns: 1,
    totalCostUsd: 0.01,
    stopReason: 'end_turn',
    terminalReason: 'completed',
    text: 'ok',
    modelUsage: {},
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0
    },
    permissionDenials: []
  })
}

test('agent-plan: first update appends a plan card', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'agent-plan', steps: [{ step: 'a', status: 'pending' }] }
  })
  const plans = rowsOf(s).filter((i) => i.kind === 'plan')
  expect(plans.length).toBe(1)
})

test('agent-plan: consecutive updates in one turn collapse into a single card', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'agent-plan', steps: [{ step: 'a', status: 'pending' }] }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'agent-plan',
      steps: [
        { step: 'a', status: 'completed' },
        { step: 'b', status: 'inProgress' }
      ]
    }
  })
  const plans = rowsOf(s).filter((i) => i.kind === 'plan')
  expect(plans.length).toBe(1)
  const plan = plans[0]
  expect(plan.kind === 'plan' && plan.steps.length).toBe(2)
})

test('agent-plan: a new turn gets its own plan card', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'agent-plan', steps: [{ step: 'a', status: 'pending' }] }
  })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'next' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'agent-plan', steps: [{ step: 'b', status: 'pending' }] }
  })
  const plans = rowsOf(s).filter((i) => i.kind === 'plan')
  expect(plans.length).toBe(2)
})

test('call + result → one tool item with status done', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: ev.call('t-1', 'Bash') })
  s = reducer(s, { type: 'event', event: ev.result('t-1') })
  const tools = rowsOf(s).filter((i) => i.kind === 'tool')
  expect(tools.length).toBe(1)
  const only = tools[0]
  if (only.kind !== 'tool') throw new Error('wrong kind')
  expect(only.invocation.status).toBe('done')
  expect(only.invocation.result?.rawContent).toBe('done')
})

test('out-of-order: result before call still pairs', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: ev.result('t-late') })
  // Then a subsequent call with the same id (rare but possible) — reducer should not duplicate
  const tools = rowsOf(s).filter((i) => i.kind === 'tool')
  expect(tools.length).toBe(1)
  const only = tools[0]
  if (only.kind !== 'tool') throw new Error('wrong kind')
  expect(only.invocation.status).toBe('done')
})

test('tool-result with isError=true → status error', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: ev.call('e-1') })
  s = reducer(s, { type: 'event', event: ev.result('e-1', true) })
  const tools = rowsOf(s).filter((i) => i.kind === 'tool')
  if (tools[0].kind !== 'tool') throw new Error('wrong kind')
  expect(tools[0].invocation.status).toBe('error')
})

test('second turn-init does not duplicate session-start item', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('a') })
  s = reducer(s, { type: 'event', event: ev.turnInit('a') })
  s = reducer(s, { type: 'event', event: ev.turnInit('a') })
  const sessionStarts = rowsOf(s).filter((i) => i.kind === 'session-start')
  expect(sessionStarts.length).toBe(1)
})

test('inFlight: true after user-sent, false after result', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  expect(isInFlight(s)).toBe(false)
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  expect(isInFlight(s)).toBe(true)
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  expect(isInFlight(s)).toBe(false)
})

test('inFlight: queued send + result completes one turn → still in flight if next dispatched', () => {
  // Real flow: ChatPanel queues sends while inFlight; user-sent only dispatches when idle.
  // After result the queue drainer kicks the next send → user-sent fires → inFlight true again.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'first' })
  expect(isInFlight(s)).toBe(true)
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  expect(isInFlight(s)).toBe(false)
  s = reducer(s, { type: 'user-sent', text: 'second' })
  expect(isInFlight(s)).toBe(true)
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  expect(isInFlight(s)).toBe(false)
})

test('process-exit sets sessionEnded when sessionId matches current session', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-live') })
  s = reducer(s, { type: 'process-exit', sessionId: 'sid-live', code: 0, signal: null })
  expect(s.sessionEnded).toBe(true)
  expect(s.exitCode).toBe(0)
})

test('process-exit with mismatched sessionId is dropped (stale exit guard)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-current') })
  s = reducer(s, { type: 'process-exit', sessionId: 'sid-old', code: 137, signal: 'SIGKILL' })
  expect(s.sessionEnded).toBe(false)
  expect(s.exitCode).toBe(null)
})

test('process-exit before any turn-init is dropped (sessionId still null)', () => {
  let s = initialState()
  s = reducer(s, { type: 'process-exit', sessionId: 'sid-zombie', code: 0, signal: null })
  expect(s.sessionEnded).toBe(false)
})

// ---- drift recovery (orphaned-turn self-heal) -----------------------------

test('drift recovery: replay w/ orphaned mid-buffer user-message self-heals', () => {
  // Real bug: app crashed mid-turn at seq 3 → no result/interrupted persisted.
  // User sent more turns later (135, 138, 177, 184) all completed cleanly.
  // Without self-heal, replay leaves userMessagesSent=4 / resultCount=3 → stuck "Writing…".
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  // Turn 1: user-message, never terminated (mid-turn crash).
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'turn 1' } })
  expect(isInFlight(s)).toBe(true)
  // Turn 2: arrives next. Healer must close turn 1 before counting turn 2.
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'turn 2' } })
  expect(isInFlight(s)).toBe(true) // turn 2 still in flight
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  expect(isInFlight(s)).toBe(false)
  // Synthetic interrupted from heal must be visible between the two user-text rows.
  const kinds = rowsOf(s).map((it) => it.kind)
  const u1 = kinds.indexOf('user-text')
  const interrupted = kinds.indexOf('interrupted', u1)
  const u2 = kinds.indexOf('user-text', interrupted)
  expect(u1 >= 0).toBe(true)
  expect(interrupted > u1).toBe(true)
  expect(u2 > interrupted).toBe(true)
})

test('drift recovery: process-exit mid-stream balances counters + clears openBlocks', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-A') })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm1' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'partial' }
  })
  expect(isInFlight(s)).toBe(true)
  expect(s.openBlocks.size).toBe(1)
  // Process dies before stream-message-stop / result.
  s = reducer(s, {
    type: 'event',
    event: { kind: 'process-exit', code: null, signal: 'SIGKILL' }
  })
  expect(isInFlight(s)).toBe(false)
  expect(s.openBlocks.size).toBe(0)
  expect(s.currentStreamMessageId).toBe(null)
  expect(s.sessionEnded).toBe(true)
})

test('drift recovery: result clears stranded openBlocks (missing stream-message-stop)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm1' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'response' }
  })
  expect(s.openBlocks.size).toBe(1)
  // Result arrives without stream-message-stop (e.g. SDK closes stream abruptly).
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  expect(s.openBlocks.size).toBe(0)
  expect(s.currentStreamMessageId).toBe(null)
  // inFlight is the gate that suppresses the indicator; label still falls back to
  // tail-text per the sticky-label policy, but it's never read while !inFlight.
  expect(isInFlight(s)).toBe(false)
})

test('drift recovery: optimistic user-sent over orphaned prior turn heals first', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'turn 1' } })
  // Live path: user clicks send while inFlight stuck from drift.
  s = reducer(s, { type: 'user-sent', text: 'turn 2' })
  // Heal closed turn 1 (resultCount bumped to match userMessagesSent), then optimistic
  // bumped userMessagesSent again. So drift = 1 (just for the new turn).
  expect(s.userMessagesSent - s.resultCount).toBe(1)
  const interrupted = rowsOf(s).filter((it) => it.kind === 'interrupted')
  expect(interrupted.length).toBe(1)
})

test('drift recovery: idempotent — replay produces same state regardless of order', () => {
  // Replay-determinism guard: the heal logic must not introduce divergence
  // between live application and cold replay of the same buffer.
  const events: AgentEvent[] = [
    ev.turnInit(),
    { kind: 'user-message', text: 'orphan' }, // never terminated
    { kind: 'user-message', text: 'next' }, // triggers heal
    ev.turnResult()
  ]
  let live = initialState()
  for (const e of events) live = reducer(live, { type: 'event', event: e })
  let replay = initialState()
  for (const e of events) replay = reducer(replay, { type: 'event', event: e })
  const strip = (t: TimelineItem[]): unknown =>
    JSON.stringify(t, (k, v) => (k === 'timestamp' ? 0 : v))
  expect(strip(rowsOf(live))).toBe(strip(rowsOf(replay)))
  expect(isInFlight(live)).toBe(false)
})

test('replay determinism: live vs getBuffer yields identical timeline (timestamp-stripped)', () => {
  const events: AgentEvent[] = [
    ev.turnInit(),
    ev.text('m-1', 'hi'),
    ev.call('t-1', 'Read'),
    ev.result('t-1'),
    ev.text('m-2', 'done'),
    ev.turnResult()
  ]
  let live = initialState()
  for (const e of events) live = reducer(live, { type: 'event', event: e })
  let replay = initialState()
  for (const e of events) replay = reducer(replay, { type: 'event', event: e })
  // Timestamps are Date.now() — reducer is otherwise deterministic. Strip timestamps for structural comparison.
  const strip = (t: TimelineItem[]): unknown =>
    JSON.stringify(t, (k, v) => (k === 'timestamp' ? 0 : v))
  expect(strip(rowsOf(live))).toBe(strip(rowsOf(replay)))
})

test('thinking event → thinking timeline item', () => {
  let s = initialState()
  s = reducer(s, {
    type: 'event',
    event: { kind: 'assistant-thinking', messageId: 'm', text: '', hasSignature: true }
  })
  const thinking = rowsOf(s).filter((i) => i.kind === 'thinking')
  expect(thinking.length).toBe(1)
  if (thinking[0].kind !== 'thinking') throw new Error('wrong')
  expect(thinking[0].hasSignature).toBe(true)
})

test('unknown event is dropped from timeline', () => {
  let s = initialState()
  s = reducer(s, {
    type: 'event',
    event: { kind: 'unknown', reason: 'unknown-type', raw: { type: 'speculative' } }
  })
  const unknown = rowsOf(s).filter((i) => i.kind === 'unknown')
  expect(unknown.length).toBe(0)
})

test('reset race: stale exit between reset and new turn-init is dropped at reducer', () => {
  // Timeline simulating a Reset click:
  // 1. Client dispatches `reset` → state cleared.
  // 2. Old session's late exit (sessionId='old-sid') arrives.
  // 3. New session spawns, turn-init('new-sid') arrives.
  // The reducer drops the stale exit because state.sessionId is null right after reset,
  // so sessionEnded never flips on. Belt-and-suspenders alongside the main-side guard
  // that already swallows stale exits when sessions.get(tabId) !== dyingSession.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('old-sid') })
  s = reducer(s, { type: 'event', event: ev.text('m-1', 'from old session') })

  s = reducer(s, { type: 'reset' })
  expect(s.sessionEnded).toBe(false)

  // Stale exit from old session arrives — state.sessionId is null → dropped.
  s = reducer(s, { type: 'process-exit', sessionId: 'old-sid', code: 0, signal: null })
  expect(s.sessionEnded).toBe(false)

  // New session's turn-init arrives.
  s = reducer(s, { type: 'event', event: ev.turnInit('new-sid') })
  expect(s.sessionEnded).toBe(false)
  expect(s.sessionStarted).toBe(true)
  expect(s.sessionId).toBe('new-sid')
})

test('stream deltas build text item incrementally', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'msg-x' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'Hel' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'lo wor' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'ld' }
  })
  s = reducer(s, { type: 'event', event: { kind: 'stream-block-stop', blockIndex: 0 } })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-stop' } })
  const texts = rowsOf(s).filter((i) => i.kind === 'text')
  expect(texts.length).toBe(1)
  if (texts[0].kind !== 'text') throw new Error('wrong')
  expect(texts[0].text).toBe('Hello world')
})

test('atomic assistant-text is suppressed when messageId was streamed', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'msg-x' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'streamed' }
  })
  s = reducer(s, { type: 'event', event: { kind: 'stream-block-stop', blockIndex: 0 } })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-stop' } })
  // Final atomic event arrives — should NOT duplicate the text item.
  s = reducer(s, { type: 'event', event: ev.text('msg-x', 'streamed') })
  const texts = rowsOf(s).filter((i) => i.kind === 'text')
  expect(texts.length).toBe(1)
})

test('atomic assistant-text still appears when no streaming happened (fallback)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: ev.text('msg-y', 'atomic only') })
  const texts = rowsOf(s).filter((i) => i.kind === 'text')
  expect(texts.length).toBe(1)
  if (texts[0].kind !== 'text') throw new Error('wrong')
  expect(texts[0].text).toBe('atomic only')
})

test('tool_use input_json deltas accumulate + parse on block-stop', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'msg-z' } })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'stream-block-start',
      blockIndex: 0,
      blockType: 'tool_use',
      toolUseId: 't-1',
      toolName: 'Read'
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'stream-block-delta',
      blockIndex: 0,
      deltaType: 'input_json',
      text: '{"path":'
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'stream-block-delta',
      blockIndex: 0,
      deltaType: 'input_json',
      text: '"/etc/hosts"}'
    }
  })
  s = reducer(s, { type: 'event', event: { kind: 'stream-block-stop', blockIndex: 0 } })
  const tools = rowsOf(s).filter((i) => i.kind === 'tool')
  expect(tools.length).toBe(1)
  if (tools[0].kind !== 'tool') throw new Error('wrong')
  expect(tools[0].invocation.name).toBe('Read')
  expect((tools[0].invocation.input as { path?: string }).path).toBe('/etc/hosts')
})

test('empty text block (start + stop, no delta) does not leave placeholder', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'msg-empty' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, { type: 'event', event: { kind: 'stream-block-stop', blockIndex: 0 } })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-stop' } })
  const texts = rowsOf(s).filter((i) => i.kind === 'text')
  expect(texts.length).toBe(0)
})

test('atomic fallback fires when stream produced no content for messageId', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'msg-fb' } })
  // No deltas, just stream-stop — stream produced nothing.
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-stop' } })
  // Atomic arrives with content — should render since stream didn't mark messageId streamed.
  s = reducer(s, { type: 'event', event: ev.text('msg-fb', 'atomic content') })
  const texts = rowsOf(s).filter((i) => i.kind === 'text')
  expect(texts.length).toBe(1)
  if (texts[0].kind !== 'text') throw new Error('wrong')
  expect(texts[0].text).toBe('atomic content')
})

test('result.copyText aggregates assistant text from this turn', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hey' })
  s = reducer(s, { type: 'event', event: ev.text('m-1', 'First reply.') })
  s = reducer(s, { type: 'event', event: ev.call('t-1', 'Bash') })
  s = reducer(s, { type: 'event', event: ev.result('t-1') })
  s = reducer(s, { type: 'event', event: ev.text('m-2', 'Second reply.') })
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  const results = rowsOf(s).filter((i) => i.kind === 'result')
  expect(results.length).toBe(1)
  if (results[0].kind !== 'result') throw new Error('wrong')
  expect(results[0].copyText).toBe('First reply.\n\nSecond reply.')
})

test('result.copyText null when turn has no assistant text (tool-only)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'do it' })
  s = reducer(s, { type: 'event', event: ev.call('t-1', 'Bash') })
  s = reducer(s, { type: 'event', event: ev.result('t-1') })
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  const results = rowsOf(s).filter((i) => i.kind === 'result')
  expect(results.length).toBe(1)
  if (results[0].kind !== 'result') throw new Error('wrong')
  expect(results[0].copyText).toBe(null)
})

test('result.copyText only scans back to most recent user-text boundary', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  // Turn 1
  s = reducer(s, { type: 'user-sent', text: 'first' })
  s = reducer(s, { type: 'event', event: ev.text('m-1', 'Turn 1 reply.') })
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  // Turn 2
  s = reducer(s, { type: 'user-sent', text: 'second' })
  s = reducer(s, { type: 'event', event: ev.text('m-2', 'Turn 2 reply.') })
  s = reducer(s, { type: 'event', event: ev.turnResult() })
  const results = rowsOf(s).filter((i) => i.kind === 'result')
  expect(results.length).toBe(2)
  if (results[0].kind !== 'result' || results[1].kind !== 'result') throw new Error('wrong')
  expect(results[0].copyText).toBe('Turn 1 reply.')
  expect(results[1].copyText).toBe('Turn 2 reply.')
})

test('signature_delta flips hasSignature on thinking item', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'msg-t' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'thinking' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'thinking', text: 'pondering' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'signature', text: 'sig-xyz' }
  })
  s = reducer(s, { type: 'event', event: { kind: 'stream-block-stop', blockIndex: 0 } })
  const thinking = rowsOf(s).filter((i) => i.kind === 'thinking')
  expect(thinking.length).toBe(1)
  if (thinking[0].kind !== 'thinking') throw new Error('wrong')
  expect(thinking[0].text).toBe('pondering')
  expect(thinking[0].hasSignature).toBe(true)
})

test('sub-agent: enrichment events accumulate on one row while in-flight', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_a',
      description: 'Investigate X',
      raw: {}
    }
  })
  // Later `task_notification` arrives as another in-flight event carrying usage.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_a',
      status: 'completed',
      summary: 'Investigate X',
      usage: { totalTokens: 1234, toolUses: 5, durationMs: 6789 },
      raw: {}
    }
  })
  const subAgents = rowsOf(s).filter((i) => i.kind === 'sub-agent')
  expect(subAgents.length).toBe(1)
  if (subAgents[0].kind !== 'sub-agent') throw new Error('wrong')
  expect(subAgents[0].description).toBe('Investigate X')
  expect(subAgents[0].status).toBe('completed')
  expect(subAgents[0].toolUses).toBe(5)
  expect(subAgents[0].durationMs).toBe(6789)
  expect(subAgents[0].totalTokens).toBe(1234)
  // Phase is still in-flight — only the outer Task tool-result closes the row.
  expect(subAgents[0].phase).toBe('in-flight')
})

test('sub-agent: tool-result for the outer Task closes the row to completed', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_TASK',
      description: 'X',
      raw: {}
    }
  })
  // Outer Task's tool-result arrives — canonical completion signal.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-result',
      toolUseId: 'tu_TASK',
      isError: false,
      rawContent: 'done',
      structured: null
    }
  })
  const subAgents = rowsOf(s).filter((i) => i.kind === 'sub-agent')
  expect(subAgents.length).toBe(1)
  if (subAgents[0].kind !== 'sub-agent') throw new Error('wrong')
  expect(subAgents[0].phase).toBe('completed')
})

test('sub-agent: tool-result with isError closes the row to failed', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_FAIL',
      description: 'broken',
      raw: {}
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-result',
      toolUseId: 'tu_FAIL',
      isError: true,
      rawContent: 'boom',
      structured: null
    }
  })
  const sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('failed')
})

test('sub-agent: closes via tool-result even without any task_notification', () => {
  // Regression for stuck spinner — CLI may omit task_notification entirely for some sub-agents.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_NO_NOTIF',
      description: 'orphan',
      raw: {}
    }
  })
  // No notification — go straight to tool-result.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-result',
      toolUseId: 'tu_NO_NOTIF',
      isError: false,
      rawContent: 'ok',
      structured: null
    }
  })
  const sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('completed')
})

test('sub-agent: late notification after tool-result does not regress phase', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_OOO',
      description: 'ooo',
      raw: {}
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-result',
      toolUseId: 'tu_OOO',
      isError: false,
      rawContent: 'ok',
      structured: null
    }
  })
  // Late `task_notification` carrying usage arrives AFTER close.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_OOO',
      status: 'completed',
      usage: { totalTokens: 100, toolUses: 1, durationMs: 5 },
      raw: {}
    }
  })
  const sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('completed')
  expect(sub.totalTokens).toBe(100)
})

// A resumed CLI reports the previous process's orphaned background tasks with
// the `task_notification` frame sub-agents use. One that was a command (a
// Monitor, a run_in_background Bash) is that command ending, not a sub-agent.
describe('sub-agent: orphan notification after a restart', () => {
  const orphan = (toolUseId: string): AgentEvent => ({
    kind: 'sub-agent',
    phase: 'in-flight',
    toolUseId,
    status: 'stopped',
    summary:
      'Orphaned by a previous Claude Code process exit and reported in an aggregate summary.',
    raw: {}
  })
  const apply = (s: ChatTimelineState, events: AgentEvent[]): ChatTimelineState =>
    events.reduce((acc, event) => reducer(acc, { type: 'event', event }), s)

  test('for a command: no sub-agent row, the command ends', () => {
    let s = apply(initialState(), [
      ev.turnInit(),
      ev.call('tu_mon', 'Monitor'),
      {
        kind: 'command-task',
        taskId: 'bh1',
        toolUseId: 'tu_mon',
        status: 'running',
        backgrounded: true
      },
      ev.result('tu_mon'),
      ev.turnResult()
    ])
    // The command's process went away without a process-exit: still running.
    expect(s.commandTasks.get('tu_mon')?.status).toBe('running')
    s = apply(s, [orphan('tu_mon')])
    expect(rowsOf(s).some((i) => i.kind === 'sub-agent')).toBe(false)
    expect(s.inFlightSubAgents).toEqual([])
    const tool = rowsOf(s).find((row) => row.kind === 'tool' && row.invocation.id === 'tu_mon')
    expect(tool).toMatchObject({ invocation: { task: { status: 'killed' } } })
    expect(s.commandTasks.has('tu_mon')).toBe(false)
  })

  test('for a command after the new process spawned: still no sub-agent row', () => {
    const s = apply(initialState(), [
      ev.turnInit(),
      ev.call('tu_bash', 'Bash'),
      {
        kind: 'command-task',
        taskId: 'bd1',
        toolUseId: 'tu_bash',
        status: 'running',
        backgrounded: true
      },
      ev.result('tu_bash'),
      ev.turnResult(),
      { kind: 'session-spawn', spawnId: 'sp-2' },
      orphan('tu_bash')
    ])
    expect(rowsOf(s).some((i) => i.kind === 'sub-agent')).toBe(false)
    const tool = rowsOf(s).find((row) => row.kind === 'tool' && row.invocation.id === 'tu_bash')
    expect(tool).toMatchObject({ invocation: { task: { status: 'killed' } } })
    expect(s.commandTasks.has('tu_bash')).toBe(false)
  })

  test('for a task with no row: an ended row, never a running one', () => {
    const s = apply(initialState(), [ev.turnInit(), orphan('tu_unknown')])
    const sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
    if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
    expect(sub.phase).toBe('failed')
    expect(s.inFlightSubAgents).toEqual([])
  })
})

test('sub-agent: interrupt flips in-flight rows to failed', () => {
  // Send a user message so isInFlight() is true (interrupted is a no-op otherwise).
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'go' })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_INT',
      description: 'mid',
      raw: {}
    }
  })
  s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
  const sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('failed')
  expect(sub.status).toBe('interrupted')
})

test('sub-agent: process-exit while in-flight heals the spinner', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'go' })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_EXIT',
      description: 'crashy',
      raw: {}
    }
  })
  s = reducer(s, { type: 'event', event: { kind: 'process-exit', code: 1, signal: null } })
  const sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('failed')
})

test('sub-agent: legacy persisted phase strings normalize to in-flight on replay', () => {
  // Persisted events from before the semantic rename carry legacy CLI subtype
  // strings. Replay must still produce correct final state — tool-result was
  // persisted alongside and re-closes the row.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    // Cast: legacy events on disk have these phase strings, current type doesn't allow them.
    event: {
      kind: 'sub-agent',
      phase: 'started',
      toolUseId: 'tu_LEG',
      description: 'leg',
      raw: {}
    } as unknown as AgentEvent
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'notification',
      toolUseId: 'tu_LEG',
      status: 'completed',
      raw: {}
    } as unknown as AgentEvent
  })
  // Legacy notification → still in-flight (canonical close = tool-result).
  let sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('in-flight')
  // Replay the tool-result that was also persisted → closes correctly.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-result',
      toolUseId: 'tu_LEG',
      isError: false,
      rawContent: 'ok',
      structured: null
    }
  })
  sub = rowsOf(s).find((i) => i.kind === 'sub-agent')
  if (!sub || sub.kind !== 'sub-agent') throw new Error('missing')
  expect(sub.phase).toBe('completed')
})

test('sub-agent: distinct toolUseIds get their own rows', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'sub-agent', phase: 'in-flight', toolUseId: 'a', description: 'A', raw: {} }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'sub-agent', phase: 'in-flight', toolUseId: 'b', description: 'B', raw: {} }
  })
  const subAgents = rowsOf(s).filter((i) => i.kind === 'sub-agent')
  expect(subAgents.length).toBe(2)
})

test('sub-agent children: parentToolUseId on tool-call routes into childIndex', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_TASK',
      description: 'find',
      raw: {}
    }
  })
  // Sub-agent's inner tool call carries parent_tool_use_id pointing at the Task.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-call',
      id: 'tu_INNER',
      name: 'Grep',
      input: { pattern: 'x' },
      parentToolUseId: 'tu_TASK'
    }
  })
  // Result for the inner tool also carries parent.
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-result',
      toolUseId: 'tu_INNER',
      isError: false,
      rawContent: 'matches',
      structured: null,
      parentToolUseId: 'tu_TASK'
    }
  })
  // Inner tool item exists in flat timeline (one of the items, not first since session-start + sub-agent precede).
  const tools = rowsOf(s).filter((i) => i.kind === 'tool')
  expect(tools.length).toBe(1)
  const inner = tools[0]
  if (inner.kind !== 'tool') throw new Error('wrong kind')
  expect(inner.parentToolUseId).toBe('tu_TASK')
  expect(inner.invocation.status).toBe('done')
  // childIndex contains the inner tool's timeline index under tu_TASK.
  const children = s.childIndex.get('tu_TASK')
  if (!children) throw new Error('expected childIndex entry')
  expect(children.length).toBe(1)
  const childIdx = children[0]
  expect(rowsOf(s)[childIdx].kind).toBe('tool')
})

test('sub-agent children: assistant-text + thinking are routed by parentToolUseId', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_TASK',
      description: 'reason',
      raw: {}
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'assistant-text',
      messageId: 'm-inner',
      text: 'thinking aloud',
      parentToolUseId: 'tu_TASK'
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'assistant-thinking',
      messageId: 'm-inner-2',
      text: 'private',
      hasSignature: false,
      parentToolUseId: 'tu_TASK'
    }
  })
  const children = s.childIndex.get('tu_TASK') ?? []
  expect(children.length).toBe(2)
  const kinds = children.map((i) => rowsOf(s)[i].kind).sort()
  expect(kinds.join(',')).toBe('text,thinking')
})

test('sub-agent children: events without parent stay at root (childIndex empty)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: ev.call('t-1', 'Bash') })
  s = reducer(s, { type: 'event', event: ev.result('t-1') })
  expect(s.childIndex.size).toBe(0)
  // Tool item itself has no parentToolUseId.
  const tool = rowsOf(s).find((i) => i.kind === 'tool')
  if (!tool || tool.kind !== 'tool') throw new Error('wrong')
  expect(tool.parentToolUseId).toBe(undefined)
})

test('sub-agent children: nested sub-agent inside sub-agent registers under outer parent', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_OUTER',
      description: 'outer',
      raw: {}
    }
  })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'sub-agent',
      phase: 'in-flight',
      toolUseId: 'tu_INNER',
      description: 'inner',
      parentToolUseId: 'tu_OUTER',
      raw: {}
    }
  })
  const outerChildren = s.childIndex.get('tu_OUTER') ?? []
  expect(outerChildren.length).toBe(1)
  const innerItem = rowsOf(s)[outerChildren[0]]
  if (innerItem.kind !== 'sub-agent') throw new Error('wrong kind')
  expect(innerItem.toolUseId).toBe('tu_INNER')
  expect(innerItem.parentToolUseId).toBe('tu_OUTER')
})

test('deriveLoadingLabel: null when idle', () => {
  const s = initialState()
  expect(deriveLoadingLabel(s)).toBe(null)
})

test('deriveLoadingLabel: "Thinking…" while thinking block open', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'thinking' }
  })
  expect(deriveLoadingLabel(s)).toBe('Thinking…')
})

test('deriveLoadingLabel: "Writing…" while text block open', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  expect(deriveLoadingLabel(s)).toBe('Writing…')
})

test('deriveLoadingLabel: tool with file_path → verb + basename', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'tool-call', id: 't', name: 'Read', input: { file_path: '/a/b/foo.ts' } }
  })
  expect(deriveLoadingLabel(s)).toBe('Read foo.ts')
})

test('deriveLoadingLabel: running shell command', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'tool-call', id: 't', name: 'Bash', input: { command: 'pnpm build' } }
  })
  expect(deriveLoadingLabel(s)).toBe('Running command…')
})

test('deriveLoadingLabel: Codex shell command', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'tool-call',
      id: 't',
      name: 'codex/commandExecution',
      input: { command: 'a'.repeat(60) }
    }
  })
  expect(deriveLoadingLabel(s)).toBe('Running command…')
})

test('deriveLoadingLabel: api-retry overrides open block', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'api-retry', attempt: 2, maxRetries: 5, delayMs: 3000, error: '529' }
  })
  expect(deriveLoadingLabel(s)).toBe('Retrying (2/5) in 3s…')
})

const retry = (attempt: number, delayMs = 1000, errorStatus: number | null = null) =>
  ({ kind: 'api-retry', attempt, maxRetries: 10, delayMs, error: 'unknown', errorStatus }) as const

test('api-retry: one loop of attempts is one row with the latest attempt', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  s = reducer(s, { type: 'event', event: retry(1, 500), at: 1_000 })
  s = reducer(s, { type: 'event', event: retry(2, 1000, 529), at: 2_000 })
  s = reducer(s, { type: 'event', event: retry(3, 2000, null), at: 4_000 })
  const rows = s.timeline.filter((it) => it?.kind === 'api-retry')
  expect(rows).toEqual([
    {
      kind: 'api-retry',
      attempt: 3,
      maxRetries: 10,
      delayMs: 2000,
      error: 'unknown',
      errorStatus: null,
      timestamp: 4_000,
      firstTimestamp: 1_000
    }
  ])
  expect(deriveLoadingLabel(s)).toBe('Retrying (3/10) in 2s…')
})

test('api-retry: a loop after other rows, or restarting at attempt 1, is a new row', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  s = reducer(s, { type: 'event', event: retry(1) })
  s = reducer(s, { type: 'event', event: retry(2) })
  s = reducer(s, { type: 'event', event: ev.text('m-1', 'went through') })
  s = reducer(s, { type: 'event', event: retry(1) })
  s = reducer(s, { type: 'event', event: retry(1) })
  expect(
    s.timeline
      .filter((it) => it?.kind === 'api-retry')
      .map((it) => it?.kind === 'api-retry' && it.attempt)
  ).toEqual([2, 1, 1])
})

test('deriveLoadingLabel: a retry that went through no longer reads "Retrying"', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  s = reducer(s, { type: 'event', event: retry(1) })
  s = reducer(s, { type: 'event', event: ev.text('m-1', 'went through') })
  expect(deriveLoadingLabel(s) ?? '').not.toMatch(/Retrying/)
})

test('deriveLoadingLabel: completed tool does not appear active', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'tool-call', id: 't', name: 'Edit', input: { file_path: '/x/App.tsx' } }
  })
  s = reducer(s, { type: 'event', event: ev.result('t') })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-stop' } })
  expect(deriveLoadingLabel(s)).toBe(null)
})

test('deriveLoadingLabel: finished text stream does not appear active', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm' } })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-start', blockIndex: 0, blockType: 'text' }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: 'hi' }
  })
  s = reducer(s, { type: 'event', event: { kind: 'stream-block-stop', blockIndex: 0 } })
  expect(deriveLoadingLabel(s)).toBe(null)
})

test('deriveLoadingLabel: another pending tool remains active after latest finishes', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: ev.call('first', 'Bash') })
  s = reducer(s, { type: 'event', event: ev.call('second', 'Read') })
  s = reducer(s, { type: 'event', event: ev.result('second') })
  expect(deriveLoadingLabel(s)).toBe('Running command…')
})

test('isAwaitingUserQuestion: false when idle', () => {
  expect(isAwaitingUserQuestion(initialState())).toBe(false)
})

test('isAwaitingUserQuestion: true while AskUserQuestion is latest tool in turn', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'tool-call', id: 't', name: 'AskUserQuestion', input: { questions: [] } }
  })
  expect(isAwaitingUserQuestion(s)).toBe(true)
})

test('isAwaitingUserQuestion: false after user replies (user-text after tool)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'tool-call', id: 't', name: 'AskUserQuestion', input: { questions: [] } }
  })
  s = reducer(s, { type: 'user-sent', text: 'my answer' })
  expect(isAwaitingUserQuestion(s)).toBe(false)
})

test('isAwaitingUserQuestion: false when latest tool is not AskUserQuestion', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'tool-call', id: 't', name: 'Read', input: { file_path: '/a.ts' } }
  })
  expect(isAwaitingUserQuestion(s)).toBe(false)
})

test('deriveLoadingLabel: stops scanning at user-text boundary', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'api-retry', attempt: 1, maxRetries: 3, delayMs: 1000, error: 'x' }
  })
  s = reducer(s, { type: 'user-sent', text: 'next turn' })
  expect(deriveLoadingLabel(s)).toBe(null)
})

test('interrupted event: appends marker + drops inFlight (mirrors turn-interrupted)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  expect(isInFlight(s)).toBe(true)
  s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
  expect(isInFlight(s)).toBe(false)
  expect(rowsOf(s).some((i) => i.kind === 'interrupted')).toBe(true)
})

test('user-message-popped: removes matching user-text + drops inFlight', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'hello' } })
  expect(isInFlight(s)).toBe(true)
  expect(rowsOf(s).some((i) => i.kind === 'user-text')).toBe(true)
  s = reducer(s, { type: 'event', event: { kind: 'user-message-popped', text: 'hello' } })
  expect(isInFlight(s)).toBe(false)
  expect(rowsOf(s).some((i) => i.kind === 'user-text')).toBe(false)
})

test('user-message-popped: the taken-back message keeps its delivery (a waiter still learns it)', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', id: 'm1', text: 'hello' } })
  s = reducer(s, { type: 'event', event: { kind: 'user-message-popped', id: 'm1', text: 'hello' } })
  expect(s.userIndex.get('m1')).toBeUndefined()
  expect(s.takenBack.get('m1')).toEqual({ delivery: 'queued' })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'user-message-delivery', id: 'm1', state: 'cancelled' }
  })
  expect(s.takenBack.get('m1')).toEqual({ delivery: 'cancelled' })
  // A message never taken back is not tracked.
  s = reducer(s, {
    type: 'event',
    event: { kind: 'user-message-delivery', id: 'other', state: 'failed', error: 'x' }
  })
  expect(s.takenBack.has('other')).toBe(false)
})

test('user-message-popped: refuses pop when assistant progress sits between', () => {
  // Defensive replay safety. Main side gates emission, but if late events land
  // out-of-order between renderer's request and the synthetic event, the pop
  // must no-op rather than corrupt the timeline.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  s = reducer(s, { type: 'event', event: ev.text('m-1', 'assistant reply') })
  s = reducer(s, { type: 'event', event: { kind: 'user-message-popped', text: 'hi' } })
  expect(rowsOf(s).some((i) => i.kind === 'user-text')).toBe(true)
  expect(rowsOf(s).some((i) => i.kind === 'text')).toBe(true)
})

test('user-message-popped: replay-safe (user-message + popped → empty timeline)', () => {
  // Buffer replay scenario: tab reopen reads chat_events in order. The popped
  // user-message must NOT linger in the reconstructed timeline.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'edit me' } })
  s = reducer(s, { type: 'event', event: { kind: 'user-message-popped', text: 'edit me' } })
  expect(rowsOf(s).filter((i) => i.kind === 'user-text').length).toBe(0)
})

// ---- optimistic send -------------------------------------------------

test('optimistic: user-sent flags item as optimistic', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  const items = rowsOf(s).filter((i) => i.kind === 'user-text')
  expect(items.length).toBe(1)
  if (items[0].kind !== 'user-text') throw new Error('wrong kind')
  expect(items[0].optimistic === true).toBe(true)
  expect(s.userMessagesSent).toBe(1)
})

test('optimistic: user-message confirms in place, no duplicate, no double-bump', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  const items = rowsOf(s).filter((i) => i.kind === 'user-text')
  expect(items.length).toBe(1)
  if (items[0].kind !== 'user-text') throw new Error('wrong kind')
  expect(items[0].optimistic === true).toBe(false)
  expect(s.userMessagesSent).toBe(1)
})

test('optimistic: two rapid sends → both confirmed FIFO in order', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'first' })
  s = reducer(s, { type: 'user-sent', text: 'second' })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'first' } })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'second' } })
  const items = rowsOf(s).filter((i) => i.kind === 'user-text')
  expect(items.length).toBe(2)
  if (items[0].kind !== 'user-text' || items[1].kind !== 'user-text') throw new Error('wrong kind')
  expect(items[0].text).toBe('first')
  expect(items[1].text).toBe('second')
  expect(items[0].optimistic === true).toBe(false)
  expect(items[1].optimistic === true).toBe(false)
  expect(s.userMessagesSent).toBe(2)
})

test('optimistic: user-send-failed removes oldest optimistic + decrements count', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'hi' })
  s = reducer(s, { type: 'user-send-failed' })
  expect(rowsOf(s).filter((i) => i.kind === 'user-text').length).toBe(0)
  expect(s.userMessagesSent).toBe(0)
})

test('optimistic: user-send-failed only removes optimistic, not confirmed items', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-sent', text: 'sent' })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'sent' } })
  s = reducer(s, { type: 'user-sent', text: 'failing' })
  s = reducer(s, { type: 'user-send-failed' })
  const items = rowsOf(s).filter((i) => i.kind === 'user-text')
  expect(items.length).toBe(1)
  if (items[0].kind !== 'user-text') throw new Error('wrong kind')
  expect(items[0].text).toBe('sent')
  expect(items[0].optimistic === true).toBe(false)
  expect(s.userMessagesSent).toBe(1)
})

test('optimistic: replay path (no prior user-sent) appends user-message normally', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'replayed' } })
  const items = rowsOf(s).filter((i) => i.kind === 'user-text')
  expect(items.length).toBe(1)
  if (items[0].kind !== 'user-text') throw new Error('wrong kind')
  expect(items[0].text).toBe('replayed')
  expect(items[0].optimistic === true).toBe(false)
  expect(s.userMessagesSent).toBe(1)
})

test('optimistic: user-send-failed with no optimistic items is a no-op', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'user-send-failed' })
  expect(s.userMessagesSent).toBe(0)
  expect(rowsOf(s).filter((i) => i.kind === 'user-text').length).toBe(0)
})

test('optimistic: replay determinism after dedup matches direct user-message append', () => {
  // Live path: user-sent → user-message confirms in place
  let live = initialState()
  live = reducer(live, { type: 'event', event: ev.turnInit() })
  live = reducer(live, { type: 'user-sent', text: 'hi' })
  live = reducer(live, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  // Replay path: only user-message arrives (optimistic dispatch is renderer-only)
  let replay = initialState()
  replay = reducer(replay, { type: 'event', event: ev.turnInit() })
  replay = reducer(replay, { type: 'event', event: { kind: 'user-message', text: 'hi' } })
  // userMessagesSent + visible timeline must match (timestamps/optimistic flag aside)
  expect(live.userMessagesSent).toBe(replay.userMessagesSent)
  expect(rowsOf(live).length).toBe(rowsOf(replay).length)
  const liveText = rowsOf(live).find((i) => i.kind === 'user-text')
  const replayText = rowsOf(replay).find((i) => i.kind === 'user-text')
  if (liveText?.kind !== 'user-text' || replayText?.kind !== 'user-text') throw new Error('missing')
  expect(liveText.text).toBe(replayText.text)
  expect(liveText.optimistic === true).toBe(false)
  expect(replayText.optimistic === true).toBe(false)
})

// ---- bg-shells -------------------------------------------------------

const bgCall = (id: string, name: string, input: unknown): AgentEvent => ({
  kind: 'tool-call',
  id,
  name,
  input
})
const bgResult = (
  toolUseId: string,
  rawContent: unknown,
  structured: unknown = null,
  isError = false
): AgentEvent => ({ kind: 'tool-result', toolUseId, isError, rawContent, structured })

test('bg-shells: spawn registers a pending shell with command', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'pnpm dev', run_in_background: true })
  })
  expect(s.bgShells.size).toBe(1)
  const shell = s.bgShells.get('spawn-1')!
  expect(shell.status).toBe('pending')
  expect(shell.command).toBe('pnpm dev')
  expect(shell.shellId).toBe(null)
})

test('bg-shells: spawn result assigns shell id + flips to running', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'pnpm dev', run_in_background: true })
  })
  s = reducer(s, {
    type: 'event',
    event: bgResult('spawn-1', 'Command running in background with shell ID: bash_1')
  })
  const shell = s.bgShells.get('spawn-1')!
  expect(shell.shellId).toBe('bash_1')
  expect(shell.status).toBe('running')
})

test('bg-shells: BashOutput poll updates status + lastPolledAt + tail', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'long', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('spawn-1', '', { shellId: 'bash_2' }) })
  s = reducer(s, { type: 'event', event: bgCall('poll-1', 'BashOutput', { bash_id: 'bash_2' }) })
  s = reducer(s, {
    type: 'event',
    event: bgResult('poll-1', '', { status: 'running', stdout: 'tick\n' })
  })
  const shell = s.bgShells.get('spawn-1')!
  expect(shell.status).toBe('running')
  expect(shell.latestStdout).toBe('tick\n')
  expect(shell.lastPolledAt !== null).toBe(true)
})

test('bg-shells: completed BashOutput sets exit code + status', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'one-shot', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('spawn-1', '', { shellId: 'bash_3' }) })
  s = reducer(s, { type: 'event', event: bgCall('poll-1', 'BashOutput', { bash_id: 'bash_3' }) })
  s = reducer(s, {
    type: 'event',
    event: bgResult('poll-1', '', { status: 'completed', exitCode: 0, stdout: 'done\n' })
  })
  const shell = s.bgShells.get('spawn-1')!
  expect(shell.status).toBe('completed')
  expect(shell.exitCode).toBe(0)
})

test('bg-shells: KillShell ack without explicit status still flips to killed', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'never-ends', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('spawn-1', '', { shellId: 'bash_42' }) })
  s = reducer(s, { type: 'event', event: bgCall('kill-1', 'KillShell', { shell_id: 'bash_42' }) })
  s = reducer(s, { type: 'event', event: bgResult('kill-1', 'shell killed') })
  const shell = s.bgShells.get('spawn-1')!
  expect(shell.status).toBe('killed')
})

test('bg-shells: KillShell call+result marks shell killed', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'never-ends', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('spawn-1', '', { shellId: 'bash_9' }) })
  s = reducer(s, { type: 'event', event: bgCall('kill-1', 'KillShell', { shell_id: 'bash_9' }) })
  s = reducer(s, {
    type: 'event',
    event: bgResult('kill-1', '', { status: 'killed' })
  })
  const shell = s.bgShells.get('spawn-1')!
  expect(shell.status).toBe('killed')
})

test('bg-shells: non-bg Bash call does not register a shell', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('spawn-1', 'Bash', { command: 'ls', run_in_background: false })
  })
  expect(s.bgShells.size).toBe(0)
})

test('bg-shells: order preserved across multiple spawns', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('a', 'Bash', { command: 'one', run_in_background: true })
  })
  s = reducer(s, {
    type: 'event',
    event: bgCall('b', 'Bash', { command: 'two', run_in_background: true })
  })
  expect(s.bgShellOrder.join(',')).toBe('a,b')
})

test('bg-shells: eviction caps terminal-status history but keeps active shells', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  // Spawn 35 shells, all completed (over the 30-keep limit).
  for (let i = 0; i < 35; i++) {
    const id = `t${i}`
    s = reducer(s, {
      type: 'event',
      event: bgCall(id, 'Bash', { command: `cmd${i}`, run_in_background: true })
    })
    s = reducer(s, { type: 'event', event: bgResult(id, '', { shellId: `bash_${i}` }) })
    s = reducer(s, {
      type: 'event',
      event: bgCall(`p${i}`, 'BashOutput', { bash_id: `bash_${i}` })
    })
    s = reducer(s, {
      type: 'event',
      event: bgResult(`p${i}`, '', { status: 'completed', exitCode: 0 })
    })
  }
  // Plus one still-running shell that must survive.
  s = reducer(s, {
    type: 'event',
    event: bgCall('alive', 'Bash', { command: 'streaming', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('alive', '', { shellId: 'bash_alive' }) })
  // Terminal count capped at 30, active always kept → 31 total.
  expect(s.bgShells.size).toBe(31)
  expect(s.bgShells.has('alive')).toBe(true)
  // Oldest evicted (t0..t4).
  expect(s.bgShells.has('t0')).toBe(false)
  expect(s.bgShells.has('t4')).toBe(false)
  expect(s.bgShells.has('t5')).toBe(true)
  expect(s.bgShellOrder.includes('t0')).toBe(false)
})

test('bg-shells: reset clears shells', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('a', 'Bash', { command: 'one', run_in_background: true })
  })
  s = reducer(s, { type: 'reset' })
  expect(s.bgShells.size).toBe(0)
  expect(s.bgShellOrder.length).toBe(0)
})

// ---- spawn-token scoping --------------------------------------------------

const spawn = (spawnId: string): AgentEvent => ({ kind: 'session-spawn', spawnId })

test('spawn-token: session-spawn sets currentSpawnId', () => {
  let s = initialState()
  expect(s.currentSpawnId).toBe(null)
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  expect(s.currentSpawnId).toBe('sp-1')
})

test('spawn-token: bg shell tags spawnedInSpawnId at creation', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'pnpm dev', run_in_background: true })
  })
  const shell = s.bgShells.get('shell-a')!
  expect(shell.spawnedInSpawnId).toBe('sp-1')
})

test('spawn-token: new session-spawn drops active shells from prior spawn', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-r') })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'pnpm dev', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('shell-a', '', { shellId: 'bash_1' }) })
  expect(s.bgShells.get('shell-a')!.status).toBe('running')
  // App restart simulated: same sessionId (--resume), brand-new spawnId.
  s = reducer(s, { type: 'event', event: spawn('sp-2') })
  expect(s.bgShells.has('shell-a')).toBe(false)
  expect(s.bgShellOrder.includes('shell-a')).toBe(false)
  expect(s.currentSpawnId).toBe('sp-2')
})

test('spawn-token: same spawnId twice does not flip own shells', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'x', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('shell-a', '', { shellId: 'bash_1' }) })
  // Re-emission of same spawnId (defensive — should be idempotent).
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  expect(s.bgShells.get('shell-a')!.status).toBe('running')
})

test('spawn-token: terminal-status shells (completed/killed) survive new spawn', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'one-shot', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('shell-a', '', { shellId: 'bash_1' }) })
  s = reducer(s, { type: 'event', event: bgCall('poll-a', 'BashOutput', { bash_id: 'bash_1' }) })
  s = reducer(s, {
    type: 'event',
    event: bgResult('poll-a', '', { status: 'completed', exitCode: 0 })
  })
  expect(s.bgShells.get('shell-a')!.status).toBe('completed')
  s = reducer(s, { type: 'event', event: spawn('sp-2') })
  // Completed history preserved — only active shells flip.
  expect(s.bgShells.get('shell-a')!.status).toBe('completed')
})

test('spawn-token: legacy shells (no spawnedInSpawnId) drop on first session-spawn', () => {
  // Migration scenario: user upgrades to a build that emits session-spawn,
  // but persisted history was recorded by a prior build that did not. On first
  // new spawn, the legacy active shells (spawnedInSpawnId=null) are stale by
  // construction — the prior subprocess is dead.
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, {
    type: 'event',
    event: bgCall('legacy-a', 'Bash', { command: 'old', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('legacy-a', '', { shellId: 'bash_legacy' }) })
  expect(s.bgShells.get('legacy-a')!.spawnedInSpawnId).toBe(null)
  s = reducer(s, { type: 'event', event: spawn('sp-new') })
  expect(s.bgShells.has('legacy-a')).toBe(false)
})

test('spawn-token: process-exit (agent event) drops active shells', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-x') })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'long', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('shell-a', '', { shellId: 'bash_1' }) })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'process-exit', code: 0, signal: null }
  })
  expect(s.bgShells.has('shell-a')).toBe(false)
})

test('spawn-token: process-exit (live IPC action) drops active shells when sessionId matches', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-live') })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'long', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('shell-a', '', { shellId: 'bash_1' }) })
  s = reducer(s, { type: 'process-exit', sessionId: 'sid-live', code: 0, signal: null })
  expect(s.sessionEnded).toBe(true)
  expect(s.bgShells.has('shell-a')).toBe(false)
})

test('spawn-token: stale process-exit (mismatched sessionId) does NOT drop shells', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: spawn('sp-1') })
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-current') })
  s = reducer(s, {
    type: 'event',
    event: bgCall('shell-a', 'Bash', { command: 'long', run_in_background: true })
  })
  s = reducer(s, { type: 'event', event: bgResult('shell-a', '', { shellId: 'bash_1' }) })
  s = reducer(s, { type: 'process-exit', sessionId: 'sid-old', code: 137, signal: 'SIGKILL' })
  // Stale exit is dropped → sessionEnded stays false → shells stay running.
  expect(s.sessionEnded).toBe(false)
  expect(s.bgShells.get('shell-a')!.status).toBe('running')
})

test('spawn-token: replay determinism across spawn-token boundary', () => {
  // Simulates app restart: persisted history contains old spawn + old shell,
  // then new spawn appended. Replay must converge on the same final state —
  // active shells from the dead spawn dropped, no orphans left.
  const events: AgentEvent[] = [
    spawn('sp-old'),
    ev.turnInit('sid-resume'),
    bgCall('shell-a', 'Bash', { command: 'pnpm dev', run_in_background: true }),
    bgResult('shell-a', '', { shellId: 'bash_1' }),
    spawn('sp-new'),
    ev.turnInit('sid-resume')
  ]
  let s = initialState()
  for (const e of events) s = reducer(s, { type: 'event', event: e })
  expect(s.bgShells.has('shell-a')).toBe(false)
  expect(s.currentSpawnId).toBe('sp-new')
})

// A background job is one the agent is NOT working on: a job the open turn
// started is that turn's own running work (its tool card shows it), listed once
// the turn ends.
describe('selectBackgroundJobs', () => {
  const listed = (s: ChatTimelineState): string[] =>
    selectBackgroundJobs(s).map((j) => j.spawnToolUseId)
  const send = (s: ChatTimelineState, text = 'go'): ChatTimelineState =>
    reducer(reducer(s, { type: 'event', event: ev.turnInit() }), { type: 'user-sent', text })
  const bgSpawn = (id: string): AgentEvent =>
    bgCall(id, 'Bash', { command: 'pnpm dev', run_in_background: true })
  // Codex: a command still running past its yield window turns up in Codex's
  // background-terminal registry while the turn is still on it.
  const codexYielded = (id: string): AgentEvent[] => [
    bgCall(id, 'codex/commandExecution', { command: 'pnpm typecheck' }),
    { kind: 'command-task', taskId: id, toolUseId: id, status: 'running', backgrounded: true }
  ]
  const apply = (s: ChatTimelineState, events: AgentEvent[]): ChatTimelineState =>
    events.reduce((acc, event) => reducer(acc, { type: 'event', event }), s)

  test('a run_in_background job of the open turn: listed once that turn ends', () => {
    let s = apply(send(initialState()), [bgSpawn('spawn-1')])
    expect(s.bgShells.has('spawn-1')).toBe(true)
    expect(listed(s)).toEqual([])
    s = apply(s, [ev.turnResult()])
    expect(listed(s)).toEqual(['spawn-1'])
  })

  test('a Codex command past its yield window: its turn’s work until the turn ends', () => {
    let s = apply(send(initialState()), codexYielded('exec-1'))
    expect(s.bgShells.get('exec-1')?.status).toBe('running')
    expect(listed(s)).toEqual([])
    s = apply(s, [ev.turnResult()])
    expect(listed(s)).toEqual(['exec-1'])
  })

  test('Stop ends the turn: its still-running job is listed', () => {
    let s = apply(send(initialState()), [bgSpawn('spawn-1')])
    s = reducer(s, { type: 'turn-interrupted' })
    expect(listed(s)).toEqual(['spawn-1'])
  })

  test('an earlier turn’s job stays listed while the next turn runs; the new one waits', () => {
    let s = apply(send(initialState()), [bgSpawn('old'), ev.turnResult()])
    s = apply(send(s, 'next'), [bgSpawn('new')])
    expect(isTurnOpen(s)).toBe(true)
    expect(listed(s)).toEqual(['old'])
    s = apply(s, [ev.turnResult()])
    expect(listed(s)).toEqual(['old', 'new'])
  })

  test('a job found while no turn runs (Codex resume) is listed at once, and through the next turn', () => {
    let s = apply(initialState(), [ev.turnInit(), ...codexYielded('found')])
    expect(isTurnOpen(s)).toBe(false)
    expect(listed(s)).toEqual(['found'])
    s = send(s, 'next')
    expect(listed(s)).toEqual(['found'])
  })

  test('a job of an agent-started turn: listed once that turn ends', () => {
    let s = apply(send(initialState({ agentStartedTurns: true })), [ev.turnResult()])
    s = apply(s, [ev.text('m-2', 'the loop finished'), bgSpawn('spawn-2')])
    expect(isTurnOpen(s)).toBe(true)
    expect(listed(s)).toEqual([])
    s = apply(s, [ev.turnResult()])
    expect(listed(s)).toEqual(['spawn-2'])
  })

  test('the same list while its jobs and turn stay: a render reading it stays memoized', () => {
    let s = apply(send(initialState()), [bgSpawn('spawn-1'), ev.turnResult()])
    const before = selectBackgroundJobs(s)
    s = apply(s, [ev.text('m-9', 'unrelated')])
    expect(selectBackgroundJobs(s)).toBe(before)
    s = apply(send(s, 'next'), [bgSpawn('spawn-3')])
    expect(selectBackgroundJobs(s)).not.toBe(before)
  })
})

// A background sub-agent the composer lists is one that outlived its turn: the
// open turn's own sub-agents show in that turn (its Sub-agents disclosure).
describe('selectBackgroundSubAgents', () => {
  const listed = (s: ChatTimelineState): string[] =>
    selectBackgroundSubAgents(s).map((a) => a.toolUseId)
  const send = (s: ChatTimelineState, text = 'go'): ChatTimelineState =>
    reducer(reducer(s, { type: 'event', event: ev.turnInit() }), { type: 'user-sent', text })
  const apply = (s: ChatTimelineState, events: AgentEvent[]): ChatTimelineState =>
    events.reduce((acc, event) => reducer(acc, { type: 'event', event }), s)
  const start = (id: string, description = id): AgentEvent[] => [
    ev.call(id, 'Agent'),
    { kind: 'sub-agent', phase: 'in-flight', toolUseId: id, description, raw: {} }
  ]
  const launched = (id: string): AgentEvent => ({
    kind: 'tool-result',
    toolUseId: id,
    isError: false,
    rawContent: 'Async agent launched successfully.',
    structured: { isAsync: true, status: 'async_launched', agentId: id }
  })
  const ended = (id: string): AgentEvent => ({
    kind: 'sub-agent',
    phase: 'in-flight',
    toolUseId: id,
    status: 'completed',
    raw: {}
  })

  test('a background sub-agent of the open turn: listed once that turn ends', () => {
    let s = apply(send(initialState()), [...start('a', 'scan repo'), launched('a')])
    expect(listed(s)).toEqual([])
    s = apply(s, [ev.turnResult()])
    expect(listed(s)).toEqual(['a'])
    expect(selectBackgroundSubAgents(s)[0]).toMatchObject({ description: 'scan repo' })
  })

  test('a foreground sub-agent is never listed', () => {
    const s = apply(send(initialState()), start('fg'))
    expect(listed(s)).toEqual([])
    expect(listed(reducer(s, { type: 'turn-interrupted' }))).toEqual([])
  })

  test('Stop ends the turn: its still-running background sub-agent is listed', () => {
    let s = apply(send(initialState()), [...start('a'), launched('a')])
    s = reducer(s, { type: 'turn-interrupted' })
    expect(listed(s)).toEqual(['a'])
  })

  test('an earlier turn’s stays listed through the next turn; the new one waits', () => {
    let s = apply(send(initialState()), [...start('old'), launched('old'), ev.turnResult()])
    s = apply(send(s, 'next'), [...start('new'), launched('new')])
    expect(isTurnOpen(s)).toBe(true)
    expect(listed(s)).toEqual(['old'])
    s = apply(s, [ev.turnResult()])
    expect(listed(s)).toEqual(['old', 'new'])
  })

  test('its end takes it off the list', () => {
    let s = apply(send(initialState()), [...start('a'), launched('a'), ev.turnResult()])
    expect(listed(s)).toEqual(['a'])
    s = apply(s, [ended('a')])
    expect(listed(s)).toEqual([])
  })

  test('each names its timeline row', () => {
    const s = apply(send(initialState()), [...start('a'), launched('a'), ev.turnResult()])
    const [agent] = selectBackgroundSubAgents(s)
    expect(rowsOf(s)[agent.row]).toMatchObject({ kind: 'sub-agent', toolUseId: 'a' })
  })

  test('Stop closes the turn before its result: listed through the next turn too', () => {
    let s = apply(send(initialState()), [...start('a'), launched('a')])
    s = reducer(s, { type: 'turn-interrupted' })
    s = send(s, 'next')
    expect(isTurnOpen(s)).toBe(true)
    expect(listed(s)).toEqual(['a'])
  })

  test('one started while no turn runs (a Codex child’s own child): listed through the next turn', () => {
    let s = apply(send(initialState()), [ev.turnResult()])
    s = apply(s, [
      { kind: 'sub-agent', phase: 'in-flight', toolUseId: 'g', backgrounded: true, raw: {} }
    ])
    expect(listed(s)).toEqual(['g'])
    s = send(s, 'next')
    expect(listed(s)).toEqual(['g'])
  })

  test('its row unloaded (paged history): listed by its tool id, never a throw', () => {
    const s = apply(send(initialState()), [...start('a', 'scan'), launched('a'), ev.turnResult()])
    const at = s.subAgentIndex.get('a') as number
    const timeline = [...rowsOf(s)] as (TimelineItem | undefined)[]
    timeline[at] = undefined
    const paged = { ...s, timeline } as ChatTimelineState
    expect(selectBackgroundSubAgents(paged)).toEqual([{ toolUseId: 'a', row: at }])
  })

  test('a row remembers the turn that started it', () => {
    let s = apply(send(initialState()), [...start('a')])
    expect(rowsOf(s).find((r) => r.kind === 'sub-agent')).toMatchObject({ spawnedInTurn: 0 })
    s = apply(s, [ev.turnResult()])
    s = apply(s, [
      { kind: 'sub-agent', phase: 'in-flight', toolUseId: 'between', backgrounded: true, raw: {} }
    ])
    const between = rowsOf(s).find((r) => r.kind === 'sub-agent' && r.toolUseId === 'between')
    expect(between && 'spawnedInTurn' in between).toBe(false)
  })

  test('the same list while its sub-agents and turn stay: a render reading it stays memoized', () => {
    let s = apply(send(initialState()), [...start('a'), launched('a'), ev.turnResult()])
    const before = selectBackgroundSubAgents(s)
    s = apply(s, [ev.text('m-9', 'unrelated')])
    expect(selectBackgroundSubAgents(s)).toBe(before)
    s = apply(send(s, 'next'), [...start('b'), launched('b'), ev.turnResult()])
    expect(selectBackgroundSubAgents(s)).not.toBe(before)
  })
})

// ---- Slash commands, compaction, context + cost (chat plan 3.1 / 3.4) ----

const usage = (input: number, cacheWrite: number, cacheRead: number, output = 1) => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadInputTokens: cacheRead,
  cacheCreationInputTokens: cacheWrite
})

const costResult = (
  totalCostUsd: number,
  modelUsage: Extract<AgentEvent, { kind: 'result' }>['modelUsage']
): AgentEvent => ({
  ...(ev.turnResult() as Extract<AgentEvent, { kind: 'result' }>),
  totalCostUsd,
  modelUsage
})

const haiku = (costUsd: number, contextWindow = 1_000_000) => ({
  'claude-haiku-5-5': {
    inputTokens: 10,
    outputTokens: 10,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    costUsd,
    contextWindow
  }
})

const run = (events: AgentEvent[], from = initialState()) =>
  events.reduce((s, event) => reducer(s, { type: 'event', event }), from)

describe('compaction', () => {
  test('started → compacting + loading label; succeeded → cleared', () => {
    let s = run([ev.turnInit(), { kind: 'user-message', text: '/compact' }])
    s = run([{ kind: 'compact-status', phase: 'started' }], s)
    expect(s.compacting).toBe(true)
    expect(deriveLoadingLabel(s)).toBe('Compacting conversation…')
    s = run([{ kind: 'compact-status', phase: 'succeeded' }], s)
    expect(s.compacting).toBe(false)
  })

  test('boundary → divider item with trigger + pre tokens; context size becomes unknown', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: 'hi' },
      { kind: 'assistant-text', messageId: 'm1', text: 'ok', usage: usage(10, 20, 30) },
      { kind: 'user-message', text: '/compact' },
      { kind: 'compact-status', phase: 'started' },
      { kind: 'compact-boundary', trigger: 'manual', preTokens: 49079, postTokens: 6408 }
    ])
    const items = rowsOf(s).filter((i) => i.kind === 'compaction')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ outcome: 'compacted', trigger: 'manual', preTokens: 49079 })
    expect(s.compacting).toBe(false)
    expect(s.usage.contextTokens).toBeNull()
  })

  test('failed → error item; the identical CLI command output is not shown twice', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: '/compact' },
      { kind: 'compact-status', phase: 'started' },
      { kind: 'compact-status', phase: 'failed', error: 'Not enough messages to compact.' },
      {
        kind: 'command-output',
        id: 'c1',
        command: 'compact',
        text: 'Not enough messages to compact.'
      }
    ])
    const items = rowsOf(s).filter((i) => i.kind === 'compaction')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ outcome: 'failed', error: 'Not enough messages to compact.' })
    expect(rowsOf(s).some((i) => i.kind === 'command-output')).toBe(false)
    expect(s.compacting).toBe(false)
  })

  test('interrupt and process exit clear an open compaction', () => {
    const open = run([
      ev.turnInit(),
      { kind: 'user-message', text: '/compact' },
      { kind: 'compact-status', phase: 'started' }
    ])
    expect(run([{ kind: 'interrupted' }], open).compacting).toBe(false)
    expect(run([{ kind: 'process-exit', code: 1, signal: null }], open).compacting).toBe(false)
  })
})

describe('command output', () => {
  test('local command output → command-output item, part of the turn copy text', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: '/context' },
      { kind: 'command-output', id: 'c1', command: 'context', text: '## Context Usage' },
      ev.turnResult()
    ])
    const out = rowsOf(s).find((i) => i.kind === 'command-output')
    expect(out).toMatchObject({ command: 'context', text: '## Context Usage' })
    expect(s.lastResult?.copyText).toBe('## Context Usage')
  })
})

describe('context + session cost', () => {
  test('context size = prompt tokens of the latest main-thread call', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: 'hi' },
      { kind: 'assistant-text', messageId: 'm1', text: 'ok', usage: usage(8036, 40990, 0, 4) }
    ])
    expect(s.usage.contextTokens).toBe(8036 + 40990)
  })

  test('sub-agent calls do not move the main context size', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: 'hi' },
      { kind: 'assistant-text', messageId: 'm1', text: 'ok', usage: usage(1, 2, 3) },
      {
        kind: 'tool-call',
        id: 't2',
        name: 'Read',
        input: {},
        parentToolUseId: 'task-1',
        usage: usage(500, 500, 500)
      }
    ])
    expect(s.usage.contextTokens).toBe(6)
  })

  test('cumulative totals become per-turn costs; session cost is their sum', () => {
    let s = run([
      ev.turnInit('sid-1'),
      { kind: 'user-message', text: 'a' },
      costResult(0.009, haiku(0.009))
    ])
    s = run([{ kind: 'user-message', text: 'b' }, costResult(0.011, haiku(0.011))], s)
    const results = rowsOf(s).filter((i) => i.kind === 'result')
    expect(results.map((r) => (r.kind === 'result' ? r.turnCostUsd : -1))).toEqual([
      0.009,
      0.011 - 0.009
    ])
    expect(s.usage.sessionCostUsd).toBeCloseTo(0.011)
    // A respawned CLI that did not restore its cost counter starts again near 0.
    s = run([{ kind: 'user-message', text: 'c' }, costResult(0.003, haiku(0.003))], s)
    expect(s.usage.sessionCostUsd).toBeCloseTo(0.014)
  })

  test('context window comes from the session model; falls back to the busiest model', () => {
    const s = run([
      { ...ev.turnInit(), model: 'claude-haiku-5-5' } as AgentEvent,
      { kind: 'user-message', text: 'a' },
      costResult(0.01, haiku(0.01, 200_000))
    ])
    expect(s.usage.contextWindow).toBe(200_000)
    const other = run([
      { ...ev.turnInit(), model: 'haiku' } as AgentEvent,
      { kind: 'user-message', text: 'a' },
      costResult(0.01, {
        small: { ...haiku(0)['claude-haiku-5-5'], inputTokens: 1, contextWindow: 100 },
        big: { ...haiku(0)['claude-haiku-5-5'], inputTokens: 9999, contextWindow: 1_000_000 }
      })
    ])
    expect(other.usage.contextWindow).toBe(1_000_000)
  })

  test('provider without per-model accounting (Codex shape) → no usage summary, no footer cost', () => {
    const s = run([ev.turnInit(), { kind: 'user-message', text: 'a' }, costResult(0, {})])
    expect(selectUsageSummary(s)).toBeNull()
    const result = rowsOf(s).find((i) => i.kind === 'result')
    // No cost reported is not a $0 turn: the footer shows no amount.
    expect(result?.kind === 'result' && result.turnCostUsd).toBeUndefined()
  })

  test('selectUsageSummary exposes only what was reported', () => {
    const s = run([
      { ...ev.turnInit(), model: 'claude-haiku-5-5' } as AgentEvent,
      { kind: 'user-message', text: 'a' },
      { kind: 'assistant-text', messageId: 'm1', text: 'ok', usage: usage(100, 0, 0) },
      costResult(0.5, haiku(0.5))
    ])
    expect(selectUsageSummary(s)).toEqual({
      contextTokens: 100,
      contextWindow: 1_000_000,
      sessionCostUsd: 0.5
    })
  })
})

describe('CLI command list', () => {
  const init = (sessionId: string, slashCommands?: string[]): AgentEvent => ({
    ...(ev.turnInit(sessionId) as Extract<AgentEvent, { kind: 'turn-init' }>),
    slashCommands,
    terminalSlashCommands: slashCommands ? ['doctor'] : undefined,
    skills: slashCommands ? ['simplify'] : undefined,
    cliVersion: slashCommands ? '2.1.312' : undefined
  })

  test('turn-init list is kept; an identical list keeps the same reference', () => {
    const a = run([init('s1', ['compact', 'context'])])
    expect(a.cliCommands).toEqual({
      slashCommands: ['compact', 'context'],
      terminalSlashCommands: ['doctor'],
      skills: ['simplify'],
      cliVersion: '2.1.312'
    })
    const b = run([init('s1', ['compact', 'context'])], a)
    expect(b.cliCommands).toBe(a.cliCommands)
    const c = run([init('s1', ['compact'])], b)
    expect(c.cliCommands?.slashCommands).toEqual(['compact'])
  })

  test('an init without a list (Codex) keeps whatever was known (null on a fresh state)', () => {
    expect(run([init('s1')]).cliCommands).toBeNull()
    const known = run([init('s1', ['compact'])])
    expect(run([init('s1')], known).cliCommands).toBe(known.cliCommands)
  })
})

test('recorded /compact session replays to one divider, cumulative cost and the post-compact context', () => {
  const raw = readFileSync(
    fileURLToPath(
      new URL('../../test/fixtures/claude-stream/chatui-compact-session.ndjson', import.meta.url)
    ),
    'utf8'
  )
  const events = raw
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => claudeCodeAdapter.parseLine(l))
    .filter((e): e is AgentEvent => e !== null)
  const s = run(events)
  expect(rowsOf(s).filter((i) => i.kind === 'compaction')).toHaveLength(1)
  expect(s.usage.sessionCostUsd).toBeCloseTo(0.014659365)
  expect(s.usage.contextWindow).toBe(1_000_000)
  expect(s.usage.contextTokens).toBe(8036 + 2569 + 39334)
  expect(rowsOf(s).filter((i) => i.kind === 'command-output')).toHaveLength(1)
  expect(s.compacting).toBe(false)
})

describe('custom command errors', () => {
  test('a refused `!shell` line → error command-output named after the sent command', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: '/y check it' },
      {
        kind: 'command-output',
        id: 'u-1',
        command: null,
        text: 'Shell command permission check failed',
        isError: true
      },
      ev.turnResult()
    ])
    const out = rowsOf(s).find((i) => i.kind === 'command-output')
    expect(out).toMatchObject({
      command: 'y',
      text: 'Shell command permission check failed',
      isError: true
    })
  })

  test('without a `/command` user message the error keeps a null command', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: 'plain text' },
      { kind: 'command-output', id: 'u-1', command: null, text: 'boom', isError: true }
    ])
    expect(rowsOf(s).find((i) => i.kind === 'command-output')).toMatchObject({
      command: null,
      isError: true
    })
  })
})

describe('hook output + notices', () => {
  test('hook-output → hook item; notice → notice item', () => {
    const s = run([
      ev.turnInit(),
      { kind: 'user-message', text: 'go' },
      {
        kind: 'hook-output',
        hookId: 'h1',
        hookName: 'PreToolUse:Bash',
        hookEvent: 'PreToolUse',
        effect: 'blocked',
        audience: 'agent',
        text: 'Blocked by policy',
        exitCode: 2
      },
      { kind: 'notice', id: 'n1', level: 'notice', text: 'PostToolUse:Bash says: hi' }
    ])
    expect(rowsOf(s).find((i) => i.kind === 'hook')).toMatchObject({
      hookId: 'h1',
      hookName: 'PreToolUse:Bash',
      effect: 'blocked',
      audience: 'agent',
      text: 'Blocked by policy',
      exitCode: 2
    })
    expect(rowsOf(s).find((i) => i.kind === 'notice')).toMatchObject({
      id: 'n1',
      level: 'notice',
      text: 'PostToolUse:Bash says: hi'
    })
  })

  test('recorded hook session replays hooks in place, between the tool cards', () => {
    const raw = readFileSync(
      fileURLToPath(
        new URL('../../test/fixtures/claude-stream/chatui-hooks.ndjson', import.meta.url)
      ),
      'utf8'
    )
    const events = raw
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => claudeCodeAdapter.parseLine(l))
      .filter((e): e is AgentEvent => e !== null)
    const s = run(events)
    const order = rowsOf(s)
      .filter((i) => i.kind === 'hook' || i.kind === 'notice' || i.kind === 'tool')
      .map((i) =>
        i.kind === 'hook'
          ? `hook:${i.hookName}:${i.effect}`
          : i.kind === 'notice'
            ? 'notice'
            : `tool:${i.invocation.status}`
      )
    expect(order).toEqual([
      'hook:SessionStart:startup:context',
      'hook:UserPromptSubmit:context',
      // The CLI lists a hook-blocked call in result.permission_denials.
      'tool:denied',
      'hook:PreToolUse:Bash:blocked',
      'tool:done',
      'hook:PostToolUse:Bash:failed',
      'notice',
      'hook:Stop:cancelled'
    ])
  })

  // A blocking PreToolUse hook's reason reaches the tool call's result too
  // ("<hook> hook error: [cmd]: <reason>"): the card shows the block, the hook
  // row is folded into it (chat D, cards report 212478ab).
  test('recorded hook session: the block folds into the blocked call', () => {
    const raw = readFileSync(
      fileURLToPath(
        new URL('../../test/fixtures/claude-stream/chatui-hooks.ndjson', import.meta.url)
      ),
      'utf8'
    )
    const events = raw
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => claudeCodeAdapter.parseLine(l))
      .filter((e): e is AgentEvent => e !== null)
    const s = run(events)
    const blocked = rowsOf(s).find(
      (i) => i.kind === 'tool' && i.invocation.status === 'denied'
    ) as Extract<TimelineItem, { kind: 'tool' }>
    expect(blocked.invocation.blockedBy).toMatchObject({
      hookName: 'PreToolUse:Bash',
      audience: 'agent'
    })
    expect(blocked.invocation.blockedBy?.text).toContain('Blocked by policy')
    const hook = rowsOf(s).find((i) => i.kind === 'hook' && i.effect === 'blocked')
    expect(hook).toMatchObject({ foldedInto: blocked.invocation.id })
    // Other hook rows are untouched.
    for (const i of rowsOf(s)) {
      if (i.kind === 'hook' && i.effect !== 'blocked') expect(i.foldedInto).toBeUndefined()
    }
  })

  const blockedHook = (hookId: string, text: string): AgentEvent => ({
    kind: 'hook-output',
    hookId,
    hookName: 'PreToolUse:Bash',
    hookEvent: 'PreToolUse',
    effect: 'blocked',
    audience: 'agent',
    text,
    exitCode: 2
  })
  const hookError = (toolUseId: string, reason: string): AgentEvent => ({
    kind: 'tool-result',
    toolUseId,
    isError: true,
    rawContent: `PreToolUse:Bash hook error: [bash "$CLAUDE_PROJECT_DIR/.claude/hooks/pre.sh"]: ${reason}\n`,
    structured: null
  })
  const toolOf = (s: ChatTimelineState, id: string) =>
    rowsOf(s).find((i) => i.kind === 'tool' && i.invocation.id === id) as Extract<
      TimelineItem,
      { kind: 'tool' }
    >
  const hookOf = (s: ChatTimelineState, id: string) =>
    rowsOf(s).find((i) => i.kind === 'hook' && i.hookId === id) as Extract<
      TimelineItem,
      { kind: 'hook' }
    >

  test('two parallel calls blocked for different reasons: each card gets its own hook', () => {
    const s = run([
      ev.call('t-a', 'Bash'),
      ev.call('t-b', 'Bash'),
      blockedHook('h-a', 'no rm allowed\n'),
      blockedHook('h-b', 'no curl allowed\n'),
      hookError('t-b', 'no curl allowed'),
      hookError('t-a', 'no rm allowed')
    ])
    expect(toolOf(s, 't-a').invocation.blockedBy?.hookId).toBe('h-a')
    expect(toolOf(s, 't-b').invocation.blockedBy?.hookId).toBe('h-b')
    expect(hookOf(s, 'h-a').foldedInto).toBe('t-a')
    expect(hookOf(s, 'h-b').foldedInto).toBe('t-b')
  })

  test("an error that is not that hook's block folds nothing", () => {
    const s = run([
      ev.call('t-c', 'Bash'),
      blockedHook('h-c', 'no rm allowed\n'),
      {
        kind: 'tool-result',
        toolUseId: 't-c',
        isError: true,
        rawContent: 'Exit code 1',
        structured: null
      }
    ])
    expect(toolOf(s, 't-c').invocation.blockedBy).toBeUndefined()
    expect(hookOf(s, 'h-c').foldedInto).toBeUndefined()
  })
})

// ---- Prompt model (permission requests, questions, plan approval) ----------
// Prompt state is derived from the event log only, so a reload (replay of the
// same events) rebuilds it exactly.

describe('prompt model', () => {
  const request = (requestId: string, toolUseId: string, toolName = 'Bash'): AgentEvent => ({
    kind: 'permission-request',
    requestId,
    toolName,
    toolUseId,
    input: { command: 'npm run build' },
    permissionSuggestions: [],
    description: 'Build'
  })
  function run(events: AgentEvent[]): ChatTimelineState {
    let s = initialState()
    s = reducer(s, { type: 'event', event: { kind: 'session-spawn', spawnId: 'sp1' } })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'go' } })
    for (const e of events) s = reducer(s, { type: 'event', event: e })
    return s
  }

  test('a request is pending until answered; the answer is kept with it', () => {
    const pending = run([ev.call('t-1'), request('r1', 't-1')])
    expect(hasPendingPrompt(pending)).toBe(true)
    expect(selectPendingPrompts(pending).map((p) => p.requestId)).toEqual(['r1'])
    expect(selectPromptForTool(pending, 't-1')).toMatchObject({
      requestId: 'r1',
      toolName: 'Bash',
      status: 'pending',
      request: { description: 'Build' }
    })

    const answered = run([
      ev.call('t-1'),
      request('r1', 't-1'),
      {
        kind: 'permission-resolved',
        requestId: 'r1',
        decision: { behavior: 'allow' },
        optionId: 'yes'
      }
    ])
    expect(hasPendingPrompt(answered)).toBe(false)
    expect(selectPromptForTool(answered, 't-1')).toMatchObject({
      status: 'resolved',
      decision: { behavior: 'allow' },
      optionId: 'yes'
    })
  })

  test('a request the host declined on its own (nobody answered in time) says so', () => {
    const s = run([
      request('r1', 't-1'),
      {
        kind: 'permission-resolved',
        requestId: 'r1',
        decision: { behavior: 'deny', message: 'nobody answered' },
        timedOut: true
      }
    ])
    expect(selectPromptForTool(s, 't-1')).toMatchObject({ status: 'resolved', timedOut: true })
    const answered = run([
      request('r1', 't-1'),
      {
        kind: 'permission-resolved',
        requestId: 'r1',
        decision: { behavior: 'deny', message: 'no' }
      }
    ])
    expect(selectPromptForTool(answered, 't-1')?.timedOut).toBeUndefined()
  })

  test('replay of a permission switch without a saved withdrawal retires just the interrupted main request', () => {
    const execution = { turnId: 't1', source: 'provider' as const }
    const request = {
      kind: 'permission-request' as const,
      toolName: 'item/commandExecution/requestApproval',
      toolUseId: 'cmd',
      input: {},
      permissionSuggestions: [],
      execution
    }
    const result = ev.turnResult()
    if (result.kind !== 'result') throw new Error('need result')
    const s = reducer(initialState(), {
      type: 'events',
      events: [
        { ...request, requestId: '0' },
        { ...request, requestId: '1', parentToolUseId: 'other' },
        { ...request, requestId: '2', execution: { ...execution, turnId: 't2' } },
        { ...request, requestId: '3' },
        { kind: 'permission-resolved', requestId: '3', decision: { behavior: 'allow' } },
        { ...result, subtype: 'interrupted', execution },
        {
          kind: 'user-message',
          text: 'Continue the interrupted task with the updated permissions.'
        }
      ]
    })
    expect(selectPendingPrompts(s).map((p) => p.requestId)).toEqual(['1', '2'])
    expect(s.prompts[3].status).toBe('resolved')
  })

  test('the CLI withdrawing a request cancels it', () => {
    const s = run([request('r1', 't-1'), { kind: 'permission-cancelled', requestId: 'r1' }])
    expect(selectPromptForTool(s, 't-1')?.status).toBe('cancelled')
    expect(hasPendingPrompt(s)).toBe(false)
  })

  test('a request dies with its process: exit, respawn, interrupt → expired', () => {
    for (const end of [
      { kind: 'process-exit', code: 0, signal: null },
      { kind: 'session-spawn', spawnId: 'sp2' },
      { kind: 'interrupted' }
    ] as AgentEvent[]) {
      const s = run([request('r1', 't-1'), end])
      expect(selectPromptForTool(s, 't-1')?.status).toBe('expired')
    }
  })

  test('an answered request stays answered when the turn is interrupted (TUI "No")', () => {
    const s = run([
      request('r1', 't-1'),
      {
        kind: 'permission-resolved',
        requestId: 'r1',
        decision: { behavior: 'deny', message: 'no', interrupt: true }
      },
      { kind: 'interrupted' }
    ])
    expect(selectPromptForTool(s, 't-1')?.status).toBe('resolved')
  })

  test('older logs (no permission-resolved): the tool result marks the request answered', () => {
    const s = run([ev.call('t-1'), request('r1', 't-1'), ev.result('t-1')])
    expect(selectPromptForTool(s, 't-1')?.status).toBe('resolved')
    // Codex approvals can carry an empty tool id — never matched by id.
    const codex = run([request('c1', ''), ev.result('')])
    expect(selectPendingPrompts(codex).map((p) => p.requestId)).toEqual(['c1'])
  })

  test('replaying the same events twice does not duplicate a request', () => {
    const s = run([request('r1', 't-1'), request('r1', 't-1')])
    expect(selectPendingPrompts(s)).toHaveLength(1)
  })

  test('permission-mode-changed updates the live permission mode', () => {
    const s = run([{ kind: 'permission-mode-changed', mode: 'acceptEdits' }])
    expect(s.permissionMode).toBe('acceptEdits')
  })
})

// Stop (and a prompt's "No") persists `interrupted`, then the CLI still sends
// the aborted turn's `result`. That result must not count as the NEXT turn's.
test('a result after an interrupt does not leave the next turn looking finished', () => {
  let s = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit() })
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'one' } })
  s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
  const aborted = ev.turnResult()
  if (aborted.kind !== 'result') throw new Error('expected a result event')
  s = reducer(s, {
    type: 'event',
    event: { ...aborted, isError: true, subtype: 'error_during_execution' }
  })
  expect(isInFlight(s)).toBe(false)
  s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'two' } })
  expect(isInFlight(s)).toBe(true)
})

describe('outbox: delivery states on the user message', () => {
  const sent = (id: string, text = id): AgentEvent => ({
    kind: 'user-message',
    id,
    text,
    content: [{ type: 'text', text }]
  })
  const delivery = (
    id: string,
    state: 'sending' | 'delivered' | 'answered' | 'failed' | 'cancelled',
    error?: string
  ): AgentEvent => ({ kind: 'user-message-delivery', id, state, ...(error ? { error } : {}) })
  const userItems = (s: ReturnType<typeof initialState>) =>
    rowsOf(s).filter((i) => i.kind === 'user-text') as Array<
      Extract<ReturnType<typeof initialState>['timeline'][number], { kind: 'user-text' }>
    >

  test('the optimistic bubble is confirmed by id, then follows the delivery states', () => {
    let s = reducer(initialState(), { type: 'user-sent', id: 'm1', text: 'hi' })
    expect(userItems(s)[0]).toMatchObject({ id: 'm1', delivery: 'queued', optimistic: true })
    s = run([sent('m1', 'hi')], s)
    expect(userItems(s)).toHaveLength(1)
    expect(userItems(s)[0]).toMatchObject({ id: 'm1', optimistic: false, delivery: 'queued' })
    s = run([delivery('m1', 'sending'), delivery('m1', 'delivered')], s)
    expect(userItems(s)[0].delivery).toBe('delivered')
    s = run([delivery('m1', 'answered')], s)
    expect(userItems(s)[0].delivery).toBe('answered')
  })

  test('confirmation matches by id, not by position', () => {
    let s = reducer(initialState(), { type: 'user-sent', id: 'a', text: 'first' })
    s = reducer(s, { type: 'user-sent', id: 'b', text: 'second' })
    s = run([sent('b', 'second')], s)
    expect(userItems(s).map((i) => [i.id, i.optimistic])).toEqual([
      ['a', true],
      ['b', false]
    ])
  })

  test('a failed message keeps its bubble with the reason, and is not in flight', () => {
    let s = run([sent('m1', 'hi')])
    expect(isInFlight(s)).toBe(true)
    s = run([delivery('m1', 'failed', 'Claude Code is not installed')], s)
    expect(userItems(s)[0]).toMatchObject({
      text: 'hi',
      delivery: 'failed',
      deliveryError: 'Claude Code is not installed'
    })
    expect(isInFlight(s)).toBe(false)
  })

  test('a send the server never received fails the bubble (kept), not removed', () => {
    let s = reducer(initialState(), { type: 'user-sent', id: 'm1', text: 'hi' })
    s = reducer(s, { type: 'user-send-failed', id: 'm1', error: 'hub unreachable' })
    expect(userItems(s)[0]).toMatchObject({
      id: 'm1',
      delivery: 'failed',
      deliveryError: 'hub unreachable'
    })
    expect(isInFlight(s)).toBe(false)
  })

  test('retry puts a failed message back in flight; replay of failed → delivered balances too', () => {
    let s = run([sent('m1', 'hi'), delivery('m1', 'failed', 'x')])
    s = reducer(s, { type: 'user-retry', id: 'm1' })
    expect(userItems(s)[0].delivery).toBe('queued')
    expect(isInFlight(s)).toBe(true)
    // What a reload replays for the same story:
    const replayed = run([
      sent('m1', 'hi'),
      delivery('m1', 'failed', 'x'),
      delivery('m1', 'delivered')
    ])
    expect(isInFlight(replayed)).toBe(true)
    expect(userItems(replayed)[0].delivery).toBe('delivered')
  })

  test('legacy user-message without id still confirms FIFO', () => {
    let s = reducer(initialState(), { type: 'user-sent', text: 'old style' })
    s = run([{ kind: 'user-message', text: 'old style' }], s)
    expect(userItems(s)).toHaveLength(1)
    expect(userItems(s)[0].optimistic).toBe(false)
  })
})

describe('transport notices', () => {
  test('a notice is shown as its own line', () => {
    const s = run([
      {
        kind: 'notice',
        id: 'n-w',
        level: 'warning',
        code: 'watchdog-killed',
        text: 'Claude Code stopped responding and was stopped.'
      }
    ])
    expect(rowsOf(s).at(-1)).toMatchObject({
      kind: 'notice',
      code: 'watchdog-killed',
      text: 'Claude Code stopped responding and was stopped.'
    })
  })

  test('after a failed resume the fresh session keeps the history above a divider', () => {
    let s = run([
      ev.turnInit('old-sid'),
      { kind: 'user-message', id: 'u0', text: 'earlier' },
      ev.text('a0', 'earlier answer'),
      {
        kind: 'result',
        subtype: 'success',
        isError: false,
        durationMs: 0,
        durationApiMs: 0,
        numTurns: 1,
        totalCostUsd: 0,
        stopReason: null,
        terminalReason: null,
        text: null,
        modelUsage: {},
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0
        },
        permissionDenials: []
      }
    ])
    s = run(
      [
        { kind: 'user-message', id: 'u1', text: 'hello again' },
        {
          kind: 'notice',
          id: 'n-r',
          level: 'warning',
          code: 'resume-failed-fresh-start',
          text: 'could not resume'
        },
        ev.turnInit('new-sid')
      ],
      s
    )
    const kinds = rowsOf(s).map((i) => i.kind)
    expect(kinds).toContain('text')
    expect(rowsOf(s).some((i) => i.kind === 'user-text' && i.text === 'hello again')).toBe(true)
    expect(kinds.filter((k) => k === 'session-start')).toHaveLength(2)
    expect(s.sessionId).toBe('new-sid')
  })

  const freshStart = (id: string): AgentEvent => ({
    kind: 'notice',
    id,
    level: 'warning',
    code: 'resume-failed-fresh-start',
    text: 'could not resume'
  })
  const stderr = (text: string): AgentEvent => ({ kind: 'stderr', text })
  /** A Codex restart whose resume failed: exit, spawn, notice, spawn, new thread. */
  const failedRestart = (n: number): AgentEvent[] => [
    { kind: 'process-exit', code: 0, signal: null },
    { kind: 'session-spawn', spawnId: `sp-${n}a` },
    freshStart(`n-${n}`),
    { kind: 'session-spawn', spawnId: `sp-${n}b` },
    ev.turnInit(`thr-${n}`),
    stderr(`noise ${n}`)
  ]

  test('a failed resume of a conversation that never answered: no notice, rows kept', () => {
    const s = run([
      { kind: 'session-spawn', spawnId: 'sp-0' },
      ev.turnInit('thr-0'),
      stderr('noise 0'),
      ...failedRestart(1),
      ...failedRestart(2),
      ...failedRestart(3)
    ])
    expect(rowsOf(s).filter((i) => i.kind === 'notice')).toHaveLength(0)
    expect(rowsOf(s).filter((i) => i.kind === 'stderr')).toHaveLength(4)
    expect(s.sessionId).toBe('thr-3')
  })

  test('a failed resume after an answer: one notice, repeats without a new answer are not', () => {
    const s = run([
      ev.turnInit('thr-0'),
      { kind: 'user-message', id: 'u0', text: 'earlier' },
      ev.text('a0', 'earlier answer'),
      ev.turnResult(),
      ...failedRestart(1),
      ...failedRestart(2)
    ])
    expect(rowsOf(s).filter((i) => i.kind === 'notice')).toHaveLength(1)
    expect(rowsOf(s).some((i) => i.kind === 'text')).toBe(true)
  })

  test('a message sent into a conversation that never answered does not make its loss news', () => {
    const s = run([
      ev.turnInit('thr-0'),
      { kind: 'user-message', id: 'u1', text: 'hello' },
      freshStart('n-1'),
      ev.turnInit('thr-1')
    ])
    expect(rowsOf(s).filter((i) => i.kind === 'notice')).toHaveLength(0)
    expect(rowsOf(s).some((i) => i.kind === 'user-text' && i.text === 'hello')).toBe(true)
  })

  test('a new thread replacing one that never answered keeps the rows', () => {
    const before = run([
      ev.turnInit('thr-a'),
      { kind: 'user-message', id: 'u0', text: 'earlier' },
      ev.text('a0', 'earlier answer'),
      ev.turnResult(),
      freshStart('n-1'),
      ev.turnInit('thr-b'),
      { kind: 'process-exit', code: 0, signal: null },
      { kind: 'session-spawn', spawnId: 'sp-1' }
    ])
    const s = run([ev.turnInit('thr-c')], before)
    expect(s.rowsEpoch).toBe(before.rowsEpoch)
    expect(rowsOf(s).some((i) => i.kind === 'text')).toBe(true)
    expect(rowsOf(s).filter((i) => i.kind === 'notice')).toHaveLength(1)
    expect(s.sessionId).toBe('thr-c')
  })

  test('an agent start failure is a problem card with its code', () => {
    const s = run([
      {
        kind: 'error',
        message: 'claude was not found on this computer’s PATH',
        detail: { code: 'cli-not-installed', binary: 'claude' }
      }
    ])
    expect(rowsOf(s).at(-1)).toMatchObject({
      kind: 'agent-problem',
      code: 'cli-not-installed',
      binary: 'claude'
    })
  })

  test('a later start resolves the open problem card (and only that one)', () => {
    const failed: AgentEvent = {
      kind: 'error',
      message: 'Process start was cancelled',
      detail: { code: 'spawn-failed' }
    }
    let s = run([failed])
    expect(rowsOf(s).at(-1)).not.toHaveProperty('resolved')
    s = run([{ kind: 'session-spawn', spawnId: 'sp-1' }], s)
    expect(rowsOf(s).at(-1)).toMatchObject({ kind: 'agent-problem', resolved: true })
    // A new failure after it is open again; the earlier card stays resolved.
    s = run([failed], s)
    const cards = rowsOf(s).filter((i) => i.kind === 'agent-problem')
    expect(cards.map((c) => 'resolved' in c && c.resolved === true)).toEqual([true, false])
  })

  test('the same failure again, with no start between, updates the open card — no stack', () => {
    const gone: AgentEvent = {
      kind: 'error',
      message: 'working folder /r/wt no longer exists on this computer',
      detail: { code: 'cwd-missing', path: '/r/wt' }
    }
    let s = run([gone, gone, gone])
    let cards = rowsOf(s).filter((i) => i.kind === 'agent-problem')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ code: 'cwd-missing', path: '/r/wt', attempts: 3 })
    // A different failure is its own card.
    s = run([{ kind: 'error', message: 'nope', detail: { code: 'spawn-failed' } }], s)
    cards = rowsOf(s).filter((i) => i.kind === 'agent-problem')
    expect(cards).toHaveLength(2)
  })
})

describe('turn errors are visible', () => {
  test('Codex account-switch auth failure remains visible when result has no text', () => {
    const message =
      'Your access token could not be refreshed because you signed in to another account.'
    const s = run([
      { kind: 'user-message', text: 'Hello?' },
      { kind: 'error', message },
      {
        kind: 'result',
        subtype: 'error',
        isError: true,
        durationMs: 0,
        durationApiMs: 0,
        numTurns: 1,
        totalCostUsd: 0,
        stopReason: null,
        terminalReason: null,
        text: null,
        modelUsage: {},
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0
        },
        permissionDenials: []
      }
    ])
    expect(rowsOf(s).some((i) => i.kind === 'turn-error' && i.text === message)).toBe(true)
  })

  const errorResult = (text: string | null): AgentEvent => ({
    kind: 'result',
    subtype: 'success',
    isError: true,
    durationMs: 0,
    durationApiMs: 0,
    numTurns: 1,
    totalCostUsd: 0,
    stopReason: null,
    terminalReason: null,
    text,
    modelUsage: {},
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0
    },
    permissionDenials: []
  })

  test('an error result with no reply shows its text as a turn error', () => {
    const s = run([
      { kind: 'user-message', text: 'hi' },
      errorResult('Invalid API key · Please run /login')
    ])
    expect(
      rowsOf(s).some(
        (i) => i.kind === 'turn-error' && i.text === 'Invalid API key · Please run /login'
      )
    ).toBe(true)
  })

  test('an error result after a reply (or without text) adds nothing', () => {
    const s = run([
      { kind: 'user-message', text: 'hi' },
      ev.text('m', 'partial answer'),
      errorResult('partial answer'),
      { kind: 'user-message', text: 'again' },
      errorResult(null)
    ])
    expect(rowsOf(s).some((i) => i.kind === 'turn-error')).toBe(false)
  })
})

// ---- chat A: Stop as a live interrupt ----

const userMsg = (text: string, id?: string): AgentEvent => ({
  kind: 'user-message',
  text,
  ...(id ? { id } : {})
})
const abortedResult = (): Extract<AgentEvent, { kind: 'result' }> => ({
  kind: 'result',
  subtype: 'error_during_execution',
  isError: true,
  durationMs: 0,
  durationApiMs: 0,
  numTurns: 1,
  totalCostUsd: 0,
  stopReason: null,
  terminalReason: 'aborted_streaming',
  text: 'Request interrupted',
  modelUsage: {},
  usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  permissionDenials: []
})

test('the result of a turn the user stopped is an end, not an error: no turn-error line', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: userMsg('go', 'u1') })
  s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
  s = reducer(s, { type: 'event', event: abortedResult() })
  expect(rowsOf(s).some((it) => it.kind === 'turn-error')).toBe(false)
  const result = rowsOf(s).find((it) => it.kind === 'result')
  expect(result).toMatchObject({ isError: false })
  expect(isInFlight(s)).toBe(false)
})

describe('interrupted results without a host interruption event', () => {
  const codexResult = (): AgentEvent => ({
    ...abortedResult(),
    subtype: 'interrupted',
    isError: false,
    terminalReason: null,
    text: null
  })

  test.each([
    ['Codex', codexResult],
    ['Claude', abortedResult]
  ] as const)('%s result adds a visible interruption boundary', (_provider, result) => {
    let s = reducer(initialState(), { type: 'event', event: userMsg('go', 'u1') })
    s = reducer(s, { type: 'event', event: ev.text('progress', 'Checking…') })
    s = reducer(s, { type: 'event', event: result() })
    expect(rowsOf(s).map((it) => it.kind)).toEqual(['user-text', 'text', 'interrupted', 'result'])
    expect(s.lastResult).toMatchObject({ isError: false })
    expect(isInFlight(s)).toBe(false)
    s = reducer(s, { type: 'event', event: userMsg('continue', 'u2') })
    expect(isInFlight(s)).toBe(true)
  })

  test('does not duplicate a persisted interruption marker', () => {
    let s = reducer(initialState(), { type: 'event', event: userMsg('go', 'u1') })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    s = reducer(s, { type: 'event', event: codexResult() })
    expect(rowsOf(s).filter((it) => it.kind === 'interrupted')).toHaveLength(1)
  })
})

test('user-message-popped matches by id when it has one: same text, other id → nothing is removed', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: userMsg('same', 'u1') })
  s = reducer(s, { type: 'event', event: { kind: 'user-message-popped', text: 'same', id: 'u9' } })
  expect(rowsOf(s).filter((it) => it.kind === 'user-text')).toHaveLength(1)
  s = reducer(s, { type: 'event', event: { kind: 'user-message-popped', text: 'same', id: 'u1' } })
  expect(rowsOf(s).filter((it) => it.kind === 'user-text')).toHaveLength(0)
  expect(isInFlight(s)).toBe(false)
})

test('a message Claude Code already had closes its turn with its reason', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: userMsg('again', 'u1') })
  expect(isInFlight(s)).toBe(true)
  s = reducer(s, {
    type: 'event',
    event: { kind: 'interrupted', reason: 'already-in-conversation' }
  })
  expect(isInFlight(s)).toBe(false)
  expect(rowsOf(s).at(-1)).toMatchObject({
    kind: 'interrupted',
    reason: 'already-in-conversation'
  })
})

// ---- chat A: conversation branches (rewind, fork, switch) ----

const answer = (s: ChatTimelineState, text: string): ChatTimelineState => {
  let n = reducer(s, { type: 'event', event: ev.text(`m-${text}`, text) })
  n = reducer(n, { type: 'event', event: ev.turnResult() })
  return n
}

test('rewound: the fold hides the forgotten message and everything after it', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-1') })
  s = reducer(s, { type: 'event', event: userMsg('one', 'u1') })
  s = answer(s, 'r1')
  const from = rowsOf(s).length
  s = reducer(s, { type: 'event', event: userMsg('two', 'u2') })
  s = answer(s, 'r2')
  const upTo = rowsOf(s).length
  s = reducer(s, {
    type: 'event',
    event: { kind: 'conversation-branch', reason: 'rewound', messageId: 'u2' }
  })
  const fold = rowsOf(s).at(-1)
  expect(fold).toMatchObject({ kind: 'conversation-branch', reason: 'rewound', hiddenFrom: from })
  expect((fold as { hiddenCount: number }).hiddenCount).toBe(upTo - from)
  expect(isInFlight(s)).toBe(false)
})

test('forked: what followed the fork point is folded; the new conversation id does not wipe the timeline', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-1') })
  s = reducer(s, { type: 'event', event: userMsg('one', 'u1') })
  s = answer(s, 'r1')
  const nextTurn = rowsOf(s).length
  s = reducer(s, { type: 'event', event: userMsg('two', 'u2') })
  s = answer(s, 'r2')
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'conversation-branch',
      reason: 'forked',
      messageId: 'u1',
      conversationId: 'sid-2'
    }
  })
  expect(rowsOf(s).at(-1)).toMatchObject({ reason: 'forked', hiddenFrom: nextTurn })
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-2') })
  expect(rowsOf(s).some((it) => it.kind === 'user-text' && it.text === 'one')).toBe(true)
  expect(s.sessionId).toBe('sid-2')
})

test('fork-failed: the fork is undone — nothing folded, the same conversation goes on', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-1') })
  s = reducer(s, { type: 'event', event: userMsg('one', 'u1') })
  s = answer(s, 'r1')
  s = reducer(s, { type: 'event', event: userMsg('two', 'u2') })
  s = answer(s, 'r2')
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'conversation-branch',
      reason: 'forked',
      messageId: 'u1',
      conversationId: 'sid-2'
    }
  })
  const forkAt = rowsOf(s).length - 1
  s = reducer(s, {
    type: 'event',
    event: { kind: 'conversation-branch', reason: 'fork-failed', conversationId: 'sid-1' }
  })
  // The fork's row says it failed and folds nothing; no second row.
  expect(rowsOf(s)).toHaveLength(forkAt + 1)
  expect(rowsOf(s)[forkAt]).toMatchObject({ reason: 'fork-failed', hiddenCount: 0 })
  expect(selectFoldedIndexes(rowsOf(s)).size).toBe(0)
  expect(selectActiveUserIds(rowsOf(s))).toEqual(['u1', 'u2'])
  // The original goes on: its turn-init is a restart, nothing is kept pending.
  expect(s.freshStartPending).toBe(false)
})

test('switched: the previous conversation is folded; imported history is answered, never in flight', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-1') })
  s = reducer(s, { type: 'event', event: userMsg('old', 'u1') })
  s = answer(s, 'r1')
  const before = rowsOf(s).length
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'conversation-branch',
      reason: 'switched',
      conversationId: 'sid-9',
      source: 'terminal'
    }
  })
  expect(rowsOf(s).at(-1)).toMatchObject({
    reason: 'switched',
    hiddenFrom: 0,
    hiddenCount: before
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'user-message', text: 'from the TUI', id: 'h1', history: true }
  })
  s = reducer(s, { type: 'event', event: ev.text('h-a', 'tui answer') })
  expect(isInFlight(s)).toBe(false)
  expect(
    rowsOf(s).find((it) => it.kind === 'user-text' && it.text === 'from the TUI')
  ).toMatchObject({
    id: 'h1',
    delivery: 'answered'
  })
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-9') })
  expect(rowsOf(s).some((it) => it.kind === 'user-text' && it.text === 'from the TUI')).toBe(true)
  // A second switch folds only what came after the first.
  const second = rowsOf(s).length
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'conversation-branch',
      reason: 'switched',
      conversationId: 'sid-3',
      source: 'sessions'
    }
  })
  expect(rowsOf(s).at(-1)).toMatchObject({
    hiddenFrom: before + 1,
    hiddenCount: second - before - 1
  })
})

test('selectActiveUserIds: messages still in the conversation (folds and history honoured)', () => {
  let s: ChatTimelineState = initialState()
  s = reducer(s, { type: 'event', event: ev.turnInit('sid-1') })
  s = reducer(s, { type: 'event', event: userMsg('one', 'u1') })
  s = answer(s, 'r1')
  s = reducer(s, { type: 'event', event: userMsg('two', 'u2') })
  s = answer(s, 'r2')
  s = reducer(s, { type: 'event', event: userMsg('legacy') })
  s = answer(s, 'r3')
  expect([...selectActiveUserIds(rowsOf(s))]).toEqual(['u1', 'u2'])
  s = reducer(s, {
    type: 'event',
    event: { kind: 'conversation-branch', reason: 'rewound', messageId: 'u2' }
  })
  expect([...selectActiveUserIds(rowsOf(s))]).toEqual(['u1'])
  s = reducer(s, {
    type: 'event',
    event: {
      kind: 'conversation-branch',
      reason: 'switched',
      conversationId: 'x',
      source: 'sessions'
    }
  })
  s = reducer(s, {
    type: 'event',
    event: { kind: 'user-message', text: 'h', id: 'h1', history: true }
  })
  expect([...selectActiveUserIds(rowsOf(s))]).toEqual(['h1'])
})

describe('composer: attachments + CLI command details', () => {
  const file = {
    artifactId: 'a1',
    name: 'red.png',
    kind: 'image' as const,
    mediaType: 'image/png' as const,
    size: 9
  }

  test('a user message carries its attachments into the bubble (replay)', () => {
    const s = reducer(initialState(), {
      type: 'event',
      event: {
        kind: 'user-message',
        id: 'm1',
        text: 'what colour?',
        content: [
          { type: 'attachment', attachment: file },
          { type: 'text', text: 'what colour?' }
        ]
      }
    })
    expect(rowsOf(s)[0]).toMatchObject({
      kind: 'user-text',
      text: 'what colour?',
      attachments: [file]
    })
  })

  test('an imported user message (conversation history) keeps its attachments', () => {
    const s = reducer(initialState(), {
      type: 'event',
      event: {
        kind: 'user-message',
        id: 'm1',
        text: 'what colour?',
        history: true,
        content: [
          { type: 'attachment', attachment: file },
          { type: 'text', text: 'what colour?' }
        ]
      }
    })
    expect(rowsOf(s)[0]).toMatchObject({
      kind: 'user-text',
      delivery: 'answered',
      attachments: [file]
    })
  })

  test('the optimistic bubble shows them at once, and keeps them when confirmed', () => {
    const content = [{ type: 'attachment' as const, attachment: file }]
    let s = reducer(initialState(), { type: 'user-sent', id: 'm1', text: '', content })
    expect(rowsOf(s)[0]).toMatchObject({ kind: 'user-text', text: '', attachments: [file] })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', id: 'm1', text: '', content } })
    expect(rowsOf(s)).toHaveLength(1)
    expect(rowsOf(s)[0]).toMatchObject({ attachments: [file], optimistic: false })
  })

  test('a text-only message has no attachments field', () => {
    const s = reducer(initialState(), {
      type: 'event',
      event: { kind: 'user-message', id: 'm1', text: 'hi', content: [{ type: 'text', text: 'hi' }] }
    })
    expect(rowsOf(s)[0]).not.toHaveProperty('attachments')
  })

  test('cli-command-details: kept by name, and survives a new conversation (restart)', () => {
    let s = reducer(initialState(), { type: 'event', event: ev.turnInit('s1') })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'cli-command-details',
        commands: [
          { name: 'compact', description: 'Free up context', argumentHint: '<instructions>' }
        ]
      }
    })
    expect(s.cliCommandDetails).toEqual({
      compact: { description: 'Free up context', argumentHint: '<instructions>' }
    })
    s = reducer(s, { type: 'process-exit', sessionId: 's1', code: 0, signal: null })
    s = reducer(s, { type: 'event', event: ev.turnInit('s2') })
    expect(s.sessionId).toBe('s2')
    expect(s.cliCommandDetails).toEqual({
      compact: { description: 'Free up context', argumentHint: '<instructions>' }
    })
  })
})

describe('selectConversationAttachmentBytes', () => {
  const pdf = (artifactId: string, size: number) => ({
    artifactId,
    name: `${artifactId}.pdf`,
    kind: 'pdf' as const,
    mediaType: 'application/pdf' as const,
    size
  })
  const msg = (id: string, size: number): AgentEvent => ({
    kind: 'user-message',
    id,
    text: '',
    content: [{ type: 'attachment', attachment: pdf(id, size) }]
  })

  test('sums the files of the conversation since its last compaction (encoded size)', () => {
    let s = reducer(initialState(), { type: 'event', event: msg('m0', 300) })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'compact-boundary', trigger: 'manual', preTokens: 1 } as AgentEvent
    })
    s = reducer(s, { type: 'event', event: msg('m1', 6) })
    s = reducer(s, {
      type: 'user-sent',
      id: 'm2',
      text: '',
      content: [{ type: 'attachment', attachment: pdf('m2', 3) }]
    })
    expect(selectConversationAttachmentBytes(s)).toBe(8 + 4)
  })
})

// ---- chat D: a turn the agent starts by itself (no user message) ----------
// Claude Code answers a finished background task (or a hook) with a new turn:
// turn-init, output, result — nothing the user sent opens it. The chat must read
// it as working (indicator, Stop, queueing) until its result. Codex never does
// this; its handshake sends a synthetic turn-init with no message.

describe('agent-started turn', () => {
  const claude = () => initialState({ agentStartedTurns: true })
  const firstTurnDone = (s: ChatTimelineState): ChatTimelineState => {
    let n = reducer(s, { type: 'event', event: ev.turnInit() })
    n = reducer(n, { type: 'user-sent', id: 'u1', text: 'run it in the background' })
    n = reducer(n, { type: 'event', event: userMsg('run it in the background', 'u1') })
    n = reducer(n, { type: 'event', event: ev.call('t-bg', 'Bash') })
    n = reducer(n, { type: 'event', event: ev.result('t-bg') })
    n = reducer(n, { type: 'event', event: ev.text('m-1', 'started') })
    n = reducer(n, { type: 'event', event: ev.turnResult() })
    expect(isTurnOpen(n)).toBe(false)
    return n
  }

  test('output no message opened opens a turn; its result closes it', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    expect(isTurnOpen(s)).toBe(false) // an init alone is not work
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'the loop finished') })
    expect(isTurnOpen(s)).toBe(true)
    expect(isInFlight(s)).toBe(false) // no USER turn: the counters are untouched
    const counted = s.resultCount
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    expect(isTurnOpen(s)).toBe(false)
    expect(s.resultCount).toBe(counted)
  })

  test('a live stream start opens it too (before any saved row)', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm-live' } })
    expect(isTurnOpen(s)).toBe(true)
  })

  test('Codex (capability off) never opens one: the default state, handshake init included', () => {
    let s = initialState()
    s = reducer(s, { type: 'event', event: ev.turnInit('thread') })
    expect(isTurnOpen(s)).toBe(false)
    s = firstTurnDone(s)
    s = reducer(s, { type: 'event', event: ev.text('m-late', 'late item') })
    expect(isTurnOpen(s)).toBe(false)
    expect(s.agentTurnOpen).toBe(false)
  })

  test("a background sub-agent's output does not open a main turn", () => {
    let s = firstTurnDone(claude())
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'assistant-text',
        messageId: 'm-sub',
        text: 'sub',
        parentToolUseId: 'toolu_bg'
      }
    })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'tool-call',
        id: 't-sub',
        name: 'Read',
        input: {},
        parentToolUseId: 'toolu_bg'
      }
    })
    expect(isTurnOpen(s)).toBe(false)
  })

  test('output while a prompt waits does not open a turn', () => {
    let s = claude()
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    // A prompt waits (e.g. replayed mid-prompt) and no turn is open.
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'permission-request',
        requestId: 'r1',
        toolName: 'Bash',
        toolUseId: 't-p',
        input: { command: 'ls' },
        permissionSuggestions: [],
        description: 'List'
      } as AgentEvent
    })
    expect(hasPendingPrompt(s)).toBe(true)
    expect(s.agentTurnOpen).toBe(false)
    s = reducer(s, { type: 'event', event: ev.text('m-x', 'while waiting') })
    expect(s.agentTurnOpen).toBe(false)
  })

  test('imported history (a switched / handed-over conversation) never opens a turn', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'conversation-branch',
        reason: 'switched',
        conversationId: 'sid-9',
        source: 'terminal'
      }
    } as never)
    s = reducer(s, {
      type: 'event',
      event: { kind: 'user-message', text: 'from the TUI', id: 'h1', history: true }
    })
    s = reducer(s, { type: 'event', event: ev.text('h-a', 'tui answer') })
    s = reducer(s, { type: 'event', event: ev.call('h-t', 'Read') })
    expect(isTurnOpen(s)).toBe(false)
    // The live session starts: its own agent-started output counts again.
    s = reducer(s, { type: 'event', event: ev.turnInit('sid-9') })
    s = reducer(s, { type: 'event', event: ev.text('m-live', 'background done') })
    expect(isTurnOpen(s)).toBe(true)
  })

  test('a message sent during an agent turn waits for its own result', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'agent turn') })
    s = reducer(s, { type: 'user-sent', id: 'u2', text: 'next' })
    expect(isTurnOpen(s)).toBe(true)
    // The agent turn's result first (the CLI runs turns one after another).
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    expect(isTurnOpen(s)).toBe(true)
    expect(isInFlight(s)).toBe(true)
    s = reducer(s, { type: 'event', event: userMsg('next', 'u2') })
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'answer to next') })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    expect(isTurnOpen(s)).toBe(false)
  })

  test('Stop during an agent turn: the interrupt closes it and marks where it was cut', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'agent turn') })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    expect(isTurnOpen(s)).toBe(false)
    expect(rowsOf(s).at(-1)?.kind).toBe('interrupted')
    // Its aborted result does not finish the NEXT turn early.
    s = reducer(s, { type: 'event', event: abortedResult() })
    s = reducer(s, { type: 'user-sent', id: 'u3', text: 'again' })
    expect(isTurnOpen(s)).toBe(true)
  })

  // Stop is not instant at the CLI: it still writes what it had before it read the
  // interrupt, then ends the turn with an aborted result. That output must not
  // read as a NEW turn the agent started (the Stop button and spinner coming back).
  const lateOutput = (s: ChatTimelineState): ChatTimelineState => {
    let n = reducer(s, {
      type: 'event',
      event: { kind: 'stream-block-delta', blockIndex: 0, deltaType: 'text', text: ' more' }
    })
    n = reducer(n, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm-late' } })
    n = reducer(n, { type: 'event', event: ev.text('m-late', 'more') })
    return reducer(n, { type: 'event', event: ev.call('t-late', 'Bash') })
  }

  test("Stop: the stopped turn's last output does not reopen it; the next agent turn opens", () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'user-sent', id: 'u2', text: 'write' })
    s = reducer(s, { type: 'event', event: userMsg('write', 'u2') })
    s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm-2' } })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    expect(isTurnOpen(s)).toBe(false)
    s = lateOutput(s)
    expect(isTurnOpen(s)).toBe(false)
    s = reducer(s, { type: 'event', event: abortedResult() })
    expect(isTurnOpen(s)).toBe(false)
    // After the stopped turn's end, output again opens a turn the agent started.
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'the loop finished') })
    expect(isTurnOpen(s)).toBe(true)
  })

  test('Stop of an agent turn: its last output does not reopen it', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'agent turn') })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    s = lateOutput(s)
    expect(isTurnOpen(s)).toBe(false)
  })

  test('Stop whose process was replaced (no aborted result): the new process opens turns', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'agent turn') })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    s = reducer(s, { type: 'event', event: { kind: 'session-spawn', spawnId: 'sp-2' } })
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'new process speaks') })
    expect(isTurnOpen(s)).toBe(true)
  })

  test('a turn that never ran (already in the conversation) holds nothing back', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'user-sent', id: 'u2', text: 'dup' })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'interrupted', reason: 'already-in-conversation' }
    })
    expect(isTurnOpen(s)).toBe(false)
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'agent turn') })
    expect(isTurnOpen(s)).toBe(true)
  })

  test('the process ending closes it', () => {
    let s = firstTurnDone(claude())
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'agent turn') })
    s = reducer(s, { type: 'process-exit', sessionId: 'sid-1', code: 1, signal: null })
    expect(isTurnOpen(s)).toBe(false)
  })

  test("reset keeps the provider's capability", () => {
    let s = reducer(claude(), { type: 'reset' })
    expect(s.agentStartedTurns).toBe(true)
    s = reducer(s, { type: 'configure', agentStartedTurns: false })
    expect(s.agentStartedTurns).toBe(false)
  })

  test('the working label reads the agent turn, not the turn before it', () => {
    let s = claude()
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'user-sent', id: 'u1', text: 'read it' })
    s = reducer(s, { type: 'event', event: userMsg('read it', 'u1') })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'tool-call', id: 't-r', name: 'Read', input: { file_path: '/repo/a.ts' } }
    })
    s = reducer(s, { type: 'event', event: ev.result('t-r') })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    // The agent's own turn starts streaming; nothing of it is a row yet.
    s = reducer(s, { type: 'event', event: { kind: 'stream-message-start', messageId: 'm-live' } })
    expect(isTurnOpen(s)).toBe(true)
    expect(deriveLoadingLabel(s)).toBeNull()
  })
})

describe('a new conversation starting with a message already sent to it', () => {
  // A new task's default provider (Codex) announces its session at spawn; the
  // tab is switched to Claude, which announces its own only once the first
  // message reached it. That message belongs to the new conversation.
  test('keeps the message, in flight, and drops only the old session', () => {
    let s = initialState()
    s = reducer(s, { type: 'event', event: ev.turnInit('codex-thread') })
    s = reducer(s, { type: 'event', event: { kind: 'session-spawn', spawnId: 'claude' } })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', id: 'u1', text: 'first' } })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'user-message-delivery', id: 'u1', state: 'delivered' }
    })
    s = reducer(s, { type: 'event', event: ev.turnInit('claude-session') })
    expect(rowsOf(s).map((r) => r.kind)).toEqual(['session-start', 'user-text'])
    expect(rowsOf(s)[0]).toMatchObject({ sessionId: 'claude-session' })
    expect(rowsOf(s)[1]).toMatchObject({ id: 'u1', text: 'first', delivery: 'delivered' })
    expect(isInFlight(s)).toBe(true)
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    expect(isInFlight(s)).toBe(false)
  })

  test('still clears the previous conversation, answered messages included', () => {
    let s = initialState()
    s = reducer(s, { type: 'event', event: ev.turnInit('old') })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', id: 'u0', text: 'old q' } })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', id: 'u1', text: 'new q' } })
    s = reducer(s, { type: 'event', event: ev.turnInit('new') })
    expect(rowsOf(s).map((r) => (r.kind === 'user-text' ? r.text : r.kind))).toEqual([
      'session-start',
      'new q'
    ])
    expect(isInFlight(s)).toBe(true)
  })
})

describe('background sub-agents (Agent run in the background)', () => {
  const started = (toolUseId: string): Extract<AgentEvent, { kind: 'sub-agent' }> => ({
    kind: 'sub-agent',
    phase: 'in-flight',
    toolUseId,
    description: 'bg',
    raw: {}
  })
  /** The Agent tool's immediate answer for a background run: it launched, it did not finish. */
  const launched = (toolUseId: string): AgentEvent => ({
    kind: 'tool-result',
    toolUseId,
    isError: false,
    rawContent: 'Async agent launched successfully.',
    structured: { isAsync: true, status: 'async_launched', agentId: 'a1' }
  })
  const notified = (toolUseId: string, status: string): AgentEvent => ({
    kind: 'sub-agent',
    phase: 'in-flight',
    toolUseId,
    status,
    raw: {}
  })
  const subAgent = (s: ChatTimelineState, toolUseId: string) => {
    const row = rowsOf(s).find((i) => i.kind === 'sub-agent' && i.toolUseId === toolUseId)
    if (!row || row.kind !== 'sub-agent') throw new Error('missing')
    return row
  }
  const running = (): ChatTimelineState => {
    let s = initialState()
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'user-sent', text: 'go' })
    s = reducer(s, { type: 'event', event: ev.call('tu_BG', 'Agent') })
    s = reducer(s, { type: 'event', event: started('tu_BG') })
    return reducer(s, { type: 'event', event: launched('tu_BG') })
  }

  test('the launch tool-result keeps the row in flight', () => {
    const row = subAgent(running(), 'tu_BG')
    expect(row.phase).toBe('in-flight')
    expect(row.status).toBeUndefined()
  })

  test('the end of the turn that launched it keeps the row in flight', () => {
    const s = reducer(running(), { type: 'event', event: ev.turnResult() })
    expect(subAgent(s, 'tu_BG').phase).toBe('in-flight')
  })

  test('its completed notification closes the row', () => {
    const s = reducer(running(), { type: 'event', event: notified('tu_BG', 'completed') })
    const row = subAgent(s, 'tu_BG')
    expect(row.phase).toBe('completed')
    expect(row.status).toBe('completed')
  })

  test('a stopped / failed notification fails the row', () => {
    for (const status of ['stopped', 'killed', 'failed']) {
      const s = reducer(running(), { type: 'event', event: notified('tu_BG', status) })
      expect(subAgent(s, 'tu_BG').phase).toBe('failed')
    }
  })

  test('a running notification keeps the row in flight', () => {
    const s = reducer(running(), { type: 'event', event: notified('tu_BG', 'running') })
    expect(subAgent(s, 'tu_BG').phase).toBe('in-flight')
  })

  test('a new agent process stops it: the old process took it down', () => {
    let s = reducer(running(), { type: 'event', event: ev.turnResult() })
    s = reducer(s, { type: 'event', event: { kind: 'session-spawn', spawnId: 'next' } })
    const row = subAgent(s, 'tu_BG')
    expect(row.phase).toBe('failed')
    expect(row.status).toBe('stopped')
  })

  test('the agent process exiting stops it', () => {
    let s = reducer(running(), { type: 'event', event: ev.turnResult() })
    s = reducer(s, { type: 'event', event: { kind: 'process-exit', code: 0, signal: null } })
    const row = subAgent(s, 'tu_BG')
    expect(row.phase).toBe('failed')
    expect(row.status).toBe('stopped')
  })

  test('a foreground sub-agent still closes on its tool-result', () => {
    let s = initialState()
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: started('tu_FG') })
    s = reducer(s, { type: 'event', event: ev.result('tu_FG') })
    expect(subAgent(s, 'tu_FG').phase).toBe('completed')
  })

  describe('the turn the agent opens to answer it names it (turn-trigger)', () => {
    const claudeRunning = (): ChatTimelineState => {
      let s = initialState({ agentStartedTurns: true })
      s = reducer(s, { type: 'event', event: ev.turnInit() })
      s = reducer(s, { type: 'user-sent', id: 'u1', text: 'go' })
      s = reducer(s, { type: 'event', event: userMsg('go', 'u1') })
      s = reducer(s, { type: 'event', event: ev.call('tu_A', 'Agent') })
      s = reducer(s, { type: 'event', event: started('tu_A') })
      s = reducer(s, { type: 'event', event: launched('tu_A') })
      s = reducer(s, { type: 'event', event: ev.call('tu_B', 'Agent') })
      s = reducer(s, { type: 'event', event: { ...started('tu_B'), description: 'second' } })
      return reducer(s, { type: 'event', event: launched('tu_B') })
    }
    const triggers = (s: ChatTimelineState) =>
      rowsOf(s).flatMap((r) => (r.kind === 'turn-trigger' ? [r.subAgents] : []))

    test('ended between turns: a turn-trigger row goes before the reply it opened', () => {
      let s = reducer(claudeRunning(), { type: 'event', event: ev.turnResult() })
      s = reducer(s, { type: 'event', event: notified('tu_A', 'completed') })
      s = reducer(s, { type: 'event', event: ev.text('m-2', 'A finished') })
      const kinds = rowsOf(s).map((r) => r.kind)
      expect(kinds.slice(-2)).toEqual(['turn-trigger', 'text'])
      expect(triggers(s)).toEqual([[{ toolUseId: 'tu_A', description: 'bg' }]])
      expect(s.turnTriggers).toEqual([])
    })

    test('two ended before the turn opened: one row names both (a failed one marked)', () => {
      let s = reducer(claudeRunning(), { type: 'event', event: ev.turnResult() })
      s = reducer(s, { type: 'event', event: notified('tu_A', 'completed') })
      s = reducer(s, { type: 'event', event: notified('tu_B', 'failed') })
      s = reducer(s, { type: 'event', event: ev.text('m-2', 'both done') })
      expect(triggers(s)).toEqual([
        [
          { toolUseId: 'tu_A', description: 'bg' },
          { toolUseId: 'tu_B', description: 'second', failed: true }
        ]
      ])
    })

    test('ended while the turn still ran: its result answers it, no later turn names it', () => {
      let s = reducer(claudeRunning(), { type: 'event', event: notified('tu_A', 'completed') })
      s = reducer(s, { type: 'event', event: ev.turnResult() })
      s = reducer(s, { type: 'event', event: ev.text('m-2', 'something else') })
      expect(triggers(s)).toEqual([])
    })

    test('the user writing first: their message is what the next turn answers', () => {
      let s = reducer(claudeRunning(), { type: 'event', event: ev.turnResult() })
      s = reducer(s, { type: 'event', event: notified('tu_A', 'completed') })
      s = reducer(s, { type: 'user-sent', id: 'u2', text: 'next' })
      s = reducer(s, { type: 'event', event: userMsg('next', 'u2') })
      s = reducer(s, { type: 'event', event: ev.text('m-2', 'answer') })
      expect(triggers(s)).toEqual([])
    })

    test('a provider that never opens turns (Codex) gets no trigger rows', () => {
      let s = initialState()
      s = reducer(s, { type: 'event', event: ev.turnInit() })
      s = reducer(s, { type: 'user-sent', id: 'u1', text: 'go' })
      s = reducer(s, {
        type: 'event',
        event: { ...started('tu_C'), backgrounded: true }
      })
      s = reducer(s, { type: 'event', event: ev.turnResult() })
      s = reducer(s, {
        type: 'event',
        event: {
          kind: 'sub-agent',
          phase: 'completed',
          toolUseId: 'tu_C',
          status: 'completed',
          raw: null
        }
      })
      s = reducer(s, { type: 'event', event: ev.text('m-2', 'late') })
      expect(triggers(s)).toEqual([])
    })
  })
})

describe('background notifications (Monitor events, ended background commands)', () => {
  const claude = () => initialState({ agentStartedTurns: true })
  /** A user turn that started a Monitor, done. */
  const monitoring = (): ChatTimelineState => {
    let s = reducer(claude(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'user-sent', id: 'u1', text: 'watch it' })
    s = reducer(s, { type: 'event', event: userMsg('watch it', 'u1') })
    s = reducer(s, { type: 'event', event: ev.call('tu_MON', 'Monitor') })
    s = reducer(s, { type: 'event', event: ev.result('tu_MON') })
    s = reducer(s, { type: 'event', event: ev.text('m-1', 'watching') })
    return reducer(s, { type: 'event', event: ev.turnResult() })
  }
  const monitorEvent = (uuid: string, line: string): AgentEvent => ({
    kind: 'background-notification',
    uuid,
    taskId: 'bzdf0phch',
    summary: 'Monitor event: "demo subtask"',
    event: line
  })
  const notificationsOf = (s: ChatTimelineState) =>
    rowsOf(s).flatMap((r) => (r.kind === 'turn-trigger' ? [r.notifications ?? []] : []))

  test('a Monitor event opening a turn: a turn-trigger row names it before the reply', () => {
    let s = reducer(monitoring(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: monitorEvent('n1', 'status=in_progress') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'Baseline: in progress') })
    expect(
      rowsOf(s)
        .map((r) => r.kind)
        .slice(-2)
    ).toEqual(['turn-trigger', 'text'])
    expect(notificationsOf(s)).toEqual([
      [
        {
          uuid: 'n1',
          taskId: 'bzdf0phch',
          summary: 'Monitor event: "demo subtask"',
          event: 'status=in_progress'
        }
      ]
    ])
    const row = rowsOf(s).find((r) => r.kind === 'turn-trigger')
    expect(row?.kind === 'turn-trigger' && row.subAgents).toEqual([])
  })

  test('each turn names only its own notifications', () => {
    let s = reducer(monitoring(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: monitorEvent('n1', 'first') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'got first') })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: monitorEvent('n2', 'second') })
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'got second') })
    expect(notificationsOf(s).map((list) => list.map((n) => n.event))).toEqual([
      ['first'],
      ['second']
    ])
  })

  test('the same record twice (a re-read) is named once', () => {
    let s = reducer(monitoring(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: monitorEvent('n1', 'first') })
    s = reducer(s, { type: 'event', event: monitorEvent('n1', 'first') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'got it') })
    expect(notificationsOf(s)).toHaveLength(1)
    expect(notificationsOf(s)[0]).toHaveLength(1)
  })

  test("one the CLI folded into the user's turn: no row (the user's message opened it)", () => {
    let s = reducer(monitoring(), { type: 'user-sent', id: 'u2', text: 'status?' })
    s = reducer(s, { type: 'event', event: userMsg('status?', 'u2') })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: monitorEvent('n1', 'mid') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'answer') })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'later, unexplained') })
    expect(notificationsOf(s)).toEqual([])
  })

  test("a background sub-agent's own notification is not named twice", () => {
    let s = reducer(claude(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'user-sent', id: 'u1', text: 'go' })
    s = reducer(s, { type: 'event', event: userMsg('go', 'u1') })
    s = reducer(s, { type: 'event', event: ev.call('tu_A', 'Agent') })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'sub-agent',
        phase: 'in-flight',
        toolUseId: 'tu_A',
        description: 'bg',
        raw: {}
      }
    })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'tool-result',
        toolUseId: 'tu_A',
        isError: false,
        rawContent: 'Async agent launched successfully.',
        structured: { isAsync: true, status: 'async_launched', agentId: 'a1' }
      }
    })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'sub-agent',
        phase: 'in-flight',
        toolUseId: 'tu_A',
        status: 'completed',
        raw: {}
      }
    })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'background-notification',
        uuid: 'n-agent',
        taskId: 'a1',
        toolUseId: 'tu_A',
        status: 'completed',
        summary: 'Agent "bg" completed'
      }
    })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'bg done') })
    const rows = rowsOf(s).filter((r) => r.kind === 'turn-trigger')
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row.kind === 'turn-trigger' && row.subAgents.map((a) => a.toolUseId)).toEqual(['tu_A'])
    expect(row.kind === 'turn-trigger' && (row.notifications ?? [])).toEqual([])
  })

  test('a pending notification never names a turn the user opened later', () => {
    let s = reducer(monitoring(), { type: 'event', event: monitorEvent('n1', 'unanswered') })
    s = reducer(s, { type: 'user-sent', id: 'u2', text: 'next' })
    s = reducer(s, { type: 'event', event: userMsg('next', 'u2') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'answer') })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    s = reducer(s, { type: 'event', event: ev.text('m-3', 'agent turn') })
    expect(notificationsOf(s)).toEqual([])
  })
})

describe('schedules the agent set (CronCreate)', () => {
  const claude = () => initialState({ agentStartedTurns: true })
  const T = 1_797_000_000_000
  /** A user turn that set a one-shot and a recurring schedule, done. */
  const scheduling = (): ChatTimelineState => {
    let s = reducer(claude(), {
      type: 'event',
      event: { kind: 'session-spawn', spawnId: 'p1' } as AgentEvent
    })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'user-sent', id: 'u1', text: 'check tomorrow' })
    s = reducer(s, { type: 'event', event: userMsg('check tomorrow', 'u1') })
    s = reducer(s, {
      type: 'event',
      at: T,
      event: {
        kind: 'tool-call',
        id: 'tu_C1',
        name: 'CronCreate',
        input: { cron: '13 9 21 12 *', prompt: 'Check Google Admin', recurring: false }
      }
    })
    s = reducer(s, {
      type: 'event',
      at: T,
      event: {
        kind: 'tool-result',
        toolUseId: 'tu_C1',
        isError: false,
        rawContent: 'Scheduled one-shot task 0d171693 (13 9 21 12 *). Next run: Dec 21 9:13am.',
        structured: {
          id: '0d171693',
          humanSchedule: '13 9 21 12 *',
          recurring: false,
          nextFireAt: T + 9e6
        }
      }
    })
    s = reducer(s, {
      type: 'event',
      at: T,
      event: {
        kind: 'tool-call',
        id: 'tu_C2',
        name: 'CronCreate',
        input: { cron: '7 * * * *', prompt: 'check subtasks' }
      }
    })
    s = reducer(s, {
      type: 'event',
      at: T,
      event: {
        kind: 'tool-result',
        toolUseId: 'tu_C2',
        isError: false,
        rawContent: 'Scheduled recurring job 1d3201b2 (Every hour at :07). Next run: …',
        structured: {
          id: '1d3201b2',
          humanSchedule: 'Every hour at :07',
          recurring: true,
          nextFireAt: T + 6e5,
          maxAgeMs: 2592000000
        }
      }
    })
    s = reducer(s, { type: 'event', event: ev.text('m-1', 'scheduled') })
    return reducer(s, { type: 'event', event: ev.turnResult() })
  }
  const ids = (s: ChatTimelineState) => [...s.schedules.schedules.keys()]
  const fired = (uuid: string, prompt: string): AgentEvent => ({
    kind: 'scheduled-prompt',
    uuid,
    prompt
  })
  const triggerSchedules = (s: ChatTimelineState) =>
    rowsOf(s).flatMap((r) => (r.kind === 'turn-trigger' ? [r.schedules ?? []] : []))

  test('CronCreate results set schedules, in order', () => {
    expect(ids(scheduling())).toEqual(['0d171693', '1d3201b2'])
  })

  test('a schedule running its prompt: a turn-trigger row names it; a one-shot is then gone', () => {
    let s = reducer(scheduling(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', at: T + 9e6, event: fired('f1', 'Check Google Admin') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'Your phone is listed') })
    expect(
      rowsOf(s)
        .map((r) => r.kind)
        .slice(-2)
    ).toEqual(['turn-trigger', 'text'])
    expect(triggerSchedules(s)).toEqual([
      [
        {
          uuid: 'f1',
          prompt: 'Check Google Admin',
          jobId: '0d171693',
          schedule: '13 9 21 12 *',
          recurring: false
        }
      ]
    ])
    expect(ids(s)).toEqual(['1d3201b2'])
  })

  test('a recurring one keeps going, its last run recorded', () => {
    let s = reducer(scheduling(), { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', at: T + 6e5, event: fired('f2', 'check subtasks') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'all fine') })
    expect(ids(s)).toEqual(['0d171693', '1d3201b2'])
    expect(s.schedules.schedules.get('1d3201b2')?.lastRunAt).toBe(T + 6e5)
  })

  test('CronDelete removes it', () => {
    let s = reducer(scheduling(), {
      type: 'event',
      event: { kind: 'tool-call', id: 'tu_D', name: 'CronDelete', input: { id: '1d3201b2' } }
    })
    s = reducer(s, {
      type: 'event',
      event: {
        kind: 'tool-result',
        toolUseId: 'tu_D',
        isError: false,
        rawContent: 'Cancelled job 1d3201b2.',
        structured: { id: '1d3201b2' }
      }
    })
    expect(ids(s)).toEqual(['0d171693'])
  })

  test('the process ending, or another process starting, ends them all', () => {
    const exited = reducer(scheduling(), {
      type: 'event',
      event: { kind: 'process-exit', code: 0, signal: null }
    })
    expect(ids(exited)).toEqual([])
    const respawned = reducer(scheduling(), {
      type: 'event',
      event: { kind: 'session-spawn', spawnId: 'p2' } as AgentEvent
    })
    expect(ids(respawned)).toEqual([])
    const same = reducer(scheduling(), {
      type: 'event',
      event: { kind: 'session-spawn', spawnId: 'p1' } as AgentEvent
    })
    expect(ids(same)).toEqual(['0d171693', '1d3201b2'])
  })

  test("a firing the user's turn already answered names nothing", () => {
    let s = reducer(scheduling(), { type: 'event', event: fired('f1', 'check subtasks') })
    s = reducer(s, { type: 'user-sent', id: 'u2', text: 'next' })
    s = reducer(s, { type: 'event', event: userMsg('next', 'u2') })
    s = reducer(s, { type: 'event', event: ev.text('m-2', 'answer') })
    expect(triggerSchedules(s)).toEqual([])
  })

  test('survives a checkpoint round trip', () => {
    const s = scheduling()
    const back = decodeTimelineState(encodeTimelineState(s, 0))
    expect(back.schedules.schedules.get('1d3201b2')).toEqual(s.schedules.schedules.get('1d3201b2'))
  })
})

describe('interrupted marker', () => {
  /** The markers the chat shows. */
  const interrupted = (s: ChatTimelineState) =>
    rowsOf(s).filter((i) => i.kind === 'interrupted' && !i.superseded)

  test('a second interrupt of the same user turn shows one marker, after the work', () => {
    // Stop pressed before the CLI had the message, which then ran anyway and
    // was stopped again: one turn, one "Turn interrupted".
    let s = initialState({ agentStartedTurns: true })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'plan it', id: 'u1' } })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'user-message-delivery', id: 'u1', state: 'delivered' }
    })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'assistant-thinking', messageId: 'm1', text: '', hasSignature: true }
    })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    expect(interrupted(s)).toHaveLength(1)
    // The marker shown is the turn's last boundary: after the work.
    const rows = rowsOf(s)
    expect(rows[rows.length - 1]).toMatchObject({ kind: 'interrupted' })
    expect(rows[rows.length - 1]).not.toHaveProperty('superseded')
    expect(isTurnOpen(s)).toBe(false)
  })

  test('a stopped turn the agent answered, then an agent turn stopped: two markers', () => {
    // The first Stop reached the CLI (its result arrived): the agent's own
    // later turn is a different turn.
    let s = initialState({ agentStartedTurns: true })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'a', id: 'u1' } })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    s = reducer(s, { type: 'event', event: ev.turnResult() })
    s = reducer(s, {
      type: 'event',
      event: { kind: 'assistant-thinking', messageId: 'm2', text: '', hasSignature: true }
    })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    expect(interrupted(s)).toHaveLength(2)
  })

  test('each user turn keeps its own marker', () => {
    let s = initialState({ agentStartedTurns: true })
    s = reducer(s, { type: 'event', event: ev.turnInit() })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'a', id: 'u1' } })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    s = reducer(s, { type: 'event', event: { kind: 'user-message', text: 'b', id: 'u2' } })
    s = reducer(s, { type: 'event', event: { kind: 'interrupted' } })
    expect(interrupted(s)).toHaveLength(2)
  })
})

describe('local messages survive reconnect replay', () => {
  test('restores only missing failed messages, preserving files, timestamp and failure', () => {
    const attachment = {
      artifactId: 'file',
      name: 'notes.txt',
      kind: 'text' as const,
      mediaType: 'text/plain' as const,
      size: 5
    }
    let before = reducer(initialState(), {
      type: 'user-sent',
      id: 'local',
      text: 'unsent',
      content: [{ type: 'attachment', attachment }]
    })
    before = reducer(before, { type: 'user-send-failed', id: 'local', error: 'offline' })
    const messages = before.timeline.filter(
      (r): r is Extract<TimelineItem, { kind: 'user-text' }> => r?.kind === 'user-text'
    )
    const restored = reducer(initialState(), { type: 'restore-local-messages', messages })
    expect(restored.timeline[0]).toEqual(messages[0])
    expect(isTurnOpen(restored)).toBe(false)
    expect(restored.userIndex.get('local')).toEqual([0])
  })
  test('canonical replay wins over an older failed local copy', () => {
    let local = reducer(initialState(), { type: 'user-sent', id: 'same', text: 'message' })
    local = reducer(local, { type: 'user-send-failed', id: 'same', error: 'lost ack' })
    const messages = local.timeline.filter(
      (r): r is Extract<TimelineItem, { kind: 'user-text' }> => r?.kind === 'user-text'
    )
    const saved = reducer(initialState(), {
      type: 'event',
      event: { kind: 'user-message', id: 'same', text: 'message' }
    })
    const restored = reducer(saved, { type: 'restore-local-messages', messages })
    expect(restored).toBe(saved)
    expect(restored.timeline).toHaveLength(1)
    expect(restored.timeline[0]).not.toMatchObject({ optimistic: true })
  })
  test('restoring a failed bubble does not interrupt a canonical turn in progress', () => {
    const saved = reducer(initialState(), {
      type: 'event',
      event: { kind: 'user-message', id: 'remote', text: 'running' }
    })
    const restored = reducer(saved, {
      type: 'restore-local-messages',
      messages: [
        {
          kind: 'user-text',
          id: 'failed',
          text: 'offline',
          timestamp: 123,
          delivery: 'failed',
          deliveryError: 'offline',
          optimistic: false
        }
      ]
    })
    expect(restored.userMessagesSent).toBe(saved.userMessagesSent)
    expect(restored.resultCount).toBe(saved.resultCount)
    expect(isTurnOpen(restored)).toBe(true)
  })
})

describe('server turn status', () => {
  const status = (
    turnOpen: boolean,
    opts: { authoritative?: boolean; revision?: number; epoch?: string } = {}
  ): AgentEvent => ({
    kind: 'turn-status',
    authoritative: opts.authoritative ?? true,
    epoch: opts.epoch ?? 'e1',
    revision: opts.revision ?? 1,
    state: turnOpen ? 'running' : 'idle',
    reportedState: turnOpen ? 'running' : 'idle',
    turnOpen,
    mainTurnOpen: turnOpen,
    pendingRequestIds: [],
    outboxInFlight: 0
  })
  const sent = (): ChatTimelineState =>
    reducer(initialState(), { type: 'event', event: { kind: 'user-message', text: 'hi' } })

  test('an authoritative status decides whether the turn is open, not the transcript', () => {
    expect(isTurnOpen(sent())).toBe(true)
    expect(isTurnOpen(reducer(sent(), { type: 'event', event: status(false) }))).toBe(false)
    expect(isTurnOpen(reducer(initialState(), { type: 'event', event: status(true) }))).toBe(true)
  })

  test('a status that is not authoritative leaves the transcript in charge', () => {
    const base = sent()
    const s = reducer(base, { type: 'event', event: status(false, { authoritative: false }) })
    expect(isTurnOpen(s)).toBe(true)
    expect(s.timeline).toBe(base.timeline)
  })

  test('an older revision of the same epoch is ignored; a new epoch replaces it', () => {
    let s = reducer(initialState(), { type: 'event', event: status(true, { revision: 5 }) })
    s = reducer(s, { type: 'event', event: status(false, { revision: 4 }) })
    expect(isTurnOpen(s)).toBe(true)
    s = reducer(s, { type: 'event', event: status(false, { revision: 1, epoch: 'e2' }) })
    expect(isTurnOpen(s)).toBe(false)
  })

  test('an ended session never reads as working', () => {
    let s = reducer(initialState(), { type: 'event', event: status(true) })
    s = reducer(s, { type: 'event', event: { kind: 'process-exit', code: 1, signal: null } })
    expect(isTurnOpen(s)).toBe(false)
  })

  /** Saved events folded with and without the live statuses between them. */
  const foldBoth = (
    saved: AgentEvent[],
    liveAfter: Map<number, AgentEvent>
  ): [ChatTimelineState, ChatTimelineState] => {
    let replay = initialState({ agentStartedTurns: true })
    let live = initialState({ agentStartedTurns: true })
    saved.forEach((event, i) => {
      replay = reducer(replay, { type: 'event', event })
      live = reducer(live, { type: 'event', event })
      const after = liveAfter.get(i)
      if (after) live = reducer(live, { type: 'event', event: after })
    })
    return [replay, live]
  }
  const kinds = (s: ChatTimelineState) => rowsOf(s).map((i) => i.kind)

  test('the transcript folds the same with or without the live status (Stop: one marker)', () => {
    // A prompt's "No" (deny + interrupt): the persisted marker closes the turn, the
    // CLI's aborted result follows while the server still reports the turn open.
    const saved: AgentEvent[] = [
      userMsg('build it', 'u1'),
      { kind: 'interrupted' },
      abortedResult()
    ]
    const [replay, live] = foldBoth(
      saved,
      new Map([
        [0, status(true)],
        [1, status(true, { revision: 2 })]
      ])
    )
    expect(kinds(live)).toEqual(kinds(replay))
    expect(rowsOf(live).filter((i) => i.kind === 'interrupted')).toHaveLength(1)
  })

  test('a status still open does not keep a closed agent-started turn open in the transcript', () => {
    const saved: AgentEvent[] = [ev.text('m1', 'working on it'), { kind: 'interrupted' }]
    const [replay, live] = foldBoth(saved, new Map([[0, status(true)]]))
    expect(kinds(live)).toEqual(kinds(replay))
    expect(live.agentTurnOpen).toBe(false)
    expect(live.turnsClosed).toBe(replay.turnsClosed)
  })

  test('a status closing the turn before its saved end does not count a closed turn twice', () => {
    const saved: AgentEvent[] = [userMsg('hi', 'u1'), ev.text('m1', 'hello'), ev.turnResult()]
    const [replay, live] = foldBoth(
      saved,
      new Map([
        [0, status(true)],
        [1, status(false, { revision: 2 })]
      ])
    )
    expect(live.turnsClosed).toBe(replay.turnsClosed)
  })
})
