/**
 * The hub's Needs you edges (`needs-you-watch.ts`): a task entering Needs you — a
 * finished turn where the Needs you rules hold (default: a started column), or any
 * blocker (question, permission prompt, a subagent's prompt; agent state only, never a
 * report) — and leaving it (moved out of the rules, the main agent working again, the
 * blocker answered, snoozed, blocked, archived, deleted). Opening the task (unread
 * cleared) is no leave. Only news is told: the rules taking a task in as it stands (the
 * user moved it) joins quietly. Boot seeds what already stands there, telling no one.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/hub/src/needs-you-watch.test.ts
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { AgentWaitingOn, TerminalState } from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import { createNeedsYouWatch, type NeedsYouEntry, type NeedsYouSession } from './needs-you-watch'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')

/** A task In progress (the default rules hold for it). */
const task = (): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, 'Agent task', 'in_progress', 3, 0)
  return id
}
const set = (id: string, sql: string, ...args: unknown[]): void =>
  void h.db.prepare(`UPDATE tasks SET ${sql} WHERE id = ?`).run(...args, id)

let sessions: NeedsYouSession[] = []
let entered: NeedsYouEntry[] = []
let left: string[] = []
let seeded: string[] = []

const main = (id: string, state: TerminalState, extra: Partial<NeedsYouSession> = {}) => {
  sessions = sessions.filter((s) => s.sessionId !== `${id}:${id}`)
  sessions.push({ sessionId: `${id}:${id}`, state, ...extra })
}

/**
 * A watch with its boot seed in (what the test sets up next is news to it). A task made
 * before it is seeded: In progress with no agent known yet, it is held in Needs you.
 */
async function watch() {
  const w = createNeedsYouWatch({
    db: h.slayDb,
    sessions: async () => sessions,
    onEnter: (e) => void entered.push(e),
    onLeave: (id) => void left.push(id),
    onSeed: (ids) => void seeded.push(...ids)
  })
  await w.ready
  return w
}

beforeEach(() => {
  sessions = []
  entered = []
  left = []
  seeded = []
})

describe('entering Needs you', () => {
  it('a turn that ended enters once; staying there tells nothing more', async () => {
    const w = await watch()
    const t = task()
    main(t, 'running')
    await w.check([t])
    expect(entered).toEqual([])
    main(t, 'idle')
    await w.check([t])
    await w.check([t])
    await w.check(undefined)
    expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'ready' }])
    expect(w.isIn(t)).toBe(true)
  })

  it('an errored stop enters as an error', async () => {
    const w = await watch()
    const t = task()
    main(t, 'error')
    await w.check([t])
    expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'error' }])
  })

  it('a question, a permission prompt or an MCP elicitation of the main agent: asks', async () => {
    const blockers: Array<Partial<NeedsYouSession>> = [
      { awaitingUser: true },
      { waitingOn: { permission: { toolName: 'Bash', since: 1 } } as AgentWaitingOn },
      { waitingOn: { elicitation: { since: 1 } } as AgentWaitingOn }
    ]
    for (const blocker of blockers) {
      entered = []
      const w = await watch()
      const t = task()
      main(t, 'running', blocker)
      await w.check([t])
      expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'asks' }])
    }
  })

  it("a subagent's prompt in another tab: asks, told to that tab", async () => {
    const w = await watch()
    const t = task()
    main(t, 'running')
    sessions.push({
      sessionId: `${t}:tab-2`,
      state: 'background',
      waitingOn: { subagents: ['Explore'] } as AgentWaitingOn
    })
    await w.check([t])
    expect(entered).toEqual([{ taskId: t, tabId: 'tab-2', kind: 'asks' }])
  })

  it('a stored ask (from before asks were removed) never puts a task in Needs you', async () => {
    const w = await watch()
    const t = task()
    main(t, 'running')
    void h.db
      .prepare(
        `INSERT INTO task_reports (id, task_id, type, text, author_type) VALUES (?, ?, 'ask', ?, 'agent')`
      )
      .run(crypto.randomUUID(), t, 'Which DB?')
    await w.check([t])
    await w.check(undefined)
    expect(entered).toEqual([])
  })

  it('an unnamed change finds a blocked task it never saw', async () => {
    const w = await watch()
    const t = task()
    main(t, 'running', { awaitingUser: true })
    await w.check(undefined)
    expect(entered.map((e) => e.taskId)).toEqual([t])
  })
})

describe('leaving Needs you', () => {
  async function inNeedsYou() {
    const w = await watch()
    const t = task()
    set(t, 'needs_attention = 1')
    main(t, 'running')
    await w.check([t])
    main(t, 'idle')
    await w.check([t])
    expect(entered).toHaveLength(1)
    return { t, w }
  }

  it('moved out of the rules (to Todo): leaves', async () => {
    const { t, w } = await inNeedsYou()
    left = []
    set(t, "status = 'todo'")
    await w.check([t])
    expect(left).toEqual([t])
    expect(w.isIn(t)).toBe(false)
  })

  it('moved into the rules by the user: joins quietly; its next stop is news', async () => {
    const t = task()
    set(t, "status = 'todo'")
    const w = await watch()
    main(t, 'idle')
    await w.check([t])
    expect(w.isIn(t)).toBe(false)
    set(t, "status = 'in_progress'")
    await w.check([t])
    expect(w.isIn(t)).toBe(true)
    expect(entered).toEqual([])
    main(t, 'running')
    await w.check([t])
    main(t, 'idle')
    await w.check([t])
    expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'ready' }])
  })

  it('blocked (by hand or a link): leaves; unblocked: enters again, as news', async () => {
    const { t, w } = await inNeedsYou()
    left = []
    set(t, 'is_blocked = 1')
    await w.check([t])
    expect(left).toEqual([t])
    set(t, 'is_blocked = 0')
    await w.check([t])
    expect(entered).toHaveLength(2)
    const blocker = task()
    left = []
    void h.db
      .prepare('INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES (?, ?)')
      .run(blocker, t)
    await w.check([t])
    expect(left).toEqual([t])
  })

  it('a snooze running out wakes it into Needs you, as news', async () => {
    const t = task()
    set(t, 'snoozed_until = ?', '2099-01-01T00:00:00.000Z')
    const w = await watch()
    main(t, 'idle')
    await w.check([t])
    expect(w.isIn(t)).toBe(false)
    set(t, 'snoozed_until = NULL')
    await w.check([t])
    expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'ready' }])
  })

  it("the rules are the owner's setting: here Todo, not In progress", async () => {
    const rules = { op: 'and', items: [{ field: 'column', op: 'is', values: ['unstarted'] }] }
    h.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('needs_you_rules', JSON.stringify(rules))
    try {
      const todo = task()
      const prog = task()
      set(todo, "status = 'todo'")
      const w = await watch()
      main(todo, 'running')
      main(prog, 'running')
      await w.check([todo, prog])
      main(todo, 'idle')
      main(prog, 'idle')
      await w.check([todo, prog])
      expect(entered.map((e) => e.taskId)).toEqual([todo])
    } finally {
      h.db.prepare('DELETE FROM settings WHERE key = ?').run('needs_you_rules')
    }
  })

  it('the main agent working again: leaves; its next stop enters again', async () => {
    const { t, w } = await inNeedsYou()
    main(t, 'running')
    await w.check([t])
    expect(left).toEqual([t])
    main(t, 'idle')
    await w.check([t])
    expect(entered).toHaveLength(2)
  })

  it('the blocker answered (the agent works on): leaves', async () => {
    const w = await watch()
    const t = task()
    main(t, 'idle', { awaitingUser: true })
    await w.check([t])
    main(t, 'running')
    await w.check([t])
    expect(left).toEqual([t])
  })

  it('opening the task (unread cleared) is no leave', async () => {
    const { t, w } = await inNeedsYou()
    set(t, 'needs_attention = 0')
    await w.check([t])
    expect(left).toEqual([])
  })

  it('snoozed, archived or deleted: leaves', async () => {
    for (const change of [
      (t: string) => set(t, 'snoozed_until = ?', '2099-01-01T00:00:00.000Z'),
      (t: string) => set(t, 'archived_at = ?', '2026-01-01T00:00:00.000Z'),
      (t: string) => void h.db.prepare('DELETE FROM tasks WHERE id = ?').run(t)
    ]) {
      left = []
      entered = []
      const { t, w } = await inNeedsYou()
      change(t)
      await w.check([t])
      expect(left).toEqual([t])
    }
  })

  it('a snoozed task blocked by a question never enters', async () => {
    const w = await watch()
    const t = task()
    set(t, 'snoozed_until = ?', '2099-01-01T00:00:00.000Z')
    main(t, 'idle', { awaitingUser: true })
    await w.check([t])
    expect(entered).toEqual([])
  })

  it('its agent settling at its prompt (no real turn, `quiet`): joins quietly; its next real stop is news', async () => {
    const w = await watch()
    const t = task()
    main(t, 'running')
    await w.check([t])
    main(t, 'idle')
    await w.check([t], { quiet: true })
    expect(entered).toEqual([])
    expect(w.isIn(t)).toBe(true)
    main(t, 'running')
    await w.check([t])
    main(t, 'idle')
    await w.check([t])
    expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'ready' }])
  })

  it('a quiet check still tells an agent asking', async () => {
    const w = await watch()
    const t = task()
    main(t, 'running')
    await w.check([t])
    main(t, 'idle', { awaitingUser: true })
    await w.check([t], { quiet: true })
    expect(entered).toEqual([{ taskId: t, tabId: t, kind: 'asks' }])
  })

  it('its agent resuming (gone, starting, back at its prompt) neither leaves nor enters', async () => {
    const { t, w } = await inNeedsYou()
    sessions = []
    await w.check([t])
    main(t, 'starting')
    await w.check([t])
    main(t, 'idle')
    await w.check([t])
    expect(left).toEqual([])
    expect(entered).toHaveLength(1)
  })
})

describe('a hub restart', () => {
  it('seeds what stands in Needs you, telling no one; its agents coming back re-tell nothing', async () => {
    const stopped = task()
    const blocked = task()
    const acked = task()
    set(acked, "status = 'todo'")
    main(blocked, 'running', { awaitingUser: true })
    const w = await watch()
    expect(seeded).toEqual(expect.arrayContaining([stopped, blocked]))
    expect(seeded).not.toContain(acked)
    expect(entered).toEqual([])

    main(stopped, 'starting')
    main(blocked, 'idle', { awaitingUser: true })
    main(acked, 'idle')
    await w.check(undefined)
    expect(entered).toEqual([])
    expect(left).toEqual([])

    // Leaving after the restart still withdraws.
    set(stopped, "status = 'todo'")
    await w.check([stopped])
    expect(left).toEqual([stopped])
  })
})
