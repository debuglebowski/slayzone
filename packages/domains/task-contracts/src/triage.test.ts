import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import { intakeStatus, parseTriageInput, triageTasks, type TriageTaskRow } from './triage'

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
