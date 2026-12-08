import { describe, expect, it } from 'vitest'
import { needsAttentionAtAfter } from './needs-attention'

describe('needsAttentionAtAfter', () => {
  it('stamps now when the flag turns on', () => {
    expect(
      needsAttentionAtAfter({ needs_attention: false, needs_attention_at: null }, true, 5)
    ).toBe(5)
  })
  it('keeps the first stamp while the flag stays on', () => {
    expect(needsAttentionAtAfter({ needs_attention: true, needs_attention_at: 2 }, true, 5)).toBe(2)
  })
  it('stamps now when on but no stamp is known (older hub)', () => {
    expect(needsAttentionAtAfter({ needs_attention: true }, true, 5)).toBe(5)
  })
  it('ignores a stale stamp on an unflagged task', () => {
    expect(needsAttentionAtAfter({ needs_attention: false, needs_attention_at: 2 }, true, 5)).toBe(
      5
    )
  })
  it('clears it when the flag turns off', () => {
    expect(
      needsAttentionAtAfter({ needs_attention: true, needs_attention_at: 2 }, false, 5)
    ).toBeNull()
  })
})
