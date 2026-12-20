import { describe, expect, it } from 'vitest'
import {
  GUIDE_LOOP,
  GUIDE_PAGES,
  guideAnswer,
  guideTarget,
  pageOfLoop,
  queueAges,
  walkLoop,
  type GuideAnswer
} from './slayModeGuidePages'

describe('the guide pages', () => {
  it('is the intro, one page per loop step, then the recap', () => {
    expect(GUIDE_PAGES.map((p) => p.id)).toEqual([
      'intro',
      'queue',
      'see',
      'answer',
      'slain',
      'ready'
    ])
    expect(GUIDE_LOOP).toHaveLength(4)
    expect(GUIDE_LOOP.map((_, n) => pageOfLoop(n))).toEqual([1, 2, 3, 4])
  })

  it('steps between pages; past the last it closes, before the first it stays', () => {
    expect(guideTarget(0, 1)).toBe(1)
    expect(guideTarget(0, -1)).toBe(0)
    expect(guideTarget(5, 1)).toBeNull()
    expect(guideTarget(3, -1)).toBe(2)
  })
})

describe('the loop token', () => {
  it('only moves forward going forward: past the end it goes round again', () => {
    expect(walkLoop(0, 0.5, 1)).toBe(0.5)
    expect(walkLoop(0.75, 0, 1)).toBe(1)
    expect(walkLoop(1.25, 0.5, 1)).toBe(1.5)
  })

  it('only moves back going back', () => {
    expect(walkLoop(1, 0.75, -1)).toBe(0.75)
    expect(walkLoop(1.5, 0.25, -1)).toBe(1.25)
    expect(walkLoop(0.25, 0.25, -1)).toBe(0.25)
  })
})

describe('the queue piling up', () => {
  it('the newest is "now", the ones before it age by the gaps between them', () => {
    expect(queueAges(1, [2, 3])).toEqual(['now'])
    expect(queueAges(3, [2, 3])).toEqual(['5m', '3m', 'now'])
  })
})

describe('answering on the answer page', () => {
  const idle: GuideAnswer = { writing: false, reply: null }

  it('⏎ starts writing; ⏎ again sends what was written', () => {
    const writing = guideAnswer(idle, { type: 'write' })
    expect(writing).toEqual({ writing: true, reply: null })
    expect(guideAnswer(writing, { type: 'send', text: '  Drop it  ' })).toEqual({
      writing: false,
      reply: { kind: 'text', text: 'Drop it' }
    })
  })

  it('sending nothing keeps writing', () => {
    const writing = guideAnswer(idle, { type: 'write' })
    expect(guideAnswer(writing, { type: 'send', text: '   ' })).toBe(writing)
  })

  it('⌃Esc stops writing without sending', () => {
    const writing = guideAnswer(idle, { type: 'write' })
    expect(guideAnswer(writing, { type: 'back' })).toEqual(idle)
  })

  it('A back to Todo and H snoozes, when not writing', () => {
    expect(guideAnswer(idle, { type: 'back-to-todo' }).reply).toEqual({ kind: 'back-to-todo' })
    expect(guideAnswer(idle, { type: 'snooze' }).reply).toEqual({ kind: 'snooze' })
  })
})
