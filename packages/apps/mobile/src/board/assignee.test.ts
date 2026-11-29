/**
 * The assignee filter and badge on the phone (desktop's FilterBarB "Assignee" and
 * `AssigneeBadge`): only on a hub with login (a viewer); `me` is whoever is viewing.
 */
import { initialsOf } from '@slayzone/tasks/board'
import { boardOf, feedOf, homeHub, projectOf, taskOf } from '../hubs/testing'
import {
  boardColumns,
  clearNarrowing,
  DEFAULT_BOARD_FILTER,
  filterNarrows,
  type BoardFilter
} from './board-model'
import { createBoardPrefs } from './board-prefs'
import { cardAccessibilityLabel, cardModel } from './card-model'

const project = projectOf('p')
const data = () =>
  boardOf({
    projects: [project],
    tasks: [
      taskOf('mine', { assignee_user_id: 'u_me' } as never),
      taskOf('theirs', { assignee_user_id: 'u_ada' } as never),
      taskOf('loose')
    ]
  })
const ids = (filter: BoardFilter, viewer: { userId: string } | null) =>
  boardColumns(data(), project, filter, { viewer })
    .flatMap((c) => c.tasks)
    .map((t) => t.id)
    .sort()

describe('assignee filter', () => {
  it('shows everyone by default', () => {
    expect(DEFAULT_BOARD_FILTER.assignee).toBe('all')
    expect(ids(DEFAULT_BOARD_FILTER, { userId: 'u_me' })).toEqual(['loose', 'mine', 'theirs'])
  })

  it('me / unassigned / a person, like desktop', () => {
    const viewer = { userId: 'u_me' }
    expect(ids({ ...DEFAULT_BOARD_FILTER, assignee: 'me' }, viewer)).toEqual(['mine'])
    expect(ids({ ...DEFAULT_BOARD_FILTER, assignee: 'unassigned' }, viewer)).toEqual(['loose'])
    expect(ids({ ...DEFAULT_BOARD_FILTER, assignee: { userId: 'u_ada' } }, viewer)).toEqual([
      'theirs'
    ])
  })

  it('is ignored without a viewer (a hub without login)', () => {
    expect(ids({ ...DEFAULT_BOARD_FILTER, assignee: 'me' }, null)).toEqual([
      'loose',
      'mine',
      'theirs'
    ])
  })

  it('narrows, and Clear filters drops it', () => {
    const f = { ...DEFAULT_BOARD_FILTER, assignee: 'me' as const }
    expect(filterNarrows(f)).toBe(true)
    expect(clearNarrowing(f).assignee).toBe('all')
  })

  it('is kept across launches; anything unreadable is all', () => {
    let text: string | null = null
    const prefs = createBoardPrefs({ read: () => text, write: (t) => (text = t) })
    prefs.save({
      project: null,
      view: 'kanban',
      filters: {
        a: { ...DEFAULT_BOARD_FILTER, assignee: 'me' },
        b: { ...DEFAULT_BOARD_FILTER, assignee: { userId: 'u_ada' } }
      }
    })
    expect(prefs.load().filters.a.assignee).toBe('me')
    expect(prefs.load().filters.b.assignee).toEqual({ userId: 'u_ada' })
    text = JSON.stringify({ view: 'kanban', filters: { c: { assignee: 'bogus' } } })
    expect(prefs.load().filters.c.assignee).toBe('all')
  })
})

describe('assignee on the card', () => {
  const people = {
    viewerId: 'u_me',
    nameOf: (id: string) => ({ u_me: 'Me Myself', u_ada: 'Ada Lovelace' })[id] ?? 'Former user'
  }
  const feed = () => feedOf(homeHub, data())

  it("shows the assigned person's initials, marking the viewer's own", () => {
    const d = data()
    const theirs = d.tasks.find((t) => t.id === 'theirs')!
    const mine = d.tasks.find((t) => t.id === 'mine')!
    expect(cardModel(feed(), theirs, project, undefined, people).assignee).toEqual({
      initials: 'AL',
      name: 'Ada Lovelace',
      mine: false
    })
    expect(cardModel(feed(), mine, project, undefined, people).assignee?.mine).toBe(true)
    const loose = d.tasks.find((t) => t.id === 'loose')!
    expect(cardModel(feed(), loose, project, undefined, people).assignee).toBeNull()
  })

  it('no badge without people (a hub without login)', () => {
    const theirs = data().tasks.find((t) => t.id === 'theirs')!
    expect(cardModel(feed(), theirs, project).assignee).toBeNull()
  })

  it('is read aloud', () => {
    const theirs = data().tasks.find((t) => t.id === 'theirs')!
    const model = cardModel(feed(), theirs, project, undefined, people)
    expect(cardAccessibilityLabel(theirs, model, 'Todo')).toContain('assigned to Ada Lovelace')
  })

  it('initials like desktop', () => {
    expect(initialsOf('Ada Lovelace')).toBe('AL')
    expect(initialsOf('ada@x.io')).toBe('A')
  })
})
