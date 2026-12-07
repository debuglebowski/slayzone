import { describe, test, expect } from 'vitest'
import { getCanceledStatus, getDefaultStatus, getTriageStatus, isTriageStatus } from './columns'
import { DEFAULT_COLUMNS, type ColumnConfig } from './types'

const withTriage: ColumnConfig[] = [
  { id: 'intake', label: 'Intake', color: 'gray', position: 0, category: 'triage' },
  { id: 'later', label: 'Later', color: 'slate', position: 1, category: 'backlog' },
  { id: 'todo', label: 'To do', color: 'blue', position: 2, category: 'unstarted' },
  { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' },
  { id: 'wontfix', label: "Won't fix", color: 'slate', position: 4, category: 'canceled' }
]
const noTriage: ColumnConfig[] = [
  { id: 'todo', label: 'To do', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
]
const onlyTriageOpen: ColumnConfig[] = [
  { id: 'intake', label: 'Intake', color: 'gray', position: 0, category: 'triage' },
  { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
]

describe('triage status', () => {
  test('the default columns triage in Inbox', () => {
    expect(getTriageStatus(DEFAULT_COLUMNS)).toBe('inbox')
    expect(getTriageStatus(null)).toBe('inbox')
  })

  test("a project's own triage column", () => {
    expect(getTriageStatus(withTriage)).toBe('intake')
    expect(isTriageStatus('intake', withTriage)).toBe(true)
    expect(isTriageStatus('todo', withTriage)).toBe(false)
  })

  test('a project without a triage column has none', () => {
    expect(getTriageStatus(noTriage)).toBeNull()
    expect(isTriageStatus('todo', noTriage)).toBe(false)
  })
})

describe('default status skips triage', () => {
  test("the board's (and Accept's) default is the first open column past triage", () => {
    expect(getDefaultStatus(null)).toBe('backlog')
    expect(getDefaultStatus(withTriage)).toBe('later')
    expect(getDefaultStatus(noTriage)).toBe('todo')
  })

  test('triage is the default only when it is the only open column', () => {
    expect(getDefaultStatus(onlyTriageOpen)).toBe('intake')
  })
})

describe('canceled status (Decline, duplicates)', () => {
  test('the first canceled column', () => {
    expect(getCanceledStatus(null)).toBe('canceled')
    expect(getCanceledStatus(withTriage)).toBe('wontfix')
  })

  test('without one: the done column', () => {
    expect(getCanceledStatus(noTriage)).toBe('done')
  })
})
