import { describe, expect, it } from 'vitest'
import { cycleTasks } from './cycleTasks'

describe('cycleTasks', () => {
  it('steps forward and back, round the ends', () => {
    expect(cycleTasks(['a', 'b', 'c'], 'a', 1)).toBe('b')
    expect(cycleTasks(['a', 'b', 'c'], 'c', 1)).toBe('a')
    expect(cycleTasks(['a', 'b', 'c'], 'a', -1)).toBe('c')
    expect(cycleTasks(['a', 'b', 'c'], 'b', -1)).toBe('a')
  })

  it('from outside the list (or nothing shown): the first', () => {
    expect(cycleTasks(['a', 'b'], 'x', 1)).toBe('a')
    expect(cycleTasks(['a', 'b'], null, -1)).toBe('a')
  })

  it('an empty list: none', () => {
    expect(cycleTasks([], 'a', 1)).toBeNull()
  })
})
