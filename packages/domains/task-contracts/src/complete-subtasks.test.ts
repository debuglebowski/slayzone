import { describe, expect, it } from 'vitest'
import {
  parseCompleteEnterAction,
  parseCompletePinnedDefault,
  parseCompleteSubtasksDefault
} from './complete-subtasks'

describe('parseCompleteSubtasksDefault', () => {
  it('reads the two explicit choices', () => {
    expect(parseCompleteSubtasksDefault('task')).toBe('task')
    expect(parseCompleteSubtasksDefault('all')).toBe('all')
  })
  it('asks when unset or unknown', () => {
    expect(parseCompleteSubtasksDefault(null)).toBe('ask')
    expect(parseCompleteSubtasksDefault(undefined)).toBe('ask')
    expect(parseCompleteSubtasksDefault('')).toBe('ask')
    expect(parseCompleteSubtasksDefault('bogus')).toBe('ask')
  })
})

describe('parseCompleteEnterAction', () => {
  it('completes with the subtasks unless set to the task only', () => {
    expect(parseCompleteEnterAction('only')).toBe('only')
    expect(parseCompleteEnterAction('with')).toBe('with')
    expect(parseCompleteEnterAction(null)).toBe('with')
    expect(parseCompleteEnterAction('x')).toBe('with')
  })
})

describe('parseCompletePinnedDefault', () => {
  it('asks unless set to unpin or keep', () => {
    expect(parseCompletePinnedDefault('unpin')).toBe('unpin')
    expect(parseCompletePinnedDefault('keep')).toBe('keep')
    expect(parseCompletePinnedDefault(null)).toBe('ask')
    expect(parseCompletePinnedDefault('x')).toBe('ask')
  })
})
