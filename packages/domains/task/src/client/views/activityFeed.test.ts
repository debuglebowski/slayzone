import { describe, expect, it } from 'vitest'
import {
  activeFilterCount,
  activityFacets,
  activityFilterOf,
  filterActivity,
  groupActivity,
  whoOf,
  type ActivityFilter,
  type ActivityRow
} from './activityFeed'

let seq = 0
function row(
  over: Partial<ActivityRow> & Pick<ActivityRow, 'type' | 'taskId' | 'createdAt'>
): ActivityRow {
  seq += 1
  return {
    id: `r${seq}`,
    text: `text ${seq}`,
    ref: null,
    item: null,
    payload: null,
    author: { type: 'agent', id: 'claude-code' },
    taskTitle: `Task ${over.taskId}`,
    projectId: 'p1',
    ...over
  }
}

// Newest first, as `reports.recent` returns them.
const rows: ActivityRow[] = [
  row({ type: 'note', taskId: 'a', createdAt: '2026-12-01T11:00:00Z' }),
  row({ type: 'ask', taskId: 'b', projectId: 'p2', createdAt: '2026-12-01T10:00:00Z' }),
  row({
    type: 'answer',
    taskId: 'b',
    projectId: 'p2',
    createdAt: '2026-12-01T09:00:00Z',
    author: { type: 'user', id: 'u1' }
  }),
  row({
    type: 'todo',
    taskId: 'a',
    createdAt: '2026-11-30T17:00:00Z',
    author: { type: 'hook', id: null }
  }),
  row({ type: 'milestone', taskId: 'c', projectId: 'p2', createdAt: '2026-11-30T16:00:00Z' })
]

const day = (r: ActivityRow) => r.createdAt.slice(0, 10)
const none: ActivityFilter = { types: [], projects: [], who: [], groupBy: 'none' }
const who = (r: ActivityRow) => whoOf(r, (id) => (id === 'claude-code' ? 'Claude Code' : null))

describe('activityFilterOf', () => {
  it('reads the panel settings, defaults the rest', () => {
    expect(activityFilterOf({})).toEqual(none)
    expect(
      activityFilterOf({
        filterTypes: ['note', 3],
        filterProjects: ['p1'],
        filterWho: 'You',
        groupBy: 'task'
      })
    ).toEqual({ types: ['note'], projects: ['p1'], who: [], groupBy: 'task' })
    expect(activityFilterOf({ groupBy: 'week' }).groupBy).toBe('none')
  })

  it('counts the filters that are on', () => {
    expect(activeFilterCount({ ...none, types: ['note', 'ask'], who: ['You'] })).toBe(3)
  })
})

describe('whoOf', () => {
  it('names you, the hook and the agent', () => {
    expect(rows.map(who)).toEqual(['Claude Code', 'Claude Code', 'You', 'Auto', 'Claude Code'])
    expect(whoOf({ ...rows[0], author: { type: 'agent', id: 'mystery' } })).toBe('mystery')
    expect(whoOf({ ...rows[0], author: { type: 'agent', id: null } })).toBe('Agent')
  })
})

describe('filterActivity', () => {
  it('keeps everything with no filter', () => {
    expect(filterActivity(rows, none, who)).toEqual(rows)
  })

  it('filters by type, project and who, together', () => {
    const ids = (f: Partial<ActivityFilter>) =>
      filterActivity(rows, { ...none, ...f }, who).map((r) => r.type)
    expect(ids({ types: ['note', 'todo'] })).toEqual(['note', 'todo'])
    expect(ids({ projects: ['p2'] })).toEqual(['ask', 'answer', 'milestone'])
    expect(ids({ who: ['You', 'Auto'] })).toEqual(['answer', 'todo'])
    expect(ids({ projects: ['p2'], who: ['Claude Code'] })).toEqual(['ask', 'milestone'])
    expect(ids({ types: ['note'], projects: ['p2'] })).toEqual([])
  })
})

describe('activityFacets', () => {
  it('offers the known types first, then others seen; projects and writers seen', () => {
    expect(activityFacets(rows, who)).toEqual({
      types: ['note', 'done', 'waiting', 'blocked', 'ask', 'answer', 'todo', 'milestone'],
      projects: ['p1', 'p2'],
      who: ['Claude Code', 'You', 'Auto']
    })
  })
})

describe('groupActivity', () => {
  const keys = (groupBy: ActivityFilter['groupBy']) =>
    groupActivity(rows, groupBy, day).map((s) => [s.key, s.rows.map((r) => r.type)])

  it('by day when not grouped', () => {
    expect(keys('none')).toEqual([
      ['2026-12-01', ['note', 'ask', 'answer']],
      ['2026-11-30', ['todo', 'milestone']]
    ])
  })

  it('by task, the task with the newest report first', () => {
    expect(keys('task')).toEqual([
      ['a', ['note', 'todo']],
      ['b', ['ask', 'answer']],
      ['c', ['milestone']]
    ])
  })

  it('by project', () => {
    expect(keys('project')).toEqual([
      ['p1', ['note', 'todo']],
      ['p2', ['ask', 'answer', 'milestone']]
    ])
  })

  it('a day that comes back later is a section of its own', () => {
    const odd = [rows[0], rows[3], rows[1]]
    expect(groupActivity(odd, 'none', day).map((s) => s.key)).toEqual([
      '2026-12-01',
      '2026-11-30',
      '2026-12-01'
    ])
  })
})
