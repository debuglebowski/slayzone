import { describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { needsYouNoticeKind, needsYouVerdict } from './needs-you-notice'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const LATER = '2026-12-09T13:00:00.000Z'

const unacked = {
  acknowledged: false,
  needs_attention: false,
  snoozed_until: null,
  archived_at: null
}
const acked = { ...unacked, acknowledged: true }

describe('needsYouVerdict: in Needs you, out of it, or held while the main agent is not live', () => {
  test('in: the shared group says Needs you (a stop not acknowledged, or any blocker)', () => {
    for (const s of ['idle', 'error', 'background'] as TerminalState[])
      expect(needsYouVerdict(unacked, s, false, false, NOW)).toBe('in')
    expect(needsYouVerdict(acked, 'running', true, false, NOW)).toBe('in')
    expect(needsYouVerdict(acked, undefined, true, false, NOW)).toBe('in')
  })

  test('out: acknowledged, or the main agent working with nothing blocking', () => {
    expect(needsYouVerdict(acked, 'idle', false, false, NOW)).toBe('out')
    expect(needsYouVerdict(acked, undefined, false, false, NOW)).toBe('out')
    expect(needsYouVerdict(unacked, 'running', false, false, NOW)).toBe('out')
  })

  test('out: a new task nobody touched yet tells no one (untouched), unless blocked', () => {
    const fresh = { ...unacked, untouched: true }
    for (const s of [undefined, 'starting', 'idle', 'error', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(fresh, s, false, false, NOW), String(s)).toBe('out')
    expect(needsYouVerdict(fresh, 'idle', true, false, NOW)).toBe('in')
  })

  test('out: snoozed (even blocked), archived, or gone', () => {
    const snoozed = { ...unacked, snoozed_until: LATER }
    expect(needsYouVerdict(snoozed, 'idle', true, false, NOW)).toBe('out')
    expect(needsYouVerdict({ ...unacked, archived_at: LATER }, 'idle', true, false, NOW)).toBe(
      'out'
    )
    expect(needsYouVerdict(null, 'idle', true, false, NOW)).toBe('out')
  })

  test('held: unacknowledged while the main agent is unknown, starting, hibernated or gone', () => {
    for (const s of [undefined, 'starting', 'hibernated', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(unacked, s, false, false, NOW)).not.toBe('out')
    expect(needsYouVerdict(unacked, undefined, false, false, NOW)).toBe('held')
    expect(needsYouVerdict(unacked, 'starting', false, false, NOW)).toBe('held')
    // Its agent exited: still Needs you, but no news of the user's to tell or withdraw.
    expect(needsYouVerdict(unacked, 'dead', false, false, NOW)).toBe('held')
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
