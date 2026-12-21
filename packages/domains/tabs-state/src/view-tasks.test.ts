/**
 * Which tasks a view is about: the facts read from the board, the Show predicate, the
 * sidebar badge, and which view (if any) a new report notifies through.
 */
import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  needsYouNotifyingView,
  notifyingView,
  viewBadgeCount,
  reportNeeds,
  viewShowsRow,
  viewShowsTask,
  viewSummaryCounts,
  viewTaskFacts,
  type ViewTaskFacts,
  type ViewTaskSource
} from './view-tasks'
import { newBlock, type Space } from './spaces'
import { defaultViews, type ViewDef } from './views'

const task = (
  id: string,
  project_id: string,
  status: string,
  archived_at: string | null = null
) => ({
  id,
  project_id,
  status,
  archived_at,
  priority: 3,
  parent_id: null,
  needs_attention: false,
  snoozed_until: null,
  is_blocked: false
})

/** A project whose own columns name a review column differently and finish in "Shipped". */
const CUSTOM: ColumnConfig[] = [
  { id: 'queue', label: 'Queue', color: 'gray', position: 0, category: 'unstarted' },
  { id: 'qa', label: 'In review', color: 'purple', position: 1, category: 'started' },
  { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' },
  { id: 'dropped', label: 'Dropped', color: 'slate', position: 3, category: 'canceled' }
]

const source: ViewTaskSource = {
  tasks: [
    // In progress, its agent stopped: Needs you (the default rules).
    task('ask', 'p1', 'in_progress'),
    task('run', 'p1', 'todo'),
    task('rev', 'p1', 'review'),
    task('bug', 'p2', 'todo'),
    task('done', 'p1', 'done'),
    task('archived', 'p1', 'todo', '2026-01-01T00:00:00Z'),
    task('qa', 'p3', 'qa'),
    task('shipped', 'p3', 'shipped'),
    task('dropped', 'p3', 'dropped')
  ],
  columnsByProjectId: new Map([['p3', CUSTOM]]),
  tags: [
    { id: 't-bug', name: ' Bug ' },
    { id: 't-bugs', name: 'bugs' },
    { id: 't-other', name: 'debug' }
  ],
  taskTags: new Map([
    ['bug', ['t-other', 't-bug']],
    ['run', ['t-other']],
    ['qa', ['t-bugs']]
  ])
}

const states: Record<string, string> = {
  run: 'running',
  ask: 'idle',
  bug: 'background',
  rev: 'starting',
  done: 'dead'
}
// `rev`'s agent waits on a permission prompt: Needs you, though it is starting.
const blocked = new Set(['rev', 'done'])
const facts = viewTaskFacts(
  source,
  (id) => states[id],
  (id) => blocked.has(id)
)
const all = [...facts.values()]
const ids = (list: ViewTaskFacts[]): string[] => list.map((f) => f.id).sort()

const view = (patch: Partial<ViewDef>): ViewDef => ({ ...defaultViews()[1], ...patch })

describe('task facts', () => {
  it('reads done, review, bugs, running and Needs you from the board and agents', () => {
    expect(facts.get('ask')).toEqual({
      id: 'ask',
      projectId: 'p1',
      done: false,
      inReview: false,
      bug: false,
      running: false,
      needsYou: true
    })
    expect(facts.get('run')).toMatchObject({ running: true, bug: false })
    expect(facts.get('rev')).toMatchObject({ inReview: true, running: true, needsYou: true })
    expect(facts.get('bug')).toMatchObject({ bug: true, running: true })
    // A done task never needs you, stopped or blocked.
    expect(facts.get('done')).toMatchObject({ done: true, needsYou: false, running: false })
    expect(facts.get('archived')).toMatchObject({ done: true })
    // A project's own columns: a column named review, completed and canceled ones.
    // A started column with no agent: Needs you (the default rules).
    expect(facts.get('qa')).toMatchObject({
      inReview: true,
      done: false,
      bug: true,
      needsYou: true
    })
    expect(facts.get('shipped')).toMatchObject({ done: true })
    expect(facts.get('dropped')).toMatchObject({ done: true })
  })

  it('knows nothing it was not told: no tags, no agents', () => {
    const bare = viewTaskFacts({ tasks: [task('x', 'p1', 'todo')] }, () => undefined)
    expect(bare.get('x')).toMatchObject({ needsYou: false, bug: false, running: false })
  })

  it('no agent in In progress: needs you; in Todo: not (the default rules)', () => {
    const fresh = viewTaskFacts(
      { tasks: [task('x', 'p1', 'in_progress'), task('y', 'p1', 'todo')] },
      () => undefined
    )
    expect(fresh.get('x')).toMatchObject({ needsYou: true, running: false })
    expect(fresh.get('y')).toMatchObject({ needsYou: false, running: false })
  })

  it('reads the rules it is given', () => {
    const rules = {
      op: 'and' as const,
      items: [{ field: 'column' as const, op: 'is' as const, values: ['unstarted'] }]
    }
    const f = viewTaskFacts(
      {
        tasks: [task('x', 'p1', 'in_progress'), task('y', 'p1', 'todo')],
        needsYou: { rules, isOrchestrated: () => false }
      },
      () => 'idle'
    )
    expect(f.get('x')?.needsYou).toBe(false)
    expect(f.get('y')?.needsYou).toBe(true)
  })

  it('a snoozed task never needs you until it wakes', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    const snoozed = {
      ...task('z', 'p1', 'in_progress'),
      snoozed_until: '2026-12-11T00:00:00Z'
    }
    const f = viewTaskFacts(
      { tasks: [snoozed] },
      () => 'idle',
      () => true,
      now
    )
    expect(f.get('z')?.needsYou).toBe(false)
    const woke = viewTaskFacts({ tasks: [snoozed] }, () => 'idle', undefined, now + 86_400_000)
    expect(woke.get('z')?.needsYou).toBe(true)
  })
})

describe('task filters', () => {
  it('each filter lets its tasks through; none, every task', () => {
    const shown = (taskFilters: ViewDef['taskFilters']) =>
      ids(all.filter((f) => viewShowsTask(view({ taskFilters }), f)))
    expect(shown([])).toEqual(ids(all))
    expect(shown(['needs'])).toEqual(['ask', 'qa', 'rev'])
    expect(shown(['running'])).toEqual(['bug', 'rev', 'run'])
    expect(shown(['review'])).toEqual(['qa', 'rev'])
    expect(shown(['bugs'])).toEqual(['bug', 'qa'])
  })

  it('several filters: a task that passes any one', () => {
    const shown = (taskFilters: ViewDef['taskFilters']) =>
      ids(all.filter((f) => viewShowsTask(view({ taskFilters }), f)))
    expect(shown(['needs', 'bugs'])).toEqual(['ask', 'bug', 'qa', 'rev'])
    expect(shown(['review', 'bugs'])).toEqual(['bug', 'qa', 'rev'])
  })

  it('the projects keep their tasks, then the filters narrow them', () => {
    const shown = (patch: Partial<ViewDef>) => ids(all.filter((f) => viewShowsTask(view(patch), f)))
    expect(shown({ projectIds: ['p2'] })).toEqual(['bug'])
    expect(shown({ projectIds: ['p1', 'p2'] })).toEqual(
      ids(all.filter((f) => f.projectId !== 'p3'))
    )
    expect(shown({ projectIds: ['p1'], taskFilters: ['running'] })).toEqual(['rev', 'run'])
    expect(shown({ projectIds: ['p2'], taskFilters: ['needs'] })).toEqual([])
  })

  it('a row whose task is unknown passes by its own project, in a view without filters', () => {
    expect(viewShowsRow(view({}), undefined)).toBe(true)
    expect(viewShowsRow(view({ projectIds: ['p1'] }), undefined, { projectId: 'p1' })).toBe(true)
    expect(viewShowsRow(view({ projectIds: ['p1'] }), undefined, { projectId: 'p2' })).toBe(false)
    expect(viewShowsRow(view({ projectIds: ['p1'] }), undefined)).toBe(false)
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), undefined)).toBe(false)
    // Known facts win over the row's own project.
    expect(viewShowsRow(view({ projectIds: ['p1'] }), facts.get('bug'), { projectId: 'p1' })).toBe(
      false
    )
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), facts.get('run'))).toBe(false)
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), facts.get('ask'))).toBe(true)
  })
})

describe('sidebar badge', () => {
  it('Needs you counts its tasks in Needs you; All tasks the open ones; Off nothing', () => {
    expect(viewBadgeCount(view({ badge: 'needs' }), facts)).toBe(3)
    // Not done: everything but done, archived, shipped and dropped.
    expect(viewBadgeCount(view({ badge: 'all' }), facts)).toBe(5)
    expect(viewBadgeCount(view({ badge: 'off' }), facts)).toBe(0)
    expect(viewBadgeCount(view({ badge: 'prs' }), facts, 4)).toBe(4)
    expect(viewBadgeCount(view({ badge: 'triage' }), facts, 4, 3)).toBe(3)
  })

  it('counts within the projects and task filters', () => {
    expect(viewBadgeCount(view({ badge: 'all', projectIds: ['p1'] }), facts)).toBe(3)
    expect(viewBadgeCount(view({ badge: 'all', taskFilters: ['bugs'] }), facts)).toBe(2)
    expect(viewBadgeCount(view({ badge: 'needs', projectIds: ['p2'] }), facts)).toBe(0)
    expect(viewBadgeCount(view({ badge: 'needs', projectIds: ['p1'] }), facts)).toBe(2)
    expect(viewBadgeCount(view({ badge: 'needs', taskFilters: ['needs'] }), facts)).toBe(3)
    expect(viewBadgeCount(view({ badge: 'needs', taskFilters: ['running'] }), facts)).toBe(1)
    expect(
      viewBadgeCount(view({ badge: 'all', taskFilters: ['running'], projectIds: ['p1'] }), facts)
    ).toBe(2)
  })

  it("a card's summary: who needs you and what runs", () => {
    expect(viewSummaryCounts(view({}), all)).toEqual({ needsYou: 3, running: 3 })
    expect(viewSummaryCounts(view({ projectIds: ['p2'] }), all)).toEqual({
      needsYou: 0,
      running: 1
    })
  })
})

describe('notifications', () => {
  const agent = { type: 'agent' }
  const report = (taskId: string, type: string, author = agent) => ({
    id: `r-${taskId}-${type}`,
    taskId,
    type,
    author
  })
  const needsMe = view({ id: 'needs', taskFilters: ['needs'], notify: 'needs' })
  const p2All = view({ id: 'p2', projectIds: ['p2'], notify: 'all' })
  const quiet = view({ id: 'quiet', notify: 'off' })

  it('Everything notifies on any report; Needs you and Off never on a report', () => {
    expect(notifyingView([needsMe], report('ask', 'reply'), facts.get('ask'))).toBeNull()
    expect(notifyingView([p2All], report('bug', 'note'), facts.get('bug'))?.id).toBe('p2')
    expect(notifyingView([p2All], report('bug', 'todo'), facts.get('bug'))?.id).toBe('p2')
    expect(notifyingView([p2All], report('ask', 'note'), facts.get('ask'))).toBeNull()
    expect(notifyingView([quiet], report('ask', 'note'), facts.get('ask'))).toBeNull()
  })

  it('one report notifies once, through the first view that takes it', () => {
    const everything = view({ id: 'all', notify: 'all' })
    const other = view({ id: 'all-2', notify: 'all' })
    expect(
      notifyingView([quiet, everything, other], report('ask', 'note'), facts.get('ask'))?.id
    ).toBe('all')
  })

  it('what people write never notifies; an unknown task by its project', () => {
    const everything = view({ id: 'all', notify: 'all' })
    expect(
      notifyingView([everything], report('ask', 'note', { type: 'user' }), facts.get('ask'))
    ).toBeNull()
    expect(
      notifyingView([everything], report('ask', 'reply', { type: 'hook' }), facts.get('ask'))?.id
    ).toBe('all')
    expect(notifyingView([needsMe, everything], report('nope', 'note'), undefined)?.id).toBe('all')
    expect(notifyingView([needsMe, p2All], report('nope', 'note'), undefined)).toBeNull()
    const p2Note = { ...report('nope', 'note'), projectId: 'p2' }
    expect(notifyingView([needsMe, p2All], p2Note, undefined)?.id).toBe('p2')
  })

  it('a task entering Needs you notifies through the first Needs you view showing it', () => {
    const p2Needs = view({ id: 'p2-needs', projectIds: ['p2'], notify: 'needs' })
    const everything = view({ id: 'all', notify: 'all' })
    expect(needsYouNotifyingView([everything, needsMe], facts.get('ask')!)?.id).toBe('needs')
    expect(needsYouNotifyingView([p2Needs], facts.get('ask')!)).toBeNull()
    expect(needsYouNotifyingView([needsMe], facts.get('run')!)).toBeNull()
    expect(needsYouNotifyingView([quiet, everything], facts.get('ask')!)).toBeNull()
  })

  it('what the app reads from reports: status lines, and Everything notifications', () => {
    const quietViews: ViewDef[] = defaultViews().map((v) => ({
      ...v,
      notify: 'off',
      taskFilters: []
    }))
    const space = (blocks: Space['blocks']): Space => ({
      id: 's',
      name: 'S',
      icon: 'layers',
      builtin: null,
      hidden: false,
      blocks
    })
    const needs = (s: Space | undefined, views: ViewDef[] = quietViews) =>
      reportNeeds({ space: s, views, activeViewId: null })
    expect(needs(undefined)).toEqual({ lines: false, recent: false })
    expect(
      needs(space([newBlock('tasks', { config: { statusLine: true, time: false } })]))
    ).toEqual({ lines: true, recent: true })
    // Needs you is agent state: grouping by agent or counting what needs you reads nothing.
    expect(
      needs(space([newBlock('tasks', { config: { time: false, groupBy: 'agent' } })]))
    ).toEqual({ lines: false, recent: false })
    expect(needs(space([newBlock('views')]))).toEqual({ lines: false, recent: false })
    expect(needs(undefined, [{ ...quietViews[0], notify: 'needs' }])).toEqual({
      lines: false,
      recent: false
    })
    expect(needs(undefined, [{ ...quietViews[0], notify: 'all' }])).toEqual({
      lines: false,
      recent: true
    })
    expect(needs(undefined, defaultViews())).toEqual({ lines: false, recent: false })
  })
})
