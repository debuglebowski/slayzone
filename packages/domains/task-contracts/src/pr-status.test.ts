import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PR_STATUS_MAPPING,
  PR_PHASES,
  PR_STATUS_MAPPING_SETTING,
  parsePrStatusMapping,
  parseTaskPrState,
  serializePrStatusMapping
} from './pr-status'

describe('PR → status mapping', () => {
  it('defaults: draft and changes requested → In progress, ready → Review, merged → Done, approved and closed stay', () => {
    expect(PR_STATUS_MAPPING_SETTING).toBe('pr_status_mapping')
    expect(DEFAULT_PR_STATUS_MAPPING).toEqual({
      draft: 'in_progress',
      ready: 'review',
      changes_requested: 'in_progress',
      approved: 'stay',
      merged: 'done',
      closed: 'stay'
    })
    expect(PR_PHASES).toEqual(Object.keys(DEFAULT_PR_STATUS_MAPPING))
  })

  it('unset, unreadable or not an object reads as the defaults', () => {
    for (const v of [null, undefined, '', 'nope', '[]', '42', 'null'])
      expect(parsePrStatusMapping(v)).toEqual(DEFAULT_PR_STATUS_MAPPING)
  })

  it('a partial value overrides only the phases it names; junk entries fall back', () => {
    expect(
      parsePrStatusMapping(
        JSON.stringify({ ready: 'qa', approved: 'done', closed: 7, bogus: 'x', draft: '  ' })
      )
    ).toEqual({ ...DEFAULT_PR_STATUS_MAPPING, ready: 'qa', approved: 'done' })
  })

  it('serializes only what differs from the defaults (null = all defaults)', () => {
    expect(serializePrStatusMapping(DEFAULT_PR_STATUS_MAPPING)).toBeNull()
    const value = serializePrStatusMapping({ ...DEFAULT_PR_STATUS_MAPPING, closed: 'canceled' })
    expect(JSON.parse(value!)).toEqual({ closed: 'canceled' })
    expect(parsePrStatusMapping(value)).toEqual({
      ...DEFAULT_PR_STATUS_MAPPING,
      closed: 'canceled'
    })
  })

  it('a task row pr_state reads as a known phase or null', () => {
    expect(parseTaskPrState('approved')).toBe('approved')
    expect(parseTaskPrState('closed')).toBe('closed')
    expect(parseTaskPrState('weird')).toBeNull()
    expect(parseTaskPrState(null)).toBeNull()
  })
})
