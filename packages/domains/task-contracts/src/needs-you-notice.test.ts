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
      expect(needsYouVerdict(unacked, s, false, 'open', NOW)).toBe('in')
    expect(needsYouVerdict(acked, 'running', true, 'open', NOW)).toBe('in')
    expect(needsYouVerdict(acked, undefined, true, 'open', NOW)).toBe('in')
  })

  test('out: acknowledged, or the main agent working with nothing blocking', () => {
    expect(needsYouVerdict(acked, 'idle', false, 'open', NOW)).toBe('out')
    expect(needsYouVerdict(acked, undefined, false, 'open', NOW)).toBe('out')
    expect(needsYouVerdict(unacked, 'running', false, 'open', NOW)).toBe('out')
  })

  test('out: a new task nobody touched yet tells no one (untouched), unless blocked', () => {
    const fresh = { ...unacked, untouched: true }
    for (const s of [undefined, 'starting', 'idle', 'error', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(fresh, s, false, 'open', NOW), String(s)).toBe('out')
    expect(needsYouVerdict(fresh, 'idle', true, 'open', NOW)).toBe('in')
  })

  test('out: in triage (not accepted yet), unless blocked; done even blocked', () => {
    for (const s of [undefined, 'starting', 'idle', 'error', 'hibernated', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(unacked, s, false, 'triage', NOW), String(s)).toBe('out')
    expect(needsYouVerdict(unacked, 'idle', true, 'triage', NOW)).toBe('in')
    expect(needsYouVerdict(unacked, 'idle', true, 'done', NOW)).toBe('out')
  })

  test('out: snoozed (even blocked), archived, or gone', () => {
    const snoozed = { ...unacked, snoozed_until: LATER }
    expect(needsYouVerdict(snoozed, 'idle', true, 'open', NOW)).toBe('out')
    expect(needsYouVerdict({ ...unacked, archived_at: LATER }, 'idle', true, 'open', NOW)).toBe(
      'out'
    )
    expect(needsYouVerdict(null, 'idle', true, 'open', NOW)).toBe('out')
  })

  test('held: unacknowledged while the main agent is unknown, starting, hibernated or gone', () => {
    for (const s of [undefined, 'starting', 'hibernated', 'dead'] as Array<
      TerminalState | undefined
    >)
      expect(needsYouVerdict(unacked, s, false, 'open', NOW)).not.toBe('out')
    expect(needsYouVerdict(unacked, undefined, false, 'open', NOW)).toBe('held')
    expect(needsYouVerdict(unacked, 'starting', false, 'open', NOW)).toBe('held')
    // Its agent exited: still Needs you, but no news of the user's to tell or withdraw.
    expect(needsYouVerdict(unacked, 'dead', false, 'open', NOW)).toBe('held')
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
