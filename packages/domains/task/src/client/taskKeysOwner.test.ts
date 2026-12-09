import { describe, expect, it } from 'vitest'
import { claimTaskKeys, ownsTaskKeys, taskKeysOwner } from './taskKeysOwner'

describe('task keys owner', () => {
  it('is unclaimed until a place claims, the latest claim winning', () => {
    expect(taskKeysOwner()).toBeNull()
    const releaseA = claimTaskKeys('a')
    const releaseB = claimTaskKeys('b')
    expect(taskKeysOwner()).toBe('b')
    releaseB()
    expect(taskKeysOwner()).toBe('a')
    releaseB()
    expect(taskKeysOwner()).toBe('a')
    releaseA()
    expect(taskKeysOwner()).toBeNull()
  })

  it('unclaimed: a page owns what it would on its own', () => {
    expect(ownsTaskKeys(null, 'task-tab', true, true)).toBe(true)
    expect(ownsTaskKeys(null, 'superslay', true, false)).toBe(false)
  })

  it('claimed: only the claiming place, while active', () => {
    expect(ownsTaskKeys('superslay', 'superslay', true, false)).toBe(true)
    expect(ownsTaskKeys('superslay', 'superslay', false, false)).toBe(false)
    expect(ownsTaskKeys('superslay', 'task-tab', true, true)).toBe(false)
  })
})
