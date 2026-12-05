/**
 * Where a dragged Separator lands: the gap under the pointer, or over an artboard the
 * gap on that side of it (right half: after it; left half: after the one before).
 * Addressed by the space it goes after.
 */
import { describe, expect, it } from 'vitest'
import { defaultSpaces } from '@slayzone/tabs-state'
import { separatorGapAt } from './separator-drop'

// today, projects, views, agents, planning
const spaces = defaultSpaces()

describe('separatorGapAt', () => {
  it('over a gap: that gap', () => {
    expect(separatorGapAt({ gap: 'views' }, spaces)).toBe('views')
  })

  it('right half of an artboard: after it', () => {
    expect(separatorGapAt({ space: 'views', rightHalf: true }, spaces)).toBe('views')
  })

  it('left half of an artboard: after the one before it', () => {
    expect(separatorGapAt({ space: 'views', rightHalf: false }, spaces)).toBe('projects')
  })

  it('no gap before the first or after the last', () => {
    expect(separatorGapAt({ space: 'today', rightHalf: false }, spaces)).toBeNull()
    expect(separatorGapAt({ space: 'planning', rightHalf: true }, spaces)).toBeNull()
  })

  it('nothing under the pointer, or an unknown space: none', () => {
    expect(separatorGapAt({}, spaces)).toBeNull()
    expect(separatorGapAt({ space: 'nope', rightHalf: true }, spaces)).toBeNull()
    expect(separatorGapAt({ gap: 'nope' }, spaces)).toBeNull()
  })
})
