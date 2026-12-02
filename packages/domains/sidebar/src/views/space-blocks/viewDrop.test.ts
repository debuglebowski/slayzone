/**
 * Where a view dragged in the sidebar lands among ALL views (a block may show only
 * some): the place of the view it was dropped on.
 */
import { describe, expect, it } from 'vitest'
import { viewDropIndex } from './viewDrop'

const all = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))

describe('viewDropIndex', () => {
  it("onto another view: that view's index among all views", () => {
    expect(viewDropIndex(all, 'e', 'b')).toBe(1)
    expect(viewDropIndex(all, 'a', 'd')).toBe(3)
  })

  it('a block showing a subset: still the index among all views', () => {
    // Block shows b, d, e; dropping e onto b puts e where b is overall.
    expect(viewDropIndex(all, 'e', 'b')).toBe(1)
  })

  it('no move: dropped on itself, on nothing, or on an unknown id', () => {
    expect(viewDropIndex(all, 'c', 'c')).toBeNull()
    expect(viewDropIndex(all, 'c', null)).toBeNull()
    expect(viewDropIndex(all, 'c', 'zz')).toBeNull()
  })
})
