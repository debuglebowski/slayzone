import { describe, expect, it } from 'vitest'
import type { TimelineItem } from './chat-timeline'
import {
  type ActivityItem,
  activityTurnDisplay,
  activityView,
  chatHistoryDisplayFor,
  DEFAULT_CHAT_ACTIVITY_SETTINGS
} from './chat-activity'

const reply = {
  kind: 'text',
  role: 'assistant',
  messageId: 'reply',
  text: 'Done',
  timestamp: 0
} as TimelineItem
const result = { kind: 'result', isError: false, timestamp: 1 } as TimelineItem
const diagnostic = {
  kind: 'stderr',
  text: 'failed to refresh available models: request timed out',
  timestamp: 2
} as TimelineItem

describe('activity view late diagnostics', () => {
  const importedUser = {
    kind: 'user-text',
    id: 'imported',
    text: 'Earlier question',
    delivery: 'answered',
    timestamp: 0
  } as TimelineItem

  it('keeps imported answers visible without a live result event', () => {
    const view = activityView([importedUser, reply], false)
    expect(view.rows).toEqual([importedUser, reply])
    expect(view.turns.get(reply)?.final).toBe(reply)
  })

  it.each(['history-gap', 'interrupted'] as const)(
    'does not promote imported progress across %s',
    (kind) => {
      const boundary = { kind, timestamp: 1 } as TimelineItem
      const view = activityView([importedUser, reply, boundary], false)
      expect([...view.turns.values()].every((turn) => turn.final === null)).toBe(true)
    }
  )

  it('keeps diagnostics after completion under the answer without another avatar', () => {
    const view = activityView([reply, result, diagnostic], false)
    expect(view.rows).toEqual([reply])
    expect(view.turns.size).toBe(1)
    expect(view.turns.get(reply)).toMatchObject({
      final: reply,
      items: [diagnostic],
      active: false
    })
    expect(view.hosts.get(diagnostic)).toBe(reply)
  })

  it('keeps completed turns inactive while another turn starts', () => {
    const next = {
      kind: 'text',
      role: 'assistant',
      messageId: 'next',
      text: 'Working',
      timestamp: 3
    } as TimelineItem
    const view = activityView([reply, result, diagnostic, next], true)
    expect(view.turns.size).toBe(2)
    expect(view.turns.get(reply)).toMatchObject({
      items: [diagnostic],
      active: false
    })
    expect(view.turns.get(next)).toMatchObject({ items: [next], active: true })
    expect(activityView([reply, result, diagnostic], true).turns.get(reply)?.active).toBe(false)
  })

  it.each(['user-text', 'history-gap', 'conversation-branch'] as const)(
    'does not attach diagnostics across %s boundaries',
    (kind) => {
      const boundary = {
        kind,
        id: 'boundary',
        text: 'Next',
        timestamp: 2
      } as TimelineItem
      const view = activityView([reply, result, boundary, diagnostic], false)
      expect(view.turns.get(reply)?.items).toEqual([])
      expect(view.hosts.get(diagnostic)).not.toBe(reply)
    }
  )

  it('keeps interruption diagnostics in the interrupted turn', () => {
    const interrupted = { kind: 'interrupted', timestamp: 1 } as TimelineItem
    const view = activityView([reply, interrupted, diagnostic], false)
    expect(view.turns.size).toBe(1)
    expect(view.turns.get(interrupted)).toMatchObject({
      final: null,
      items: [reply, diagnostic],
      active: false
    })
  })

  it('keeps the source message on interruptions with no assistant output', () => {
    const user = { kind: 'user-text', id: 'question', text: 'Go', timestamp: 0 } as TimelineItem
    const interrupted = { kind: 'interrupted', timestamp: 1 } as TimelineItem
    const view = activityView([user, interrupted], false)
    expect(view.turns.get(interrupted)).toMatchObject({
      userMessageId: 'question',
      final: null,
      active: false
    })
  })
})

describe('activity view: sub-agents', () => {
  const user = { kind: 'user-text', id: 'u1', text: 'Spawn two', timestamp: 0 } as TimelineItem
  const agent = (toolUseId: string, phase: 'in-flight' | 'completed' | 'failed') =>
    ({ kind: 'sub-agent', toolUseId, phase, backgrounded: true, timestamp: 0 }) as TimelineItem

  it("the turn's sub-agents, running or ended, are their own list — never Activities", () => {
    const running = agent('a1', 'in-flight')
    const done = agent('a2', 'completed')
    const view = activityView([user, running, done, reply, result], false)
    expect(view.rows).toEqual([user, reply])
    expect(view.turns.get(reply)).toMatchObject({
      final: reply,
      items: [],
      subAgents: [running, done]
    })
    expect(view.hosts.get(done)).toBe(reply)
  })

  it('a sub-agent is never the reply', () => {
    const done = agent('a1', 'failed')
    const view = activityView([user, reply, done, result], false)
    expect(view.turns.get(reply)).toMatchObject({ final: reply, items: [], subAgents: [done] })
  })

  it('a turn with only sub-agents still has a turn for them', () => {
    const running = agent('a1', 'in-flight')
    const view = activityView([user, running], true)
    expect([...view.turns.values()][0]).toMatchObject({ subAgents: [running], active: true })
  })
})

describe('activity view: empty blocks', () => {
  const user = { kind: 'user-text', id: 'u1', text: 'Go', timestamp: 0 } as TimelineItem
  // Claude's hidden (redacted / signature-only) thinking: a block with no text.
  const emptyThinking = {
    kind: 'thinking',
    messageId: 'm0',
    text: '',
    timestamp: 0
  } as TimelineItem

  it('a block with no text is no activity (nothing to show) and no row', () => {
    const view = activityView([user, emptyThinking, reply, result], false)
    expect(view.rows).toEqual([user, reply])
    expect(view.turns.get(reply)?.items).toEqual([])
  })

  it('one still streaming counts (its text is on its way)', () => {
    const streaming = { ...emptyThinking, stream: 'open' } as TimelineItem
    const view = activityView([user, streaming], true)
    expect([...view.turns.values()][0]?.items).toEqual([streaming])
  })
})

describe('activity view: turn trigger', () => {
  const trigger = {
    kind: 'turn-trigger',
    subAgents: [],
    notifications: [{ uuid: 'n1', taskId: 't1', summary: 'Monitor event: "x"' }],
    timestamp: 0
  } as TimelineItem

  it('belongs to the turn it opened: no row of its own, carried as the turn header', () => {
    const view = activityView([trigger, reply, result], false)
    expect(view.rows).toEqual([reply])
    expect(view.turns.get(reply)?.trigger).toBe(trigger)
    expect(view.hosts.get(trigger)).toBe(reply)
  })

  it('heads a still-running turn too', () => {
    const tool = {
      kind: 'tool',
      invocation: { id: 'tu1', name: 'Bash', status: 'pending' },
      timestamp: 1
    } as TimelineItem
    const view = activityView([trigger, tool], true)
    const [turn] = [...view.turns.values()]
    expect(turn.trigger).toBe(trigger)
    expect(view.rows).not.toContain(trigger)
  })
})

describe('activity view: a message sent into the running turn', () => {
  const user = { kind: 'user-text', id: 'u1', text: 'run the build', timestamp: 0 } as TimelineItem
  const tool = {
    kind: 'tool',
    invocation: { id: 't1', name: 'Bash', status: 'done', input: {} },
    timestamp: 1
  } as TimelineItem
  const joined = {
    kind: 'user-text',
    id: 's1',
    text: 'also run lint',
    joinsTurn: true,
    timestamp: 2
  } as TimelineItem
  const after = {
    kind: 'tool',
    invocation: { id: 't2', name: 'Bash', status: 'pending', input: {} },
    timestamp: 3
  } as TimelineItem

  it('marks the part before it as continued after that message', () => {
    const view = activityView([user, tool, joined, after], true)
    expect(view.turns.get(user)).toMatchObject({ continuedBy: joined, active: false })
    expect(view.turns.get(joined)).toMatchObject({ active: true })
    expect(view.turns.get(joined)?.continuedBy).toBeUndefined()
  })

  it('an ordinary next message ends the turn without the mark', () => {
    const next = { ...joined, joinsTurn: undefined } as TimelineItem
    const view = activityView([user, tool, next, after], true)
    expect(view.turns.get(user)?.continuedBy).toBeUndefined()
  })
})

describe('activity view: late workspace capture of an agent-started turn', () => {
  const trigger = {
    kind: 'turn-trigger',
    subAgents: [],
    notifications: [{ uuid: 'n1', taskId: 't1', summary: 'Monitor event: "x"' }],
    timestamp: 0
  } as TimelineItem
  // Agent-started turns have no user message to attach the capture to; it lands after the result.
  const capture = {
    kind: 'workspace-changes',
    id: 'workspace:c1',
    tabId: 'tab',
    captureId: 'c1',
    messageId: 'agent-turn:a1',
    status: 'unavailable',
    fileCount: 0,
    reason: 'Agent started this turn without a workspace baseline.',
    timestamp: 2
  } as TimelineItem
  const nextReply = { ...reply, messageId: 'next', text: 'Next' } as TimelineItem

  it('stays with the turn that just ended: no empty turn block of its own', () => {
    const view = activityView([trigger, reply, result, capture], false)
    expect(view.rows).toEqual([reply])
    expect(view.turns.size).toBe(1)
    // It shows no card (no baseline): the turn keeps it, but lists no files.
    expect(view.turns.get(reply)?.files).toEqual([])
    expect(view.hosts.get(capture)).toBe(reply)
  })

  it('is never handed to the next agent-started turn', () => {
    const view = activityView([trigger, reply, result, capture, trigger, nextReply, result], false)
    expect(view.rows).toEqual([reply, nextReply])
    expect(view.hosts.get(capture)).toBe(reply)
    expect(view.turns.get(nextReply)?.files).toEqual([])
  })
})

// A capture that shows no card (nothing changed, or a failed capture with no
// recorded edits) is no turn content: alone it would be an empty turn block,
// and beside an answer it would hold its footer open with nothing in it.
describe('activity view: a capture that shows no card', () => {
  const user = { kind: 'user-text', id: 'u1', text: 'Resume', timestamp: 0 } as TimelineItem
  const capture = (over: Record<string, unknown>) =>
    ({
      kind: 'workspace-changes',
      id: 'workspace:c1',
      tabId: 'tab',
      captureId: 'c1',
      messageId: 'u1',
      status: 'complete',
      fileCount: 0,
      timestamp: 2,
      ...over
    }) as TimelineItem

  it('nothing changed: no turn block for an empty turn', () => {
    const view = activityView([user, result, capture({})], false)
    expect(view.rows).toEqual([user, result])
    expect(view.turns.size).toBe(0)
  })

  it('nothing changed: an answer’s turn lists no files', () => {
    const silent = capture({})
    const view = activityView([user, reply, result, silent], false)
    expect(view.turns.get(reply)?.files).toEqual([])
    expect(view.hosts.get(silent)).toBe(reply)
  })

  it('a failed capture with no recorded edits: no files', () => {
    const view = activityView(
      [user, reply, result, capture({ status: 'unavailable', reason: 'x' })],
      false
    )
    expect(view.turns.get(reply)?.files).toEqual([])
  })

  it('cards that show stay: files changed, checking, an interrupted turn', () => {
    for (const over of [
      { fileCount: 2 },
      { status: 'pending' },
      { status: 'unavailable', interrupted: true }
    ]) {
      const shown = capture(over)
      const view = activityView([user, reply, result, shown], false)
      expect(view.turns.get(reply)?.files).toEqual([shown])
    }
  })
})

describe('activity turn display', () => {
  const tool = {
    kind: 'tool',
    invocation: { id: 't1', name: 'Bash', input: {}, status: 'done' },
    timestamp: 1
  } as TimelineItem
  const thinking = { kind: 'thinking', messageId: 'a', text: 'Hmm', timestamp: 0 } as TimelineItem
  const progress = {
    kind: 'text',
    role: 'assistant',
    messageId: 'p',
    text: 'Looking',
    timestamp: 1
  } as TimelineItem
  const stderr = { kind: 'stderr', text: 'warn', timestamp: 2 } as TimelineItem
  const turnOf = (active: boolean) => ({
    items: [thinking, progress, tool, stderr] as ActivityItem[],
    files: [],
    subAgents: [],
    active
  })
  const all = DEFAULT_CHAT_ACTIVITY_SETTINGS

  it('lists what the settings show; diagnostics always', () => {
    const d = activityTurnDisplay(turnOf(false), {
      ...all,
      showThinking: false,
      showActivityMessages: false
    })
    expect(d.items).toEqual([tool, stderr])
    expect(d.showSummary).toBe(true)
    expect(d.empty).toBe(false)
  })

  it('no summary when the settings hide every activity the turn has', () => {
    const quiet = {
      items: [thinking, progress, tool] as ActivityItem[],
      files: [],
      subAgents: [],
      active: false
    }
    const d = activityTurnDisplay(quiet, {
      ...all,
      showThinking: false,
      showActivityMessages: false,
      showActivityTools: false
    })
    expect(d.items).toEqual([])
    expect(d.showSummary).toBe(false)
    expect(d.empty).toBe(true)
  })

  it('hidden activities leave no block; a running turn still previews its latest', () => {
    const hidden = { ...all, showActivities: false }
    expect(activityTurnDisplay(turnOf(false), hidden).empty).toBe(true)
    const running = activityTurnDisplay(turnOf(true), { ...hidden, showActivityTools: false })
    expect(running.latest).toBe(stderr)
    expect(running.empty).toBe(false)
    expect(
      activityTurnDisplay(turnOf(true), { ...hidden, previewLatestActivity: false }).empty
    ).toBe(true)
  })

  it('an open summary is the preview; asked-for items show whatever the settings', () => {
    expect(activityTurnDisplay(turnOf(true), all, { expanded: true }).latest).toBeUndefined()
    const forced = activityTurnDisplay(
      turnOf(false),
      { ...all, showActivities: false, showActivityTools: false },
      { forced: true }
    )
    expect(forced.showSummary).toBe(true)
    expect(forced.items).toHaveLength(4)
  })

  it('asks the computer to leave out only what the settings hide', () => {
    expect(chatHistoryDisplayFor(all)).toEqual({})
    expect(
      chatHistoryDisplayFor({ ...all, showThinking: false, showActivityTools: false })
    ).toEqual({
      hideThinking: true,
      hideActivityTools: true
    })
  })
})

describe('activity view artifacts', () => {
  const user = { kind: 'user-text', id: 'u1', text: 'Make a report', timestamp: 0 } as TimelineItem
  const create = (id: string, output: string) =>
    ({
      kind: 'tool',
      timestamp: 1,
      invocation: {
        id,
        name: 'Bash',
        input: { command: 'slay tasks artifacts create r.md < r.md' },
        status: 'done',
        result: { rawContent: output, structured: null, isError: false }
      }
    }) as TimelineItem

  it('lists the artifacts a turn created, in order, once each, with the call that made them', () => {
    const a = create('t1', 'Created: aaaaaaaa  one.md')
    const b = create('t2', 'Created: bbbbbbbb  two.md\nCreated: aaaaaaaa  one.md')
    const view = activityView([user, a, b, reply, result], false)
    expect(view.turns.get(reply)?.artifacts).toEqual([
      { ref: 'aaaaaaaa', title: 'one.md', toolUseId: 't1' },
      { ref: 'bbbbbbbb', title: 'two.md', toolUseId: 't2' }
    ])
  })

  it('shows them while the turn still runs', () => {
    const a = create('t1', 'Created: aaaaaaaa  one.md')
    const view = activityView([user, a], true)
    const turn = [...view.turns.values()][0]
    expect(turn?.active).toBe(true)
    expect(turn?.artifacts).toEqual([{ ref: 'aaaaaaaa', title: 'one.md', toolUseId: 't1' }])
  })

  it('is empty for a turn that created none', () => {
    const view = activityView([user, reply, result], false)
    expect(view.turns.get(reply)?.artifacts).toEqual([])
  })
})

describe('activity view: messages outside Activities', () => {
  const outside = { messagesOutsideActivities: true }
  const user = { kind: 'user-text', id: 'u1', text: 'Fix it', timestamp: 0 } as TimelineItem
  const text = (id: string, extra: object = {}) =>
    ({
      kind: 'text',
      role: 'assistant',
      messageId: id,
      text: id,
      timestamp: 1,
      ...extra
    }) as TimelineItem
  const tool = (id: string) =>
    ({
      kind: 'tool',
      invocation: { id, name: 'Bash', input: {}, status: 'done' },
      timestamp: 1
    }) as TimelineItem
  const thinking = { kind: 'thinking', messageId: 'th', text: 'Hmm', timestamp: 1 } as TimelineItem
  const answer = text('answer')
  const later = text('later')
  const final = text('final')
  const [t1, t2, t3] = [tool('t1'), tool('t2'), tool('t3')]

  it('off (default): every message but the last folds into the Activities', () => {
    const view = activityView([user, answer, t1, final, result], false)
    expect(view.rows).toEqual([user, final])
    expect(view.turns.get(final)?.items).toEqual([answer, t1])
  })

  it('messages are rows in order; the work between them folds into its own Activities', () => {
    const rows = [user, answer, t1, t2, later, thinking, t3, final, result]
    const view = activityView(rows, false, undefined, outside)
    expect(view.rows).toEqual([user, answer, later, final])
    expect(view.turns.get(answer)).toMatchObject({ items: [t1, t2], final: null, active: false })
    expect(view.turns.get(later)).toMatchObject({ items: [thinking, t3], final: null })
    expect(view.turns.get(final)).toMatchObject({ items: [], final, result, active: false })
    expect(view.turns.has(user)).toBe(false)
    expect(view.hosts.get(t1)).toBe(answer)
    expect(view.hosts.get(t3)).toBe(later)
    expect(view.hosts.get(result)).toBe(final)
  })

  it('work before the first message folds under the row before it', () => {
    const view = activityView([user, thinking, t1, final, result], false, undefined, outside)
    expect(view.rows).toEqual([user, final])
    expect(view.turns.get(user)).toMatchObject({ items: [thinking, t1], hostIsActivity: false })
    expect(view.turns.get(final)).toMatchObject({ items: [], final })
  })

  it('a running turn: the work after the latest message is the live part', () => {
    const streaming = text('streaming', { stream: 'open' })
    const view = activityView([user, answer, t1, streaming], true, undefined, outside)
    expect(view.rows).toEqual([user, answer, streaming])
    expect(view.turns.get(answer)).toMatchObject({ items: [t1], active: false })
    expect(view.turns.get(streaming)).toMatchObject({ items: [], active: true, final: null })
    const tools = activityView([user, answer, t1], true, undefined, outside)
    expect(tools.turns.get(answer)).toMatchObject({ items: [t1], active: true })
  })

  it('an agent-started turn with work first: the first activity hosts it', () => {
    const view = activityView([t1, answer, t2], true, undefined, outside)
    expect(view.rows).toEqual([t1, answer])
    expect(view.turns.get(t1)).toMatchObject({ items: [t1], hostIsActivity: true })
    expect(view.turns.get(answer)).toMatchObject({ items: [t2], active: true })
  })

  it('sub-agents, files, artifacts and the result stay with the turn’s last part', () => {
    const sub = { kind: 'sub-agent', toolUseId: 's1', timestamp: 1 } as TimelineItem
    const files = { kind: 'files-changed', id: 'f1', timestamp: 2 } as TimelineItem
    const view = activityView([user, answer, t1, sub, files, final, result], false, undefined, {
      messagesOutsideActivities: true
    })
    expect(view.rows).toEqual([user, answer, final])
    expect(view.turns.get(answer)).toMatchObject({ items: [t1], subAgents: [], files: [] })
    expect(view.turns.get(final)).toMatchObject({ subAgents: [sub], files: [files], result })
  })

  it('an interrupted turn: the interruption is the turn’s answer row', () => {
    const stop = { kind: 'interrupted', timestamp: 2 } as TimelineItem
    const view = activityView([user, answer, t1, stop], false, undefined, outside)
    expect(view.rows).toEqual([user, answer, stop])
    expect(view.turns.get(answer)?.items).toEqual([t1])
    expect(view.turns.get(stop)).toMatchObject({ items: [], final: null })
  })

  it('a trigger heads the turn when its first block comes first, else is its own row', () => {
    const trigger = {
      kind: 'turn-trigger',
      subAgents: [],
      notifications: [],
      timestamp: 0
    } as TimelineItem
    const workFirst = activityView([trigger, t1, final, result], false, undefined, outside)
    expect(workFirst.rows).toEqual([t1, final])
    expect(workFirst.turns.get(t1)?.trigger).toBe(trigger)
    const answerOnly = activityView([trigger, final, result], false, undefined, outside)
    expect(answerOnly.rows).toEqual([final])
    expect(answerOnly.turns.get(final)?.trigger).toBe(trigger)
    const messageFirst = activityView([trigger, answer, t1, final, result], false, undefined, {
      messagesOutsideActivities: true
    })
    expect(messageFirst.rows).toEqual([trigger, answer, final])
    expect([...messageFirst.turns.values()].some((turn) => turn.trigger)).toBe(false)
  })

  it('marks the turn’s last part as continued by a message sent into it', () => {
    const joined = { ...user, id: 'u2', joinsTurn: true } as TimelineItem
    const view = activityView([user, t1, answer, joined], true, undefined, outside)
    expect(view.turns.get(user)?.items).toEqual([t1])
    expect(view.turns.get(answer)).toMatchObject({ items: [], continuedBy: joined })
  })

  it('asks the computer for every message (none of them is an activity)', () => {
    const all = { ...DEFAULT_CHAT_ACTIVITY_SETTINGS, messagesOutsideActivities: true }
    expect(chatHistoryDisplayFor({ ...all, showActivityMessages: false })).toEqual({})
    expect(chatHistoryDisplayFor({ ...all, showActivities: false })).toEqual({})
    expect(
      chatHistoryDisplayFor({ ...all, showActivities: false, showActivityTools: false })
    ).toEqual({ hideActivityTools: true })
    expect(DEFAULT_CHAT_ACTIVITY_SETTINGS.messagesOutsideActivities).toBe(false)
  })
})

describe("a turn's key", () => {
  const user = { kind: 'user-text', id: 'u1', text: 'Go', timestamp: 0 } as TimelineItem
  const thinking = (text: string, stream?: 'open') =>
    ({
      kind: 'thinking',
      messageId: 'm',
      blockOrdinal: 0,
      text,
      stream,
      timestamp: 0
    }) as TimelineItem
  const tool = {
    kind: 'tool',
    timestamp: 0,
    invocation: { id: 't1', name: 'Bash', input: {}, status: 'done' }
  } as unknown as TimelineItem
  const only = (view: ReturnType<typeof activityView>) => [...view.turns.entries()][0]

  it('is the same while it runs under the message and once its answer hosts it', () => {
    const [liveHost, live] = only(activityView([user, tool], true))
    const [endHost, end] = only(activityView([user, tool, reply, result], false))
    expect(liveHost).toBe(user)
    expect(endHost).toBe(reply)
    expect(live.key).toBeTruthy()
    expect(end.key).toBe(live.key)
    expect(end.itemsKey).toBe(live.itemsKey)
  })

  it('is the same without a message, also when its first thinking turns out hidden', () => {
    const live = only(activityView([thinking('', 'open'), tool], true))[1]
    const end = only(activityView([thinking(''), tool, reply, result], false))[1]
    expect(live.key).toBeTruthy()
    expect(end.key).toBe(live.key)
  })

  it('differs between turns', () => {
    const next = { ...user, id: 'u2' } as TimelineItem
    const view = activityView([user, tool, reply, result, next], true)
    const keys = [...view.turns.values()].map((turn) => turn.key)
    expect(new Set(keys).size).toBe(2)
  })

  it('with messages outside the Activities, each stretch belongs to its row', () => {
    const view = activityView([user, tool, reply], true, undefined, {
      messagesOutsideActivities: true
    })
    expect([...view.turns.values()].map((turn) => turn.itemsKey)).toEqual([undefined, undefined])
    expect(view.turns.get(reply)?.key).toBeTruthy()
  })
})
