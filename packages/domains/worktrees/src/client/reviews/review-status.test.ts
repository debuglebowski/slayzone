import { describe, expect, it } from 'vitest'
import { shortAge, syncedLabel } from './review-status'

describe('shortAge / syncedLabel', () => {
  const now = Date.parse('2026-12-06T12:00:00Z')
  it('minutes, hours, days, weeks', () => {
    expect(shortAge('2026-12-06T11:59:40Z', now)).toBe('now')
    expect(shortAge('2026-12-06T11:55:00Z', now)).toBe('5m')
    expect(shortAge('2026-12-06T09:00:00Z', now)).toBe('3h')
    expect(shortAge('2026-12-04T12:00:00Z', now)).toBe('2d')
    expect(shortAge('2026-11-15T12:00:00Z', now)).toBe('3w')
    expect(shortAge(null, now)).toBe('')
  })
  it('synced', () => {
    expect(syncedLabel(null, now)).toBe('Not synced yet')
    expect(syncedLabel('2026-12-06T11:59:30Z', now)).toBe('Synced just now')
    expect(syncedLabel('2026-12-06T11:58:00Z', now)).toBe('Synced 2 min ago')
  })
})
