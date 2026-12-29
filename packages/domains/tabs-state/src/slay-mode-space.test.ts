/**
 * A space's own Slay Mode rules: Slay Mode follows the sidebar's blocks unless the space is
 * customized; then the space's conditions pick and its sort rules order, whatever its blocks show.
 */
import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import {
  DEFAULT_SLAY_MODE_SETTINGS,
  slayModeMayTake,
  slayModeQueue,
  slayModeTakes,
  sortRule,
  type SlayModeCondition,
  type SlayModeFacts,
  type WaitingTask
} from './slay-mode'
import { customizeSlayMode, followSidebar, ownSlayModeRules } from './slay-mode-space'
import {
  builtinSpace,
  copySpace,
  isSpaceEdited,
  newBlock,
  parseSpace,
  resetSpace,
  type Space,
  type SpaceBlock
} from './spaces'
import { condition } from './task-conditions'

const space = (...blocks: SpaceBlock[]): Space => ({
  id: 's',
  name: 'S',
  icon: 'sun',
  builtin: null,
  hidden: false,
  blocks
})

const waits = (id: string, over: Partial<Task> = {}, since = 0): WaitingTask<Task> => ({
  task: { id, project_id: 'p1', status: 'in_progress', priority: 3, ...over } as Task,
  reason: 'finished',
  since
})

const facts: SlayModeFacts = {
  now: 1_000,
  controlledIds: new Set(),
  openTabIds: new Set(),
  tagsOf: () => [],
  spaceTaskIds: null,
  emptyProjectTakesNone: true
}

const inProgress: SlayModeCondition = { field: 'status', op: 'is', values: ['in_progress'] }
const settings = DEFAULT_SLAY_MODE_SETTINGS
const tasksOf = (...projectIds: string[]): SpaceBlock =>
  newBlock('tasks', {
    config: { conditions: { op: 'and', items: [condition('project', 'is', projectIds)] } }
  })

describe("a space's own Slay Mode rules", () => {
  it('a space follows the sidebar until customized', () => {
    expect(ownSlayModeRules(space())).toBeNull()
    expect(ownSlayModeRules(null)).toBeNull()
  })

  it('customizing starts from the Slay Mode settings', () => {
    const rules = {
      conditions: { op: 'and' as const, items: [inProgress] },
      sorts: [sortRule('priority')]
    }
    expect(customizeSlayMode(space(newBlock('tasks')), rules)).toEqual({ custom: true, ...rules })
  })

  it("customizing keeps to the projects the space's blocks pick", () => {
    const own = customizeSlayMode(
      space(tasksOf('p1'), newBlock('projects', { config: { projects: ['p2'] } })),
      { ...settings, conditions: { op: 'and', items: [inProgress] } }
    )
    expect(own.conditions).toEqual({
      op: 'and',
      items: [{ field: 'project', op: 'is', values: ['p1', 'p2'] }, inProgress]
    })
  })

  it('no project condition when one block shows any project', () => {
    const own = customizeSlayMode(space(tasksOf('p1'), newBlock('tasks')), settings)
    expect(own.conditions.items).toEqual([])
  })

  it('"any of" settings stay together under the project condition', () => {
    const either = {
      op: 'or' as const,
      items: [inProgress, { field: 'pinned' as const, op: 'is' as const, values: [] }]
    }
    const own = customizeSlayMode(space(tasksOf('p1')), { ...settings, conditions: either })
    expect(own.conditions).toEqual({
      op: 'and',
      items: [{ field: 'project', op: 'is', values: ['p1'] }, either]
    })
  })

  it('back to the sidebar keeps the rules for the next time', () => {
    const own = { custom: true, conditions: { op: 'and' as const, items: [inProgress] }, sorts: [] }
    const off = { ...space(), slayMode: followSidebar(own) }
    expect(ownSlayModeRules(off)).toBeNull()
    expect(customizeSlayMode(off, settings)).toEqual(own)
  })

  it('only In progress: Review and Todo stay out, in the space’s own order', () => {
    const own = ownSlayModeRules({
      ...space(),
      slayMode: {
        custom: true,
        conditions: { op: 'and', items: [inProgress] },
        sorts: [sortRule('priority')]
      }
    })
    if (!own) throw new Error('customized')
    const queue = slayModeQueue(
      [
        waits('low', { priority: 4 }),
        waits('review', { status: 'review' }),
        waits('todo', { status: 'todo' }),
        waits('urgent', { priority: 1 })
      ],
      { ...own, leftOutTaskIds: [] },
      facts
    )
    expect(queue.map((w) => w.task.id)).toEqual(['urgent', 'low'])
  })

  it('a project condition left with no project (erased) takes nothing', () => {
    const rules = {
      conditions: {
        op: 'and' as const,
        items: [{ field: 'project' as const, op: 'is' as const, values: [] }]
      },
      leftOutTaskIds: []
    }
    expect(slayModeTakes(rules, waits('a'), facts)).toBe(false)
    // Slay Mode's own settings: an empty condition constrains nothing, as before.
    expect(slayModeTakes(rules, waits('a'), { ...facts, emptyProjectTakesNone: false })).toBe(true)
  })
})

describe('slayModeMayTake', () => {
  const task = waits('a').task
  const may = (...items: SlayModeCondition[]): boolean =>
    slayModeMayTake({ conditions: { op: 'and', items }, leftOutTaskIds: [] }, task, facts)

  it('a working task counts when it could be taken once it stops', () => {
    expect(may(inProgress)).toBe(true)
    expect(may({ field: 'status', op: 'is', values: ['review'] })).toBe(false)
    expect(may({ field: 'reason', op: 'is', values: ['asks'] })).toBe(true)
    expect(may({ field: 'waited', op: 'gte', values: ['30'] })).toBe(true)
    expect(may({ field: 'waited', op: 'lt', values: ['30'] })).toBe(true)
  })
})

describe('saved spaces', () => {
  const custom = {
    custom: true,
    conditions: { op: 'and' as const, items: [inProgress] },
    sorts: [sortRule('priority')]
  }

  it('the rules survive a save, checked', () => {
    const saved = JSON.parse(JSON.stringify({ ...space(), slayMode: custom }))
    expect(parseSpace(saved)?.slayMode).toEqual(custom)
    saved.slayMode.conditions.items.push({ field: 'nope', op: 'is', values: [] })
    saved.slayMode.sorts.push({ field: 'nope' })
    expect(parseSpace(saved)?.slayMode).toEqual(custom)
  })

  it('a space saved without them has none', () => {
    expect(parseSpace(space())).not.toHaveProperty('slayMode')
    expect(parseSpace({ ...space(), slayMode: 'x' })).not.toHaveProperty('slayMode')
  })

  it('a customized built-in is edited, and resets; a copy keeps them', () => {
    const today = { ...builtinSpace('today'), slayMode: custom }
    expect(isSpaceEdited(today)).toBe(true)
    expect(isSpaceEdited({ ...today, slayMode: followSidebar(custom) })).toBe(false)
    expect(resetSpace(today)).not.toHaveProperty('slayMode')
    expect(copySpace(today, [today]).slayMode).toEqual(custom)
  })
})
