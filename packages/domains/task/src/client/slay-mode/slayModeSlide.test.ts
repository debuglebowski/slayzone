import { describe, expect, it } from 'vitest'
import { SLAY_MODE_SLIDE_MS, slayModeSlideFrames, slayModeSlideOf } from './slayModeSlide'

const queueIds = ['a', 'b', 'c']

describe('slayModeSlideOf: which way a move slides', () => {
  it('no slide without a task on both sides of the move, or for no move', () => {
    expect(slayModeSlideOf({ queueIds, fromId: null, toId: 'a', via: 'auto' })).toBeNull()
    expect(slayModeSlideOf({ queueIds, fromId: 'a', toId: null, via: 'auto' })).toBeNull()
    expect(slayModeSlideOf({ queueIds, fromId: 'a', toId: 'a', via: 'pick' })).toBeNull()
  })

  it('entering Slay Mode (no via) slides nothing', () => {
    expect(slayModeSlideOf({ queueIds, fromId: 'a', toId: 'b' })).toBeNull()
  })

  it('J and moving on go forward; K goes back', () => {
    expect(slayModeSlideOf({ queueIds, fromId: 'a', toId: 'b', via: 'next' })).toBe('forward')
    // Moving on from a slain task (out of the queue) to the first in line.
    expect(slayModeSlideOf({ queueIds, fromId: 'gone', toId: 'a', via: 'auto' })).toBe('forward')
    expect(slayModeSlideOf({ queueIds, fromId: 'b', toId: 'a', via: 'prev' })).toBe('back')
  })

  it('a pick or an undo follows the queue order', () => {
    expect(slayModeSlideOf({ queueIds, fromId: 'c', toId: 'a', via: 'pick' })).toBe('back')
    expect(slayModeSlideOf({ queueIds, fromId: 'a', toId: 'c', via: 'pick' })).toBe('forward')
    expect(slayModeSlideOf({ queueIds, fromId: 'c', toId: 'b', via: 'undo' })).toBe('back')
    // Either side outside the queue: forward.
    expect(slayModeSlideOf({ queueIds, fromId: 'x', toId: 'a', via: 'pick' })).toBe('forward')
    expect(slayModeSlideOf({ queueIds, fromId: 'c', toId: 'x', via: 'undo' })).toBe('forward')
  })
})

describe('slayModeSlideFrames', () => {
  it('forward: the old page goes up, the new comes from below; back mirrors it', () => {
    const f = slayModeSlideFrames('forward', 'vertical')
    expect(f.out.at(-1)?.transform).toBe('translateY(-100%)')
    expect(f.in[0]?.transform).toBe('translateY(100%)')
    const b = slayModeSlideFrames('back', 'vertical')
    expect(b.out.at(-1)?.transform).toBe('translateY(100%)')
    expect(b.in[0]?.transform).toBe('translateY(-100%)')
    expect(f.in.at(-1)?.transform).toBe('none')
  })

  it('horizontal: the old page leaves left, the new comes from the right', () => {
    const f = slayModeSlideFrames('forward', 'horizontal')
    expect(f.out.at(-1)?.transform).toBe('translateX(-100%)')
    expect(f.in[0]?.transform).toBe('translateX(100%)')
  })

  it('is fast enough never to slow slaying', () => {
    expect(SLAY_MODE_SLIDE_MS).toBeGreaterThanOrEqual(150)
    expect(SLAY_MODE_SLIDE_MS).toBeLessThanOrEqual(250)
  })
})
