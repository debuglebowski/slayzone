/**
 * A view's Tasks panel settings: read back from a panel's saved settings, and the Home
 * filter the board components read.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/tasks/src/client/view-board/boardState.test.ts
 */
import { describe, expect, it } from 'vitest'
import { defaultCardProperties } from '../FilterState'
import { defaultViewBoardState, homeFilterOf, parseViewBoardState } from './boardState'

describe('parseViewBoardState', () => {
  it('nothing saved: the defaults (Board by status; Map by orchestrator)', () => {
    const s = parseViewBoardState(undefined)
    expect(s).toEqual(defaultViewBoardState)
    expect(s.board.groupBy).toBe('status')
    expect(s.map.groupBy).toBe('orchestrator')
    expect(s.cardProperties).toMatchObject({ asks: true, note: true, progress: true })
  })

  it('reads every field and drops what it cannot read', () => {
    const s = parseViewBoardState({
      viewMode: 'map',
      map: { groupBy: 'project', showEmptyColumns: false },
      board: { groupBy: 'none' },
      list: { groupBy: 'orchestrator', sortBy: 'title' },
      priority: 2,
      dueDateRange: 'week',
      tagIds: ['t1', 7],
      projectIds: ['p1', ''],
      cardProperties: { note: false, orchestrator: false, tags: 'yes' }
    })
    expect(s.viewMode).toBe('map')
    expect(s.map).toMatchObject({ groupBy: 'project', showEmptyColumns: false })
    // A board cannot go ungrouped: its default.
    expect(s.board.groupBy).toBe('status')
    expect(s.list).toMatchObject({ groupBy: 'orchestrator', sortBy: 'title' })
    expect(s.priority).toBe(2)
    expect(s.dueDateRange).toBe('week')
    expect(s.tagIds).toEqual(['t1'])
    expect(s.projectIds).toEqual(['p1'])
    expect(s.cardProperties).toMatchObject({ note: false, orchestrator: false, tags: true })
    expect(parseViewBoardState({ viewMode: 'wall', priority: 9 })).toMatchObject({
      viewMode: 'board',
      priority: null
    })
  })
})

describe('homeFilterOf', () => {
  it("the shown mode's config, Home's card properties only", () => {
    const f = homeFilterOf({
      ...defaultViewBoardState,
      viewMode: 'list',
      list: { ...defaultViewBoardState.list, groupBy: 'priority', sortBy: 'title' },
      priority: 1
    })
    expect(f.viewMode).toBe('list')
    expect(f.list).toMatchObject({ groupBy: 'priority', sortBy: 'title' })
    expect(f.priority).toBe(1)
    expect(f.cardProperties).toEqual(defaultCardProperties)
  })

  it("the board's own groupings are none to Home; by orchestrator shows sub-tasks", () => {
    const byOrch = homeFilterOf({
      ...defaultViewBoardState,
      viewMode: 'board',
      board: { ...defaultViewBoardState.board, groupBy: 'orchestrator' }
    })
    expect(byOrch.board).toMatchObject({ groupBy: 'none', showSubTasks: true })
    const map = homeFilterOf({ ...defaultViewBoardState, viewMode: 'map' })
    expect(map.viewMode).toBe('board')
    expect(map.board).toMatchObject({ groupBy: 'none', showSubTasks: true })
    const byProject = homeFilterOf({
      ...defaultViewBoardState,
      viewMode: 'list',
      list: { ...defaultViewBoardState.list, groupBy: 'project' }
    })
    expect(byProject.list).toMatchObject({ groupBy: 'none', showSubTasks: false })
  })
})
