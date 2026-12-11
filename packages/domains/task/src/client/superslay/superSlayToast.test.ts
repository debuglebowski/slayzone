import { beforeEach, describe, expect, it, vi } from 'vitest'

const toast = vi.fn()
vi.mock('@slayzone/ui', () => ({ toast }))

const {
  SUPERSLAY_TOAST_ID,
  showSuperSlayToast,
  superSlayActionText,
  superSlayChangeText,
  superSlayToastTitle
} = await import('./superSlayToast')

const { formatSnoozeAt } = await import('../snooze-time')

const NOW = new Date(2026, 11, 11, 10, 0)
/** As the app shows a time (the locale's clock). */
const fmt = (iso: string): string => formatSnoozeAt(new Date(iso), NOW)
const at = (h: number, m = 0, day = 11): string => new Date(2026, 11, day, h, m).toISOString()

describe('SuperSlay action toasts: the text', () => {
  it('names the task in quotes, a long title cut short', () => {
    expect(superSlayToastTitle('Fix login')).toBe('"Fix login"')
    expect(superSlayToastTitle('')).toBe('"Untitled"')
    const long = 'x'.repeat(80)
    expect(superSlayToastTitle(long)).toBe(`"${'x'.repeat(47)}…"`)
  })

  it('says what each action did', () => {
    const text = (kind: Parameters<typeof superSlayActionText>[0]['kind'], extra = {}) =>
      superSlayActionText({ kind, title: 'Fix login', now: NOW, ...extra })
    expect(text('acknowledge')).toBe('Acknowledged "Fix login"')
    expect(text('unsnooze')).toBe('Unsnoozed "Fix login"')
    expect(text('unblock')).toBe('Unblocked "Fix login"')
    expect(text('done')).toBe('Marked "Fix login" done')
    expect(text('done', { completed: 2 })).toBe('Marked "Fix login" done, and 2 subtasks')
    expect(text('done', { completed: 1 })).toBe('Marked "Fix login" done, and 1 subtask')
    expect(text('skip')).toBe('Skipped "Fix login"')
    expect(text('back')).toBe('Back to "Fix login"')
    expect(text('hide')).toBe('Hid "Fix login" from SuperSlay')
    expect(text('unhide')).toBe('"Fix login" is back in SuperSlay')
  })

  it('a snooze says until when: a time, a wait, or both', () => {
    const snooze = (until: string | null, wait?: string) =>
      superSlayActionText({ kind: 'snooze', title: 'Fix login', now: NOW, until, wait })
    expect(snooze(at(14))).toBe(`Snoozed "Fix login" until ${fmt(at(14))}`)
    expect(fmt(at(14))).not.toContain(',')
    expect(fmt(at(8, 0, 14))).toMatch(/^Mon, /)
    expect(snooze(at(8, 0, 14))).toBe(`Snoozed "Fix login" until ${fmt(at(8, 0, 14))}`)
    expect(snooze(null, 'Beta is done')).toBe('Snoozed "Fix login" until Beta is done')
    expect(snooze(at(14), 'Beta is done')).toBe(
      `Snoozed "Fix login" until Beta is done, or ${fmt(at(14))}`
    )
    expect(snooze(null)).toBe('Snoozed "Fix login"')
  })

  it('a block says what it waits on', () => {
    const block = (extra: { blockers?: number; until?: string | null }) =>
      superSlayActionText({ kind: 'block', title: 'Fix login', now: NOW, ...extra })
    expect(block({})).toBe('Blocked "Fix login"')
    expect(block({ blockers: 1 })).toBe('Blocked "Fix login" on 1 task')
    expect(block({ blockers: 3 })).toBe('Blocked "Fix login" on 3 tasks')
    expect(block({ until: at(16, 30) })).toBe(`Blocked "Fix login" until ${fmt(at(16, 30))}`)
  })
})

describe('SuperSlay action toasts: from what an action changed', () => {
  const base = { taskId: 't1', before: {}, after: {} }
  const wakeOn = {
    match: 'any' as const,
    watches: [{ taskId: 'b', state: { kind: 'category' as const, category: 'completed' as const } }]
  }
  const lookup = (id: string) => (id === 'b' ? { title: 'Beta' } : undefined)

  it('a snooze: its time and its wait, as written', () => {
    const change = {
      ...base,
      kind: 'snooze' as const,
      after: { snoozedUntil: at(14), snoozeWakeOn: wakeOn }
    }
    expect(superSlayChangeText(change, 'Fix login', NOW, lookup)).toMatch(
      /^Snoozed "Fix login" until Beta is .+, or /
    )
  })

  it('a block: how many tasks, or until when (its payload)', () => {
    const change = { ...base, kind: 'block' as const, payload: { blockers: 2, until: null } }
    expect(superSlayChangeText(change, 'Fix login', NOW, lookup)).toBe(
      'Blocked "Fix login" on 2 tasks'
    )
  })

  it('done: the subtasks it completed too', () => {
    const extra = { undo: async () => {}, redo: async () => {}, completedIds: ['x', 'y'] }
    const change = { ...base, kind: 'done' as const, extra }
    expect(superSlayChangeText(change, 'Fix login', NOW, lookup)).toBe(
      'Marked "Fix login" done, and 2 subtasks'
    )
  })
})

describe('SuperSlay action toasts: one at a time', () => {
  beforeEach(() => toast.mockClear())

  it('every toast replaces the last (one id), brief, with Undo when offered', () => {
    const undo = vi.fn()
    showSuperSlayToast('Acknowledged "A"', { undo })
    showSuperSlayToast('Skipped "B"')
    expect(toast).toHaveBeenCalledTimes(2)
    const [[text1, opts1], [text2, opts2]] = toast.mock.calls
    expect(text1).toBe('Acknowledged "A"')
    expect(opts1.id).toBe(SUPERSLAY_TOAST_ID)
    expect(opts2.id).toBe(SUPERSLAY_TOAST_ID)
    expect(opts1.action.label).toBe('Undo')
    opts1.action.onClick({ preventDefault: () => undefined })
    expect(undo).toHaveBeenCalledOnce()
    // An update keeps the old toast's fields unless given: no Undo left over from the last.
    expect(text2).toBe('Skipped "B"')
    expect('action' in opts2).toBe(true)
    expect(opts2.action).toBeUndefined()
    expect(opts2.duration).toBeLessThan(opts1.duration)
  })

  it('Redo, after an undo', () => {
    const redo = vi.fn()
    showSuperSlayToast('Undid: Snooze · A', { redo })
    const [, opts] = toast.mock.calls[0]
    expect(opts.action.label).toBe('Redo')
    opts.action.onClick({ preventDefault: () => undefined })
    expect(redo).toHaveBeenCalledOnce()
  })
})
