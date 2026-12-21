import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toast = vi.fn()
vi.mock('@slayzone/ui', () => ({ toast }))

const {
  SLAY_MODE_TOAST_ID,
  showSlayModeToast,
  slayModeActionText,
  slayModeChangeText,
  slayModeToastTitle
} = await import('./slayModeToast')

const NOW = new Date(2026, 11, 11, 10, 0)
/** As the app shows a time (the locale's clock). */
const fmt = (iso: string): string => formatSnoozeAt(new Date(iso), NOW)
const at = (h: number, m = 0, day = 11): string => new Date(2026, 11, day, h, m).toISOString()

describe('Slay Mode action toasts: the text', () => {
  it('names the task in quotes, a long title cut short', () => {
    expect(slayModeToastTitle('Fix login')).toBe('"Fix login"')
    expect(slayModeToastTitle('')).toBe('"Untitled"')
    const long = 'x'.repeat(80)
    expect(slayModeToastTitle(long)).toBe(`"${'x'.repeat(47)}…"`)
  })

  it('says what each action did', () => {
    const text = (kind: Parameters<typeof slayModeActionText>[0]['kind'], extra = {}) =>
      slayModeActionText({ kind, title: 'Fix login', now: NOW, ...extra })
    expect(text('back-to-todo')).toBe('Moved "Fix login" back to Todo')
    expect(text('back-to-todo', { target: 'Queued' })).toBe('Moved "Fix login" back to Queued')
    expect(text('unsnooze')).toBe('Unsnoozed "Fix login"')
    expect(text('unblock')).toBe('Unblocked "Fix login"')
    expect(text('done')).toBe('Marked "Fix login" done')
    expect(text('done', { completed: 2 })).toBe('Marked "Fix login" done, and 2 subtasks')
    expect(text('done', { completed: 1 })).toBe('Marked "Fix login" done, and 1 subtask')
    expect(text('skip')).toBe('Skipped "Fix login"')
    expect(text('back')).toBe('Back to "Fix login"')
    expect(text('hide')).toBe('Hid "Fix login" from Slay Mode')
    expect(text('unhide')).toBe('"Fix login" is back in Slay Mode')
  })

  it('a snooze says until when', () => {
    const snooze = (until: string | null) =>
      slayModeActionText({ kind: 'snooze', title: 'Fix login', now: NOW, until })
    expect(snooze(at(14))).toBe(`Snoozed "Fix login" until ${fmt(at(14))}`)
    expect(fmt(at(14))).not.toContain(',')
    expect(fmt(at(8, 0, 14))).toMatch(/^Mon, /)
    expect(snooze(at(8, 0, 14))).toBe(`Snoozed "Fix login" until ${fmt(at(8, 0, 14))}`)
    expect(snooze(null)).toBe('Snoozed "Fix login"')
  })

  it('a block says what it waits on', () => {
    const block = (extra: { blockers?: number; until?: string | null }) =>
      slayModeActionText({ kind: 'block', title: 'Fix login', now: NOW, ...extra })
    expect(block({})).toBe('Blocked "Fix login"')
    expect(block({ blockers: 1 })).toBe('Blocked "Fix login" on 1 task')
    expect(block({ blockers: 3 })).toBe('Blocked "Fix login" on 3 tasks')
    expect(block({ until: at(16, 30) })).toBe(`Blocked "Fix login" until ${fmt(at(16, 30))}`)
  })
})

describe('Slay Mode action toasts: from what an action changed', () => {
  const base = { taskId: 't1', before: {}, after: {} }
  it('a snooze: its time, as written', () => {
    const change = { ...base, kind: 'snooze' as const, after: { snoozedUntil: at(14) } }
    expect(slayModeChangeText(change, 'Fix login', NOW)).toBe(
      `Snoozed "Fix login" until ${fmt(at(14))}`
    )
  })

  it('a block: how many tasks, or until when (its payload)', () => {
    const change = { ...base, kind: 'block' as const, payload: { blockers: 2, until: null } }
    expect(slayModeChangeText(change, 'Fix login', NOW)).toBe('Blocked "Fix login" on 2 tasks')
  })

  it('done: the subtasks it completed too', () => {
    const extra = { undo: async () => {}, redo: async () => {}, completedIds: ['x', 'y'] }
    const change = { ...base, kind: 'done' as const, extra }
    expect(slayModeChangeText(change, 'Fix login', NOW)).toBe(
      'Marked "Fix login" done, and 2 subtasks'
    )
  })
})

describe('Slay Mode action toasts: field edits and not now', () => {
  const base = { taskId: 't1', before: {}, after: {}, kind: 'edit' as const }
  it('a field set: its name and the value shown', () => {
    const change = { ...base, payload: { field: 'priority', to: 'High' } }
    expect(slayModeChangeText(change, 'Fix login', NOW)).toBe('Set priority of "Fix login" to High')
  })

  it('a field cleared', () => {
    const change = { ...base, payload: { field: 'due', to: null } }
    expect(slayModeChangeText(change, 'Fix login', NOW)).toBe('Cleared due date of "Fix login"')
  })

  it('tags: what was added and removed', () => {
    const change = { ...base, payload: { field: 'tags', added: 2, removed: 1 } }
    expect(slayModeChangeText(change, 'Fix login', NOW)).toBe(
      'Tags of "Fix login": 2 added, 1 removed'
    )
  })

  it('not now, and clearing it', () => {
    expect(slayModeActionText({ kind: 'notnow', title: 'Fix login', now: NOW })).toBe(
      'Not now: "Fix login" waits behind its group'
    )
    expect(slayModeActionText({ kind: 'clearnotnow', title: '', count: 3, now: NOW })).toBe(
      '3 tasks back in line'
    )
  })
})

describe('Slay Mode action toasts: one at a time', () => {
  beforeEach(() => toast.mockClear())

  it('every toast replaces the last (one id), brief, with Undo when offered', () => {
    const undo = vi.fn()
    showSlayModeToast('Snoozed "A"', { undo })
    showSlayModeToast('Skipped "B"')
    expect(toast).toHaveBeenCalledTimes(2)
    const [[text1, opts1], [text2, opts2]] = toast.mock.calls
    expect(text1).toBe('Snoozed "A"')
    expect(opts1.id).toBe(SLAY_MODE_TOAST_ID)
    expect(opts2.id).toBe(SLAY_MODE_TOAST_ID)
    expect(opts1.action.label).toBe('Undo')
    const preventDefault = vi.fn()
    opts1.action.onClick({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(undo).toHaveBeenCalledOnce()
    // An update keeps the old toast's fields unless given: no Undo left over from the last.
    expect(text2).toBe('Skipped "B"')
    expect('action' in opts2).toBe(true)
    expect(opts2.action).toBeUndefined()
    expect(opts2.duration).toBeLessThan(opts1.duration)
  })

  it('Redo, after an undo', () => {
    const redo = vi.fn()
    showSlayModeToast('Undid: Snooze · A', { redo })
    const [, opts] = toast.mock.calls[0]
    expect(opts.action.label).toBe('Redo')
    const preventDefault = vi.fn()
    opts.action.onClick({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(redo).toHaveBeenCalledOnce()
  })
})

describe('Slay Mode toasts: a triage action from the queue', () => {
  const change = (payload: Record<string, unknown>) => ({
    kind: 'triage' as const,
    taskId: 't1',
    before: {},
    after: {},
    payload
  })
  it('says where it went, or what was done', () => {
    const text = (p: Record<string, unknown>) => slayModeChangeText(change(p), 'Fix login', NOW)
    expect(text({ action: 'accept', to: 'In Progress' })).toBe(
      'Accepted "Fix login" to In Progress'
    )
    expect(text({ action: 'accept' })).toBe('Accepted "Fix login"')
    expect(text({ action: 'decline' })).toBe('Declined "Fix login"')
    expect(text({ action: 'duplicate' })).toBe('Marked "Fix login" a duplicate')
    expect(text({ action: 'snooze', until: at(15) })).toBe(
      `Snoozed "Fix login" until ${fmt(at(15))}`
    )
  })
})
