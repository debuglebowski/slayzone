import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import {
  intakeStatus,
  parseTriageInput,
  triageTasks,
  triageUndoPatch,
  duplicateLinks,
  triageAcceptTargets,
  type TriageTaskRow
} from './triage'

const noTriage: ColumnConfig[] = [
  { id: 'todo', label: 'To do', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
]

describe('intakeStatus: where a new task lands', () => {
  const base = { columns: null, explicit: null, template: null, externalToTriage: false }

  it('an explicit status wins, then the template, then the default', () => {
    expect(intakeStatus({ ...base, explicit: 'todo', intake: 'triage' })).toBe('todo')
    expect(intakeStatus({ ...base, template: 'in_progress', intake: 'external' })).toBe(
      'in_progress'
    )
    expect(intakeStatus({ ...base, intake: 'board' })).toBe('backlog')
  })

  it('asked for triage: the triage column', () => {
    expect(intakeStatus({ ...base, intake: 'triage' })).toBe('inbox')
  })

  it('from outside the board: triage only when the project says so', () => {
    expect(intakeStatus({ ...base, intake: 'external' })).toBe('backlog')
    expect(intakeStatus({ ...base, intake: 'external', externalToTriage: true })).toBe('inbox')
    // The board itself never lands in triage, whatever the project says.
    expect(intakeStatus({ ...base, intake: 'board', externalToTriage: true })).toBe('backlog')
  })

  it('a project without a triage column: the default', () => {
    expect(intakeStatus({ ...base, columns: noTriage, intake: 'triage' })).toBe('todo')
    expect(
      intakeStatus({ ...base, columns: noTriage, intake: 'external', externalToTriage: true })
    ).toBe('todo')
  })
})

describe('parseTriageInput', () => {
  it('reads each action', () => {
    expect(parseTriageInput({ id: 't', action: 'accept' })).toEqual({ id: 't', action: 'accept' })
    expect(parseTriageInput({ id: 't', action: 'decline', reason: '  out of scope ' })).toEqual({
      id: 't',
      action: 'decline',
      reason: 'out of scope'
    })
    expect(parseTriageInput({ id: 't', action: 'decline', reason: '   ' })).toEqual({
      id: 't',
      action: 'decline'
    })
    expect(parseTriageInput({ id: 't', action: 'duplicate', duplicateOfId: 'u' })).toEqual({
      id: 't',
      action: 'duplicate',
      duplicateOfId: 'u'
    })
    expect(
      parseTriageInput({ id: 't', action: 'snooze', until: '2027-01-02T09:00:00.000Z' })
    ).toEqual({ id: 't', action: 'snooze', until: '2027-01-02T09:00:00.000Z' })
  })

  it('refuses what it cannot do', () => {
    expect(() => parseTriageInput({ id: 't', action: 'nope' })).toThrow()
    expect(() => parseTriageInput({ id: 't', action: 'duplicate' })).toThrow()
    expect(() => parseTriageInput({ id: 't', action: 'duplicate', duplicateOfId: 't' })).toThrow(
      /itself/
    )
    expect(() => parseTriageInput({ id: 't', action: 'snooze', until: 'soon' })).toThrow()
  })
})

describe('triageTasks: what the Triage view lists', () => {
  const now = new Date('2026-12-07T12:00:00Z')
  const row = (id: string, over: Partial<TriageTaskRow> = {}): TriageTaskRow => ({
    id,
    project_id: 'p1',
    status: 'inbox',
    created_at: '2026-12-01 10:00:00',
    archived_at: null,
    snoozed_until: null,
    is_temporary: false,
    ...over
  })
  const columns = new Map<string, ColumnConfig[] | null>([
    ['p1', null],
    ['p2', noTriage]
  ])

  it('triage tasks of every project, newest first', () => {
    const rows = [
      row('old', { created_at: '2026-11-01 10:00:00' }),
      row('new', { created_at: '2026-12-06 10:00:00' }),
      row('planned', { status: 'backlog' }),
      row('other-project', { project_id: 'p2', status: 'todo' })
    ]
    expect(triageTasks(rows, columns, now).map((t) => t.id)).toEqual(['new', 'old'])
  })

  it('leaves out archived, temporary and snoozed tasks (until the snooze lapses)', () => {
    const rows = [
      row('archived', { archived_at: '2026-12-02' }),
      row('temp', { is_temporary: true }),
      row('snoozed', { snoozed_until: '2026-12-08T00:00:00Z' }),
      row('woke', { snoozed_until: '2026-12-07T00:00:00Z' })
    ]
    expect(triageTasks(rows, columns, now).map((t) => t.id)).toEqual(['woke'])
  })

  it('only the given projects', () => {
    const rows = [row('a'), row('b', { project_id: 'p3' })]
    expect(triageTasks(rows, columns, now, ['p3']).map((t) => t.id)).toEqual(['b'])
  })
})

describe('triageUndoPatch: Undo puts the task back as it was', () => {
  const before = { id: 't', status: 'inbox', snoozed_until: null, duplicate_of_id: null }

  it('status and snooze as they were', () => {
    expect(triageUndoPatch({ ...before, snoozed_until: '2030-01-01T09:00:00Z' })).toEqual({
      id: 't',
      status: 'inbox',
      snoozedUntil: '2030-01-01T09:00:00Z',
      duplicateOfId: null
    })
  })

  it('drops the duplicate link Mark duplicate set', () => {
    expect(triageUndoPatch(before).duplicateOfId).toBeNull()
  })

  it('an older hub without the column: the link left alone', () => {
    const { duplicate_of_id: _, ...old } = before
    expect(triageUndoPatch(old)).not.toHaveProperty('duplicateOfId')
  })
})

describe('duplicateLinks: what a task duplicates, and what duplicates it', () => {
  const t = (id: string, duplicate_of_id: string | null = null) => ({ id, duplicate_of_id })
  const board = [t('a'), t('b', 'a'), t('c', 'a'), t('d', 'b')]

  it('the original, found on the board', () => {
    expect(duplicateLinks(board[1], board)).toEqual({
      originalId: 'a',
      original: board[0],
      duplicates: [board[3]]
    })
  })

  it('the duplicates of an original', () => {
    expect(duplicateLinks(board[0], board)).toEqual({
      originalId: null,
      original: null,
      duplicates: [board[1], board[2]]
    })
  })

  it('an original not on this board keeps its id', () => {
    expect(duplicateLinks(t('x', 'gone'), board)).toEqual({
      originalId: 'gone',
      original: null,
      duplicates: []
    })
  })
})

describe('triageAcceptTargets: where Accept can put a task', () => {
  it('the first started, unstarted and backlog column of the default columns, named', () => {
    expect(triageAcceptTargets(null)).toEqual([
      { kind: 'started', status: 'in_progress', label: 'In Progress' },
      { kind: 'unstarted', status: 'todo', label: 'Todo' },
      { kind: 'backlog', status: 'backlog', label: 'Backlog' }
    ])
  })

  it('a kind the project has no column of is left out; first by position', () => {
    const columns: ColumnConfig[] = [
      { id: 'triage', label: 'Triage', color: 'gray', position: 0, category: 'triage' },
      { id: 'later', label: 'Later', color: 'blue', position: 2, category: 'unstarted' },
      { id: 'next', label: 'Next', color: 'blue', position: 1, category: 'unstarted' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 3, category: 'started' },
      { id: 'done', label: 'Done', color: 'green', position: 4, category: 'completed' }
    ]
    expect(triageAcceptTargets(columns)).toEqual([
      { kind: 'started', status: 'doing', label: 'Doing' },
      { kind: 'unstarted', status: 'next', label: 'Next' }
    ])
  })

  it('a project with only a Todo column: that one', () => {
    expect(triageAcceptTargets(noTriage)).toEqual([
      { kind: 'unstarted', status: 'todo', label: 'To do' }
    ])
  })
})
