import { describe, expect, it } from 'vitest'
import {
  HUB_SOCKET_CLOSE,
  hubSocketCloseMeaning,
  isSyntheticClose,
  syntheticCloseEvent
} from './socketCloseCodes'

describe('hub socket close codes', () => {
  it('gives every close site of this app its own code, in the private range, below the hub’s 4401', () => {
    const codes = Object.values(HUB_SOCKET_CLOSE).map((c) => c.code)
    expect(new Set(codes).size).toBe(codes.length)
    for (const { code, reason } of Object.values(HUB_SOCKET_CLOSE)) {
      expect(code).toBeGreaterThanOrEqual(4000)
      expect(code).toBeLessThan(4400)
      // A close reason is at most 123 bytes of UTF-8.
      expect(new TextEncoder().encode(reason).length).toBeLessThanOrEqual(123)
    }
  })

  it('names each code, and the hub’s own', () => {
    expect(hubSocketCloseMeaning(4100)).toMatch(/keepalive/i)
    expect(hubSocketCloseMeaning(4401)).toMatch(/signed out/i)
    expect(hubSocketCloseMeaning(1006)).toMatch(/lost/i)
    expect(hubSocketCloseMeaning(4999)).toBeUndefined()
  })

  it('a stand-in close event is recognisable and carries the code it stands in for', () => {
    const event = syntheticCloseEvent(4101, 'why')
    expect(isSyntheticClose(event)).toBe(true)
    expect((event as CloseEvent).code).toBe(4101)
    expect(isSyntheticClose(new Event('close'))).toBe(false)
  })
})
