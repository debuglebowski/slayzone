/**
 * Separators in the space switcher: a space's `separatorAfter` draws a line between it
 * and the next visible space. A hidden space's separator still shows (in the gap it
 * falls in), so hiding a space never drops a separator the user placed.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  defaultSpaces,
  parseSpace,
  resetSpace,
  copySpace,
  setSeparatorAfter,
  spacesWithSeparatorBefore,
  type Space
} from './spaces'
import { useTabStore } from './useTabStore'

const ids = (spaces: Space[]) => spaces.map((s) => s.id)
const flagged = (spaces: Space[]) => ids(spaces.filter((s) => s.separatorAfter))
// today, projects, views, agents, planning
const base = () => defaultSpaces()

describe('spacesWithSeparatorBefore', () => {
  it('none by default', () => {
    expect(spacesWithSeparatorBefore(base()).size).toBe(0)
  })

  it('a separator after a space: before the next visible one', () => {
    const spaces = setSeparatorAfter(base(), 'projects', true)
    expect([...spacesWithSeparatorBefore(spaces)]).toEqual(['views'])
  })

  it('after the last visible space: drawn nowhere', () => {
    const spaces = setSeparatorAfter(base(), 'planning', true)
    expect(spacesWithSeparatorBefore(spaces).size).toBe(0)
  })

  it('a hidden space keeps its separator in the gap it falls in', () => {
    const spaces = setSeparatorAfter(base(), 'views', true).map((s) =>
      s.id === 'views' ? { ...s, hidden: true } : s
    )
    expect([...spacesWithSeparatorBefore(spaces)]).toEqual(['agents'])
  })

  it('a separator after the space before a hidden one: before the next visible', () => {
    const spaces = setSeparatorAfter(base(), 'projects', true).map((s) =>
      s.id === 'views' ? { ...s, hidden: true } : s
    )
    expect([...spacesWithSeparatorBefore(spaces)]).toEqual(['agents'])
  })

  it('hidden spaces before the first visible one: no separator before it', () => {
    const spaces = setSeparatorAfter(base(), 'today', true).map((s) =>
      s.id === 'today' ? { ...s, hidden: true } : s
    )
    expect(spacesWithSeparatorBefore(spaces).size).toBe(0)
  })
})

describe('setSeparatorAfter', () => {
  it('adds one to that space', () => {
    expect(flagged(setSeparatorAfter(base(), 'agents', true))).toEqual(['agents'])
  })

  it('removing clears the whole gap: the space and the hidden ones up to the next visible', () => {
    let spaces = setSeparatorAfter(base(), 'views', true)
    spaces = setSeparatorAfter(spaces, 'projects', true)
    spaces = spaces.map((s) => (s.id === 'views' ? { ...s, hidden: true } : s))
    spaces = setSeparatorAfter(spaces, 'projects', false)
    expect(flagged(spaces)).toEqual([])
    expect(spacesWithSeparatorBefore(spaces).size).toBe(0)
  })

  it('removing leaves the other gaps alone', () => {
    let spaces = setSeparatorAfter(base(), 'today', true)
    spaces = setSeparatorAfter(spaces, 'agents', true)
    expect(flagged(setSeparatorAfter(spaces, 'today', false))).toEqual(['agents'])
  })

  it("scope 'space': only that space's own flag (the studio, where every space shows)", () => {
    let spaces = setSeparatorAfter(base(), 'views', true)
    spaces = setSeparatorAfter(spaces, 'projects', true)
    spaces = spaces.map((s) => (s.id === 'views' ? { ...s, hidden: true } : s))
    expect(flagged(setSeparatorAfter(spaces, 'projects', false, 'space'))).toEqual(['views'])
    expect(flagged(setSeparatorAfter(spaces, 'views', false, 'space'))).toEqual(['projects'])
  })

  it('an unknown id: unchanged', () => {
    const spaces = base()
    expect(setSeparatorAfter(spaces, 'nope', true)).toBe(spaces)
  })
})

describe('saved', () => {
  it('parses separatorAfter: true; anything else is none', () => {
    expect(parseSpace({ id: 'a', separatorAfter: true })?.separatorAfter).toBe(true)
    expect(parseSpace({ id: 'a', separatorAfter: 'yes' })).not.toHaveProperty('separatorAfter')
    expect(parseSpace({ id: 'a' })).not.toHaveProperty('separatorAfter')
  })

  it('reset keeps it (where it sits in the switcher, not what it shows)', () => {
    const [today] = setSeparatorAfter(base(), 'today', true)
    expect(resetSpace({ ...today, name: 'Renamed' }).separatorAfter).toBe(true)
  })

  it('a copy has none', () => {
    const spaces = setSeparatorAfter(base(), 'today', true)
    expect(copySpace(spaces[0], spaces).separatorAfter).toBeFalsy()
  })
})

describe('store', () => {
  const store = useTabStore
  beforeEach(() => store.setState({ ...store.getInitialState(), spacesEnabled: true }))

  it('setSpaceSeparatorAfter adds and removes', () => {
    store.getState().setSpaceSeparatorAfter('projects', true)
    expect(flagged(store.getState().spaces)).toEqual(['projects'])
    store.getState().setSpaceSeparatorAfter('projects', false)
    expect(flagged(store.getState().spaces)).toEqual([])
  })

  it("setSpaceSeparatorAfter scope 'space' leaves the rest of the gap", () => {
    store.getState().setSpaceSeparatorAfter('projects', true)
    store.getState().setSpaceSeparatorAfter('views', true)
    store.getState().setSpaceHidden('views', true)
    store.getState().setSpaceSeparatorAfter('projects', false, 'space')
    expect(flagged(store.getState().spaces)).toEqual(['views'])
  })
})
