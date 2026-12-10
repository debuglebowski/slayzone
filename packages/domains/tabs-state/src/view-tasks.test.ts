/**
 * Which tasks a view is about: the facts read from the board, the Show predicate, the
 * sidebar badge, and which view (if any) a new report notifies through.
 */
import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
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
  archived_at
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
  ]),
  openAskTaskIds: new Set(['ask', 'done'])
}

const states: Record<string, string> = {
  run: 'running',
  ask: 'idle',
  bug: 'background',
  rev: 'starting',
  done: 'dead'
}
const facts = viewTaskFacts(source, (id) => states[id])
const all = [...facts.values()]
const ids = (list: ViewTaskFacts[]): string[] => list.map((f) => f.id).sort()

const view = (patch: Partial<ViewDef>): ViewDef => ({ ...defaultViews()[1], ...patch })

describe('task facts', () => {
  it('reads done, review, bugs, running and asking from the board', () => {
    expect(facts.get('ask')).toEqual({
      id: 'ask',
      projectId: 'p1',
      done: false,
      inReview: false,
      bug: false,
      running: false,
      asking: true
    })
    expect(facts.get('run')).toMatchObject({ running: true, bug: false })
    expect(facts.get('rev')).toMatchObject({ inReview: true, running: true })
    expect(facts.get('bug')).toMatchObject({ bug: true, running: true })
    expect(facts.get('done')).toMatchObject({ done: true, asking: true, running: false })
    expect(facts.get('archived')).toMatchObject({ done: true })
    // A project's own columns: a column named review, completed and canceled ones.
    expect(facts.get('qa')).toMatchObject({ inReview: true, done: false, bug: true })
    expect(facts.get('shipped')).toMatchObject({ done: true })
    expect(facts.get('dropped')).toMatchObject({ done: true })
  })

  it('knows nothing it was not told: no asks, no tags, no agents', () => {
    const bare = viewTaskFacts({ tasks: [task('x', 'p1', 'todo')] }, () => undefined)
    expect(bare.get('x')).toMatchObject({ asking: false, bug: false, running: false })
  })
})

describe('task filters', () => {
  it('each filter lets its tasks through; none, every task', () => {
    const shown = (taskFilters: ViewDef['taskFilters']) =>
      ids(all.filter((f) => viewShowsTask(view({ taskFilters }), f)))
    expect(shown([])).toEqual(ids(all))
    expect(shown(['needs'])).toEqual(['ask', 'done'])
    expect(shown(['running'])).toEqual(['bug', 'rev', 'run'])
    expect(shown(['review'])).toEqual(['qa', 'rev'])
    expect(shown(['bugs'])).toEqual(['bug', 'qa'])
  })

  it('several filters: a task that passes any one', () => {
    const shown = (taskFilters: ViewDef['taskFilters']) =>
      ids(all.filter((f) => viewShowsTask(view({ taskFilters }), f)))
    expect(shown(['needs', 'bugs'])).toEqual(['ask', 'bug', 'done', 'qa'])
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

  it('a row whose task is unknown passes by its own hints: its project, and an open ask', () => {
    expect(viewShowsRow(view({}), undefined)).toBe(true)
    expect(viewShowsRow(view({ projectIds: ['p1'] }), undefined, { projectId: 'p1' })).toBe(true)
    expect(viewShowsRow(view({ projectIds: ['p1'] }), undefined, { projectId: 'p2' })).toBe(false)
    expect(viewShowsRow(view({ projectIds: ['p1'] }), undefined)).toBe(false)
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), undefined)).toBe(false)
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), undefined, { asking: true })).toBe(true)
    expect(viewShowsRow(view({ taskFilters: ['running'] }), undefined, { asking: true })).toBe(
      false
    )
    // Known facts win over the row's own project; an open ask row makes its task asking.
    expect(viewShowsRow(view({ projectIds: ['p1'] }), facts.get('bug'), { projectId: 'p1' })).toBe(
      false
    )
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), facts.get('run'))).toBe(false)
    expect(viewShowsRow(view({ taskFilters: ['needs'] }), facts.get('run'), { asking: true })).toBe(
      true
    )
  })
})

describe('sidebar badge', () => {
  // Open asks as the Inbox lists them: three on `ask`, one on `done`, one on a task the
  // board doesn't know (p1), one on an unknown task of p2.
  const asks = [
    { taskId: 'ask', projectId: 'p1' },
    { taskId: 'ask', projectId: 'p1' },
    { taskId: 'ask', projectId: 'p1' },
    { taskId: 'done', projectId: 'p1' },
    { taskId: 'elsewhere', projectId: 'p1' },
    { taskId: 'elsewhere-2', projectId: 'p2' }
  ]

  it('Questions counts the open asks, as many as the Inbox lists; All tasks the open ones; Off nothing', () => {
    expect(viewBadgeCount(view({ badge: 'asks' }), facts, asks)).toBe(6)
    expect(viewBadgeCount(view({ badge: 'asks' }), facts, [])).toBe(0)
    // Not done: everything but done, archived, shipped and dropped.
    expect(viewBadgeCount(view({ badge: 'all' }), facts, asks)).toBe(5)
    expect(viewBadgeCount(view({ badge: 'off' }), facts, asks)).toBe(0)
  })

  it('counts within the projects and task filters', () => {
    expect(viewBadgeCount(view({ badge: 'all', projectIds: ['p1'] }), facts)).toBe(3)
    expect(viewBadgeCount(view({ badge: 'all', taskFilters: ['bugs'] }), facts)).toBe(2)
    expect(viewBadgeCount(view({ badge: 'asks', projectIds: ['p2'] }), facts, asks)).toBe(1)
    expect(viewBadgeCount(view({ badge: 'asks', projectIds: ['p1'] }), facts, asks)).toBe(5)
    expect(viewBadgeCount(view({ badge: 'asks', taskFilters: ['needs'] }), facts, asks)).toBe(6)
    // Running only: the known running tasks have no asks; unknown tasks can't be running.
    expect(viewBadgeCount(view({ badge: 'asks', taskFilters: ['running'] }), facts, asks)).toBe(0)
    expect(
      viewBadgeCount(view({ badge: 'all', taskFilters: ['running'], projectIds: ['p1'] }), facts)
    ).toBe(2)
  })

  it("a card's summary: who needs you and what runs", () => {
    expect(viewSummaryCounts(view({}), all)).toEqual({ asking: 2, running: 3 })
    expect(viewSummaryCounts(view({ projectIds: ['p2'] }), all)).toEqual({ asking: 0, running: 1 })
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
  const needsMe = view({ id: 'needs', taskFilters: ['needs'], notify: 'asks' })
  const p2All = view({ id: 'p2', projectIds: ['p2'], notify: 'all' })
  const quiet = view({ id: 'quiet', notify: 'off' })

  it('New questions notify on asks only; Everything on any report; Off never', () => {
    expect(notifyingView([needsMe], report('ask', 'ask'), facts.get('ask'))?.id).toBe('needs')
    expect(notifyingView([needsMe], report('ask', 'note'), facts.get('ask'))).toBeNull()
    expect(notifyingView([p2All], report('bug', 'note'), facts.get('bug'))?.id).toBe('p2')
    expect(notifyingView([p2All], report('bug', 'todo'), facts.get('bug'))?.id).toBe('p2')
    expect(notifyingView([quiet], report('ask', 'ask'), facts.get('ask'))).toBeNull()
  })

  it("only for the view's tasks; a new ask is a task that needs you", () => {
    const runningAsks = view({ id: 'running', taskFilters: ['running'], notify: 'asks' })
    expect(notifyingView([runningAsks], report('ask', 'ask'), facts.get('ask'))).toBeNull()
    expect(notifyingView([runningAsks], report('run', 'ask'), facts.get('run'))?.id).toBe('running')
    expect(notifyingView([p2All], report('ask', 'ask'), facts.get('ask'))).toBeNull()
    // `run` had no open ask yet: its new one makes it a task that needs you.
    expect(notifyingView([needsMe], report('run', 'ask'), facts.get('run'))?.id).toBe('needs')
  })

  it('one report notifies once, through the first view that takes it', () => {
    const everything = view({ id: 'all', notify: 'all' })
    expect(
      notifyingView([quiet, everything, needsMe], report('ask', 'ask'), facts.get('ask'))?.id
    ).toBe('all')
  })

  it('what people write never notifies; an unknown task by its project and its ask', () => {
    const everything = view({ id: 'all', notify: 'all' })
    expect(
      notifyingView([everything], report('ask', 'answer', { type: 'user' }), facts.get('ask'))
    ).toBeNull()
    expect(
      notifyingView([everything], report('ask', 'ask', { type: 'hook' }), facts.get('ask'))?.id
    ).toBe('all')
    expect(notifyingView([needsMe, everything], report('nope', 'ask'), undefined)?.id).toBe('needs')
    expect(notifyingView([needsMe, everything], report('nope', 'note'), undefined)?.id).toBe('all')
    expect(notifyingView([needsMe, p2All], report('nope', 'note'), undefined)).toBeNull()
    const p2Note = { ...report('nope', 'note'), projectId: 'p2' }
    expect(notifyingView([needsMe, p2All], p2Note, undefined)?.id).toBe('p2')
  })

  it('what the app reads: status lines and reasons, badges and cards, a Needs me view, notifications', () => {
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
    const needs = (
      s: Space | undefined,
      views: ViewDef[] = quietViews,
      activeViewId: string | null = null
    ) => reportNeeds({ space: s, views, activeViewId })
    expect(needs(undefined)).toEqual({ lines: false, asks: false, recent: false })
    expect(
      needs(space([newBlock('tasks', { config: { statusLine: true, time: false } })]))
    ).toEqual({
      lines: true,
      asks: false,
      recent: true
    })
    // A Tasks block that reads the agent group (an open ask puts a task in Needs you):
    // grouped by agent, ordered by waiting, an agent condition, or showing the time.
    const quiet = { time: false }
    expect(needs(space([newBlock('tasks', { config: quiet })])).asks).toBe(false)
    for (const config of [
      { ...quiet, groupBy: 'agent' as const },
      { ...quiet, sort: 'waiting' as const },
      { ...quiet, time: true },
      {
        ...quiet,
        conditions: {
          op: 'and' as const,
          items: [{ field: 'agent' as const, op: 'is' as const, values: ['needs-you'] }]
        }
      }
    ])
      expect(needs(space([newBlock('tasks', { config })])), JSON.stringify(config)).toMatchObject({
        asks: true,
        recent: false
      })
    // A Views block counting questions needs asks; without counts it doesn't.
    expect(needs(space([newBlock('views')]))).toMatchObject({ asks: true })
    expect(needs(space([newBlock('views', { config: { counts: false } })]))).toMatchObject({
      asks: false
    })
    // Counting all tasks needs asks only for a view of what needs you; cards always.
    const allCounted = quietViews.map((v) => ({ ...v, badge: 'all' as const }))
    expect(needs(space([newBlock('views')]), allCounted).asks).toBe(false)
    expect(
      needs(space([newBlock('views')]), [{ ...allCounted[0], taskFilters: ['needs'] }]).asks
    ).toBe(true)
    expect(
      needs(space([newBlock('views', { config: { counts: false, style: 'cards' } })]), allCounted)
        .asks
    ).toBe(true)
    // Only the views the block lists.
    expect(needs(space([newBlock('views', { config: { viewIds: ['other'] } })])).asks).toBe(false)
    // The shown view of what needs you.
    const needsView = [{ ...quietViews[0], taskFilters: ['needs'] as ViewDef['taskFilters'] }]
    expect(needs(undefined, needsView).asks).toBe(false)
    expect(needs(undefined, needsView, needsView[0].id).asks).toBe(true)
    // Notifications: on questions (or for what needs you) read asks; on everything, recent.
    expect(needs(undefined, [{ ...quietViews[0], notify: 'asks' }])).toMatchObject({
      asks: true,
      recent: false
    })
    expect(needs(undefined, [{ ...quietViews[0], notify: 'all' }])).toMatchObject({
      asks: false,
      recent: true
    })
    expect(
      needs(undefined, [{ ...quietViews[0], notify: 'all', taskFilters: ['needs'] }])
    ).toMatchObject({
      asks: true,
      recent: true
    })
    // The defaults: Needs me and Overview notify on new questions.
    expect(needs(undefined, defaultViews())).toEqual({ lines: false, asks: true, recent: false })
  })
})
