import { describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { needsYouNoticeKind, needsYouVerdict } from './needs-you-notice'
import type { NeedsYouScope } from './needs-you-rules'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const LATER = '2026-12-09T13:00:00.000Z'

const IN: NeedsYouScope = { stopped: true, asking: true }
const ASKING_ONLY: NeedsYouScope = { stopped: false, asking: true }
const OUT: NeedsYouScope = { stopped: false, asking: false }

const task = {
  needs_attention: false,
  snoozed_until: null,
  is_blocked: false,
  blocked_now: false,
  archived_at: null
}

describe('needsYouVerdict: in Needs you, out of it, or held while the main agent is not live', () => {
  test('in: the shared group says Needs you (a stop the rules hold for, or an agent asking)', () => {
    for (const s of ['idle', 'error', 'background'] as TerminalState[])
      expect(needsYouVerdict(task, s, false, 'open', IN, NOW)).toBe('in')
    expect(needsYouVerdict(task, 'running', true, 'open', ASKING_ONLY, NOW)).toBe('in')
    expect(needsYouVerdict(task, undefined, true, 'open', ASKING_ONLY, NOW)).toBe('in')
  })

  test('out: outside the rules, or the main agent working with nothing asking', () => {
    expect(needsYouVerdict(task, 'idle', false, 'open', ASKING_ONLY, NOW)).toBe('out')
    expect(needsYouVerdict(task, undefined, false, 'open', OUT, NOW)).toBe('out')
    expect(needsYouVerdict(task, 'running', false, 'open', IN, NOW)).toBe('out')
    expect(needsYouVerdict(task, 'idle', true, 'open', OUT, NOW)).toBe('out')
  })

  test('out: a new task nobody touched yet tells no one (untouched), unless an agent asks', () => {
    const fresh = { ...task, untouched: true }
    for (const s of [undefined, 'starting', 'idle', 'error', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(fresh, s, false, 'open', IN, NOW), String(s)).toBe('out')
    expect(needsYouVerdict(fresh, 'idle', true, 'open', IN, NOW)).toBe('in')
  })

  test('out: done, even asking', () => {
    expect(needsYouVerdict(task, 'idle', true, 'done', IN, NOW)).toBe('out')
  })

  test('out: snoozed (even asking), blocked (unless asking), archived, or gone', () => {
    const snoozed = { ...task, snoozed_until: LATER }
    expect(needsYouVerdict(snoozed, 'idle', true, 'open', IN, NOW)).toBe('out')
    const blocked = { ...task, blocked_now: true }
    expect(needsYouVerdict(blocked, 'idle', false, 'open', IN, NOW)).toBe('out')
    expect(needsYouVerdict(blocked, undefined, false, 'open', IN, NOW)).toBe('out')
    expect(needsYouVerdict(blocked, 'idle', true, 'open', IN, NOW)).toBe('in')
    expect(needsYouVerdict({ ...task, archived_at: LATER }, 'idle', true, 'open', IN, NOW)).toBe(
      'out'
    )
    expect(needsYouVerdict(null, 'idle', true, 'open', IN, NOW)).toBe('out')
  })

  test('held: in the rules while the main agent is unknown, starting, hibernated or gone', () => {
    for (const s of [undefined, 'starting', 'hibernated', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(task, s, false, 'open', IN, NOW)).not.toBe('out')
    expect(needsYouVerdict(task, undefined, false, 'open', IN, NOW)).toBe('held')
    expect(needsYouVerdict(task, 'starting', false, 'open', IN, NOW)).toBe('held')
    // Its agent exited: still Needs you, but no news of the user's to tell or withdraw.
    expect(needsYouVerdict(task, 'dead', false, 'open', IN, NOW)).toBe('held')
  })
})

describe('needsYouNoticeKind', () => {
  test('a blocker asks; an errored stop is an error; any other stop is ready', () => {
    expect(needsYouNoticeKind('running', true)).toBe('asks')
    expect(needsYouNoticeKind('error', true)).toBe('asks')
    expect(needsYouNoticeKind('error', false)).toBe('error')
    expect(needsYouNoticeKind('idle', false)).toBe('ready')
    expect(needsYouNoticeKind('background', false)).toBe('ready')
  })
})
