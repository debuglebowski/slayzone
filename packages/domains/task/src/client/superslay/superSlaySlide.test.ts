import { describe, expect, it } from 'vitest'
import { SUPERSLAY_SLIDE_MS, superSlaySlideFrames, superSlaySlideOf } from './superSlaySlide'

const queueIds = ['a', 'b', 'c']

describe('superSlaySlideOf: which way a move slides', () => {
  it('no slide without a task on both sides of the move, or for no move', () => {
    expect(superSlaySlideOf({ queueIds, fromId: null, toId: 'a', via: 'auto' })).toBeNull()
    expect(superSlaySlideOf({ queueIds, fromId: 'a', toId: null, via: 'auto' })).toBeNull()
    expect(superSlaySlideOf({ queueIds, fromId: 'a', toId: 'a', via: 'pick' })).toBeNull()
  })

  it('entering SuperSlay (no via) slides nothing', () => {
    expect(superSlaySlideOf({ queueIds, fromId: 'a', toId: 'b' })).toBeNull()
  })

  it('J and moving on go forward; K goes back', () => {
    expect(superSlaySlideOf({ queueIds, fromId: 'a', toId: 'b', via: 'next' })).toBe('forward')
    // Moving on from a slain task (out of the queue) to the first in line.
    expect(superSlaySlideOf({ queueIds, fromId: 'gone', toId: 'a', via: 'auto' })).toBe('forward')
    expect(superSlaySlideOf({ queueIds, fromId: 'b', toId: 'a', via: 'prev' })).toBe('back')
  })

  it('a pick or an undo follows the queue order', () => {
    expect(superSlaySlideOf({ queueIds, fromId: 'c', toId: 'a', via: 'pick' })).toBe('back')
    expect(superSlaySlideOf({ queueIds, fromId: 'a', toId: 'c', via: 'pick' })).toBe('forward')
    expect(superSlaySlideOf({ queueIds, fromId: 'c', toId: 'b', via: 'undo' })).toBe('back')
    // Either side outside the queue: forward.
    expect(superSlaySlideOf({ queueIds, fromId: 'x', toId: 'a', via: 'pick' })).toBe('forward')
    expect(superSlaySlideOf({ queueIds, fromId: 'c', toId: 'x', via: 'undo' })).toBe('forward')
  })
})

describe('superSlaySlideFrames', () => {
  it('forward: the old page goes up, the new comes from below; back mirrors it', () => {
    const f = superSlaySlideFrames('forward', 'vertical')
    expect(f.out.at(-1)?.transform).toBe('translateY(-100%)')
    expect(f.in[0]?.transform).toBe('translateY(100%)')
    const b = superSlaySlideFrames('back', 'vertical')
    expect(b.out.at(-1)?.transform).toBe('translateY(100%)')
    expect(b.in[0]?.transform).toBe('translateY(-100%)')
    expect(f.in.at(-1)?.transform).toBe('none')
  })

  it('horizontal: the old page leaves left, the new comes from the right', () => {
    const f = superSlaySlideFrames('forward', 'horizontal')
    expect(f.out.at(-1)?.transform).toBe('translateX(-100%)')
    expect(f.in[0]?.transform).toBe('translateX(100%)')
  })

  it('is fast enough never to slow slaying', () => {
    expect(SUPERSLAY_SLIDE_MS).toBeGreaterThanOrEqual(150)
    expect(SUPERSLAY_SLIDE_MS).toBeLessThanOrEqual(250)
  })
})
