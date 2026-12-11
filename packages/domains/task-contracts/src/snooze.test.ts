import { describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { canAcknowledge, isAcknowledged, taskAgentGroup } from './agent-group'
import { isTaskSnoozed, isUnread, nextSnoozeWake, snoozeWakePatch, wakesFromSnooze } from './snooze'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const LATER = '2026-12-09T13:00:00.000Z'
const EARLIER = '2026-12-09T11:00:00.000Z'

/** A stopped, unacknowledged, unread task: Needs you with the Unread dot. */
const unseen = {
  needs_attention: true,
  acknowledged: false,
  snoozed_until: null
}

describe('isTaskSnoozed', () => {
  test('snoozed while snoozed_until is ahead of now; not once it passed or without one', () => {
    expect(isTaskSnoozed({ snoozed_until: LATER }, NOW)).toBe(true)
    expect(isTaskSnoozed({ snoozed_until: EARLIER }, NOW)).toBe(false)
    expect(isTaskSnoozed({ snoozed_until: null }, NOW)).toBe(false)
  })

  test("reads SQLite's datetime form (UTC, no zone) too", () => {
    expect(isTaskSnoozed({ snoozed_until: '2026-12-09 13:00:00' }, NOW)).toBe(true)
  })
})

describe('while snoozed a task is just snoozed: neither unread nor unacknowledged', () => {
  const snoozed = { ...unseen, snoozed_until: LATER }

  test('unread is masked', () => {
    expect(isUnread(unseen, NOW)).toBe(true)
    expect(isUnread(snoozed, NOW)).toBe(false)
    expect(isUnread({ ...snoozed, snoozed_until: EARLIER }, NOW)).toBe(true)
  })

  test('counts as acknowledged, so a stopped agent is Idle, not Needs you', () => {
    expect(isAcknowledged(snoozed, NOW)).toBe(true)
    for (const s of ['idle', 'error', 'background'] as const) {
      expect(taskAgentGroup(unseen, s, false, 'open', NOW)).toBe('needs-you')
      expect(taskAgentGroup(snoozed, s, false, 'open', NOW)).toBe('idle')
    }
  })

  test('a blocker does not pull a snoozed task into Needs you (snooze wins)', () => {
    const states: Array<TerminalState | undefined> = ['running', 'idle', 'hibernated', undefined]
    for (const s of states) {
      expect(taskAgentGroup(snoozed, s, true, 'open', NOW)).not.toBe('needs-you')
      expect(taskAgentGroup(unseen, s, true, 'open', NOW)).toBe('needs-you')
    }
  })

  test('the agent still shows where it stands (running, paused = idle, no agent)', () => {
    expect(taskAgentGroup(snoozed, 'running', false, 'open', NOW)).toBe('running')
    expect(taskAgentGroup(snoozed, 'hibernated', false, 'open', NOW)).toBe('idle')
    expect(taskAgentGroup(snoozed, undefined, false, 'open', NOW)).toBe('none')
  })

  test('nothing to acknowledge', () => {
    expect(canAcknowledge(unseen, 'idle', 'open', NOW)).toBe(true)
    expect(canAcknowledge(snoozed, 'idle', 'open', NOW)).toBe(false)
  })

  test('an expired snooze (not yet woken by the hub) masks nothing', () => {
    const expired = { ...unseen, snoozed_until: EARLIER }
    expect(taskAgentGroup(expired, 'idle', false, 'open', NOW)).toBe('needs-you')
    expect(canAcknowledge(expired, 'idle', 'open', NOW)).toBe(true)
  })
})

describe('waking', () => {
  test('wakes to unread (stamped now) and unacknowledged, snooze cleared', () => {
    expect(snoozeWakePatch(NOW)).toEqual({
      snoozed_until: null,
      snooze_wake_on: null,
      needs_attention: true,
      needs_attention_at: NOW,
      acknowledged: false
    })
    const read = { ...unseen, needs_attention: false, acknowledged: true }
    const woken = { ...read, ...snoozeWakePatch(NOW) }
    expect(isUnread(woken, NOW)).toBe(true)
    expect(taskAgentGroup(woken, 'idle', false, 'open', NOW)).toBe('needs-you')
  })

  test('an update wakes the task when it clears a snooze the task had', () => {
    const write = (snoozedUntil: string | null | undefined) => ({ snoozedUntil })
    expect(wakesFromSnooze({ snoozed_until: LATER }, write(null))).toBe(true)
    // Expired but not yet woken: clearing it is the wake it was waiting for.
    expect(wakesFromSnooze({ snoozed_until: EARLIER }, write(null))).toBe(true)
    // Not snoozed, untouched, or re-snoozed: no wake.
    expect(wakesFromSnooze({ snoozed_until: null }, write(null))).toBe(false)
    expect(wakesFromSnooze({ snoozed_until: LATER }, write(undefined))).toBe(false)
    expect(wakesFromSnooze({ snoozed_until: LATER }, write('2026-12-10T00:00:00.000Z'))).toBe(false)
  })

  test('nextSnoozeWake: the snoozes already due, and when the nearest one is due', () => {
    const rows = [
      { id: 'a', snoozed_until: LATER },
      { id: 'b', snoozed_until: EARLIER },
      { id: 'c', snoozed_until: '2026-12-09T12:30:00.000Z' },
      { id: 'd', snoozed_until: '2026-12-09T12:00:00.000Z' }
    ]
    expect(nextSnoozeWake(rows, NOW)).toEqual({
      due: ['b', 'd'],
      nextAt: Date.parse('2026-12-09T12:30:00.000Z')
    })
    expect(nextSnoozeWake([], NOW)).toEqual({ due: [], nextAt: null })
  })
})
