/**
 * Spaces: the built-ins, reading saved spaces, the migration from lenses (and from the
 * `tree*` settings of releases before lenses), and the tab store's space and block
 * actions.
 */
import { NO_PROJECT_FOLDERS } from './project-folders'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { _setTrpcClientSingleton } from '@slayzone/transport/client'
import {
  blocksEqual,
  blockTitle,
  builtinSpace,
  CLASSIC_SPACE_ID,
  defaultProjectsConfig,
  defaultSpaces,
  isSpaceEdited,
  loadSpaces,
  moveBlockTo,
  newBlock,
  parseSpaces,
  pickTaskListDisplay,
  primaryProjectsBlock,
  shownSpace,
  spaceFromLens,
  visibleSpaces,
  type ProjectsBlock,
  type Space,
  type SpaceBlock,
  type TasksBlock
} from './spaces.js'
import { builtinLens, parseLiveLensFields, liveSpec } from './legacy-lenses.js'
import { DEFAULT_TREE_DISPLAY, parseTreeDisplay, pickProjectsDisplay } from './tree-display.js'

const PROJECTS_DISPLAY = pickProjectsDisplay(DEFAULT_TREE_DISPLAY)
import {
  condition,
  emptyConditions,
  legacyTasksFilter,
  legacyTreeFilter
} from './task-conditions.js'
import { persistedViewState, useTabStore } from './useTabStore.js'

// `_loadState` arms the debounced view-state write; give it somewhere to go.
_setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)

const store = useTabStore
const spaceById = (id: string, spaces = store.getState().spaces): Space => {
  const space = spaces.find((s) => s.id === id)
  if (!space) throw new Error(`no space ${id}`)
  return space
}
const blockOf = <T extends SpaceBlock['type']>(space: Space, type: T, n = 0) =>
  space.blocks.filter((b) => b.type === type)[n] as Extract<SpaceBlock, { type: T }>
const load = (state: Record<string, unknown>) =>
  store.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '', ...state })

beforeEach(() => store.setState(store.getInitialState()))

describe('built-in spaces', () => {
  test('a new user gets Today, Projects, Views, Agents and Planning, in that order', () => {
    expect(defaultSpaces().map((s) => s.name)).toEqual([
      'Today',
      'Projects',
      'Views',
      'Agents',
      'Planning'
    ])
  })

  test('Today: what needs you, the views, then the projects tree', () => {
    const today = builtinSpace('today')
    expect(today.blocks.map((b) => b.type)).toEqual(['tasks', 'views', 'projects'])
    const needs = blockOf(today, 'tasks')
    expect(needs.config).toMatchObject({
      ...legacyTasksFilter({ show: 'needs', display: DEFAULT_TREE_DISPLAY }),
      limit: 5
    })
    // No reason chip on rows any more: no setting for it.
    expect(needs.config).not.toHaveProperty('reason')
    expect(blockTitle(needs)).toBe('Needs you')
    const projects = blockOf(today, 'projects')
    expect(projects.config).toMatchObject({ look: 'cards', projects: 'active' })
    expect(projects.config.display).toEqual(PROJECTS_DISPLAY)
    expect(projects.showTitle).toBe(false)
    // Views as a list with counts; the Views space shows them as cards.
    expect(blockOf(today, 'views').config).toEqual({
      viewIds: null,
      style: 'list',
      counts: true,
      card: true
    })
    expect(blockOf(builtinSpace('views'), 'views').config).toMatchObject({ style: 'cards' })
  })

  test('Agents lists running agents with their status line and every task by agent', () => {
    const agents = builtinSpace('agents')
    expect(agents.blocks.map((b) => blockTitle(b))).toEqual([
      'Needs you',
      'Running agents',
      'By agent'
    ])
    expect(blockOf(agents, 'tasks', 0).config).toMatchObject({ sort: 'waiting', limit: 3 })
    expect(blockOf(agents, 'tasks', 1).config.statusLine).toBe(true)
    expect(blockOf(agents, 'tasks', 2).config.groupBy).toBe('agent')
  })

  test('block ids are unique across the built-ins', () => {
    const ids = defaultSpaces().flatMap((s) => s.blocks.map((b) => b.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('edited means name, icon or blocks differ from how it ships; ids do not count', () => {
    const today = builtinSpace('today')
    expect(isSpaceEdited(today)).toBe(false)
    expect(
      isSpaceEdited({ ...today, blocks: today.blocks.map((b) => ({ ...b, id: 'x' + b.id })) })
    ).toBe(false)
    expect(isSpaceEdited({ ...today, name: 'Morning' })).toBe(true)
    expect(isSpaceEdited({ ...today, blocks: today.blocks.slice(1) })).toBe(true)
  })

  test('lists compare as sets: toggling a chip off and on again is no change', () => {
    const status = (values: string[]) => ({
      conditions: { op: 'and' as const, items: [condition('status', 'is', values)] }
    })
    const a = newBlock('tasks', { id: 'a', config: status(['todo', 'review']) })
    const b = newBlock('tasks', { id: 'b', config: status(['review', 'todo']) })
    expect(blocksEqual([a], [b])).toBe(true)
  })
})

describe('saved spaces', () => {
  test('round-trip through JSON unchanged', () => {
    const spaces = defaultSpaces()
    expect(parseSpaces(JSON.parse(JSON.stringify(spaces)))).toEqual(spaces)
  })

  test('malformed spaces and blocks are dropped; a block id used twice is re-issued', () => {
    const today = builtinSpace('today')
    const views = builtinSpace('views')
    const spaces = parseSpaces([
      today,
      today,
      { id: 3 },
      null,
      {
        ...views,
        blocks: [
          ...views.blocks,
          { id: 'today:views', type: 'views', config: {} },
          { type: 'nope' }
        ]
      }
    ])
    expect(spaces.map((s) => s.id)).toEqual(['today', 'views'])
    const ids = spaces.flatMap((s) => s.blocks.map((b) => b.id))
    expect(new Set(ids).size).toBe(ids.length)
    expect(spaceById('views', spaces).blocks).toHaveLength(2)
  })

  test('unknown values take their defaults', () => {
    const [space] = parseSpaces([
      {
        id: 's',
        name: '  ',
        icon: 'nope',
        blocks: [
          { id: 'b', type: 'tasks', config: { show: 'x', groupBy: 'y', limit: -4, sort: 'z' } },
          { id: 'c', type: 'projects', config: { look: 'huge', display: { treeGroupBy: 'none' } } }
        ]
      }
    ])
    expect(space).toMatchObject({ name: 'Space', icon: 'layers', hidden: false, builtin: null })
    const tasks = space.blocks[0] as TasksBlock
    expect(tasks.config).toMatchObject({
      ...legacyTasksFilter({ show: 'all', display: DEFAULT_TREE_DISPLAY }),
      groupBy: 'none',
      limit: 0
    })
    const projects = space.blocks[1] as ProjectsBlock
    expect(projects.config.look).toBe('cards')
    expect(projects.config.display.treeGroupBy).toBe('none')
    expect(projects.config.display.treeShowTags).toBe(DEFAULT_TREE_DISPLAY.treeShowTags)
  })

  test('at least one space stays visible', () => {
    const spaces = parseSpaces(defaultSpaces().map((s) => ({ ...s, hidden: true })))
    expect(spaces.filter((s) => !s.hidden).map((s) => s.id)).toEqual(['today'])
  })

  test('an erased project leaves a project filter narrowed, not widened to every project', () => {
    // Content erasure drops erased ids from arrays inside `viewState`.
    const spaces = parseSpaces([
      {
        id: 's',
        name: 'S',
        blocks: [{ id: 'b', type: 'tasks', config: { show: 'all', projects: [] } }]
      },
      {
        id: 't',
        name: 'T',
        blocks: [
          {
            id: 'c',
            type: 'tasks',
            config: { conditions: { op: 'and', items: [{ field: 'project', values: [] }] } }
          }
        ]
      }
    ])
    expect(JSON.stringify((spaces[0].blocks[0] as TasksBlock).config.conditions)).toContain(
      JSON.stringify(condition('project', 'is', []))
    )
    expect((spaces[1].blocks[0] as TasksBlock).config.conditions.items).toEqual([
      condition('project', 'is', [])
    ])
  })

  test('the saved active space and switcher are kept; unknown ones fall back', () => {
    const spaces = defaultSpaces()
    expect(loadSpaces({ spaces, activeSpaceId: 'agents', spaceSwitcher: 'bottom' })).toMatchObject({
      activeSpaceId: 'agents',
      spaceSwitcher: 'bottom'
    })
    expect(loadSpaces({ spaces, activeSpaceId: 'gone', spaceSwitcher: 'side' })).toMatchObject({
      activeSpaceId: 'today',
      spaceSwitcher: 'top'
    })
  })
})

describe('migration from lenses', () => {
  test('a new user (nothing saved): the default spaces, switcher at the top', () => {
    const loaded = loadSpaces({})
    expect(loaded.spaces).toEqual(defaultSpaces())
    expect(loaded).toMatchObject({ activeSpaceId: 'today', spaceSwitcher: 'top' })
  })

  test('before lenses: the tree settings become Today, the other built-in lenses come along', () => {
    const loaded = loadSpaces({
      treeStatusFilter: ['todo', 'review'],
      treeShowTags: true,
      treeGroupBy: 'priority',
      treeShowAllProjects: true
    })
    expect(loaded.spaces.map((s) => s.name)).toEqual([
      'Today',
      'Agent status',
      'Task status',
      'Recent',
      'Accordion'
    ])
    // The lens button sat in the footer: the switcher stays there.
    expect(loaded).toMatchObject({ activeSpaceId: 'today', spaceSwitcher: 'footer' })
    const today = spaceById('today', loaded.spaces)
    expect(today.builtin).toBe('today')
    expect(today.blocks.map((b) => b.type)).toEqual(['views', 'projects'])
    const projects = blockOf(today, 'projects').config
    expect(projects.projects).toBe('all')
    expect(projects.conditions.items[0]).toEqual({
      op: 'and',
      items: [condition('status', 'is', ['todo', 'review']), condition('temporary', 'not')]
    })
    expect(projects.display.treeShowTags).toBe(true)
    expect(projects.display.treeGroupBy).toBe('priority')
  })

  test('legacy keys from releases before that are read too', () => {
    const d = parseTreeDisplay({ treeSubtaskMode: 'all', treeHideInactive: true })
    expect(d).toMatchObject({
      treeShowSubtasks: true,
      treeShowAllSubtasks: true,
      treeShowOnlyActive: true
    })
    const today = spaceById('today', loadSpaces({ treeSubtaskMode: 'hide' }).spaces)
    expect(blockOf(today, 'projects').config.subtasks).toBe('none')
  })

  test('each lens keeps its id, name, order and whether it is hidden', () => {
    const mine = {
      ...builtinLens('today'),
      id: 'lens-1',
      name: 'Mine',
      builtin: null,
      icon: 'lens',
      hidden: true
    }
    const loaded = loadSpaces({
      lenses: [mine, builtinLens('recent'), builtinLens('today')],
      activeLensId: 'recent'
    })
    expect(loaded.spaces.map((s) => [s.id, s.name, s.hidden])).toEqual([
      ['lens-1', 'Mine', true],
      ['recent', 'Recent', false],
      ['today', 'Today', false],
      // Built-in lenses missing from the saved list came along on load, as before.
      ['agent-status', 'Agent status', false],
      ['task-status', 'Task status', false],
      ['accordion', 'Accordion', false]
    ])
    expect(spaceById('lens-1', loaded.spaces)).toMatchObject({ icon: 'layers', builtin: null })
    expect(loaded.activeSpaceId).toBe('recent')
  })

  test('a project lens: the tree with its look, projects and every display setting', () => {
    const lens = builtinLens('accordion')
    lens.spec.display.treeCrossOutDone = true
    const space = spaceFromLens(lens)
    expect(space.blocks.map((b) => b.type)).toEqual(['projects'])
    const config = blockOf(space, 'projects').config
    // The accordion look is gone: its space shows cards.
    expect(config).toMatchObject({ look: 'cards', projects: 'all' })
    expect(config.display).toEqual(pickProjectsDisplay(lens.spec.display))
    expect(config).toMatchObject(legacyTreeFilter(lens.spec.display))
  })

  test('agent / status / recent lenses: one Tasks block with that grouping and the same filters', () => {
    for (const [id, group] of [
      ['agent-status', 'agent'],
      ['task-status', 'status'],
      ['recent', 'recent']
    ] as const) {
      const lens = builtinLens(id)
      const space = spaceFromLens(lens)
      expect(space.blocks).toHaveLength(1)
      const block = blockOf(space, 'tasks')
      expect(block.showTitle).toBe(false)
      const d = lens.spec.display
      expect(block.config).toMatchObject({
        groupBy: group,
        ...legacyTasksFilter({
          show: 'all',
          projects: 'all',
          status: d.treeStatusFilter,
          priority: d.treePriorityFilter,
          sort: d.treeOrderBy,
          sortDir: d.treeOrderDir,
          display: d
        })
      })
    }
    expect(blockOf(spaceFromLens(builtinLens('recent')), 'tasks').config.sort).toBe(
      'last_interaction'
    )
  })

  test('"Needs you" on: a Needs you Tasks block on top, every project, rows as the lens drew them', () => {
    const lens = builtinLens('task-status')
    lens.spec.needsYou = true
    lens.spec.display.treeShowTags = true
    const space = spaceFromLens(lens)
    expect(space.blocks.map((b) => blockTitle(b))).toEqual(['Needs you', 'By status'])
    const needs = blockOf(space, 'tasks')
    expect(needs.config).toMatchObject({
      ...legacyTasksFilter({ show: 'needs', display: lens.spec.display }),
      limit: 0
    })
    expect(needs).toMatchObject({ showTitle: true, collapsible: true, hideWhenEmpty: true })
    expect(needs.config.display.treeShowTags).toBe(true)
  })

  test('a cross-project lens with no status picked kept only active tasks: it still does', () => {
    const lens = builtinLens('agent-status')
    lens.spec.display.treeStatusFilter = []
    const config = blockOf(spaceFromLens(lens), 'tasks').config
    expect(config.conditions).toEqual(
      legacyTasksFilter({
        show: 'all',
        priority: lens.spec.display.treePriorityFilter,
        display: { ...lens.spec.display, treeShowOnlyActive: true }
      }).conditions
    )
    // Only what always showed: no filter branch.
    expect(config.conditions.items).toHaveLength(3)
    expect(JSON.stringify(config.conditions)).not.toContain('"done"')
  })

  test('the active lens takes the live settings, unsaved edits included', () => {
    const live = parseLiveLensFields({
      treeLensGroup: 'agent',
      treeShowAllProjects: true,
      treeNeedsYou: true,
      treeStatusFilter: ['todo']
    })
    const loaded = loadSpaces({
      ...live,
      lenses: [builtinLens('today'), builtinLens('recent')],
      activeLensId: 'today'
    })
    const today = spaceById('today', loaded.spaces)
    expect(today.blocks.map((b) => b.type)).toEqual(['tasks', 'views', 'tasks'])
    expect(blockOf(today, 'tasks', 1).config).toMatchObject({ groupBy: 'agent' })
    expect(JSON.stringify(blockOf(today, 'tasks', 1).config.conditions)).toContain(
      JSON.stringify(condition('status', 'is', ['todo']))
    )
    // The other lenses as they were saved.
    expect(spaceById('recent', loaded.spaces)).toEqual(spaceFromLens(builtinLens('recent')))
    expect(liveSpec(live).group).toBe('agent')
  })

  test('the store migrates on load and saves spaces, never lenses or tree settings', () => {
    load({
      treeStatusFilter: ['todo'],
      treeShowTags: true,
      lenses: [builtinLens('today')],
      activeLensId: 'today'
    })
    const s = store.getState()
    expect(s.activeSpaceId).toBe('today')
    expect(JSON.stringify(blockOf(spaceById('today'), 'projects').config.conditions)).toContain(
      JSON.stringify(condition('status', 'is', ['todo']))
    )
    const saved = persistedViewState(s) as Record<string, unknown>
    expect(saved.spaces).toBe(s.spaces)
    expect(saved).toMatchObject({ activeSpaceId: 'today', spaceSwitcher: 'footer' })
    for (const key of Object.keys(saved)) {
      expect(key).not.toMatch(/lens/i)
      if (key.startsWith('tree')) expect(['treeOpenProjects', 'treeGroupsCollapsed']).toContain(key)
    }
  })

  test('saved spaces win over leftover lens keys, and survive a reload as they were', () => {
    load({})
    store.getState().applySpace('agents')
    store.getState().setSpaceSwitcher('bottom')
    const saved = JSON.parse(JSON.stringify(persistedViewState(store.getState())))
    store.setState(store.getInitialState())
    load({ ...saved, lenses: [builtinLens('recent')], activeLensId: 'recent', treeShowTags: true })
    expect(store.getState().spaces).toEqual(defaultSpaces())
    expect(store.getState()).toMatchObject({ activeSpaceId: 'agents', spaceSwitcher: 'bottom' })
  })
})

describe('store: spaces', () => {
  beforeEach(() => load({ spacesEnabled: true }))

  test('applySpaceAt counts visible spaces only', () => {
    store.getState().setSpaceHidden('projects', true)
    store.getState().applySpaceAt(1)
    expect(store.getState().activeSpaceId).toBe('views')
    store.getState().applySpaceAt(42)
    expect(store.getState().activeSpaceId).toBe('views')
  })

  test('at least one space stays visible, and the last one cannot be deleted', () => {
    for (const s of defaultSpaces()) store.getState().setSpaceHidden(s.id, true)
    expect(store.getState().spaces.filter((s) => !s.hidden)).toHaveLength(1)
    for (const s of defaultSpaces()) store.getState().deleteSpace(s.id)
    expect(store.getState().spaces).toHaveLength(1)
  })

  test('deleting the shown space shows the first visible one', () => {
    store.getState().applySpace('agents')
    store.getState().deleteSpace('agents')
    expect(store.getState().activeSpaceId).toBe('today')
    expect(store.getState().spaces.some((s) => s.id === 'agents')).toBe(false)
  })

  test('create and duplicate: shown at once; a duplicate sits after its source with fresh ids', () => {
    const created = store.getState().createSpace()
    expect(spaceById(created)).toMatchObject({ name: 'New space', builtin: null })
    expect(store.getState().activeSpaceId).toBe(created)

    const copy = store.getState().duplicateSpace('today')
    const ids = store.getState().spaces.map((s) => s.id)
    expect(ids.indexOf(copy)).toBe(ids.indexOf('today') + 1)
    expect(spaceById(copy).name).toBe('Today copy')
    const copyBlockIds = spaceById(copy).blocks.map((b) => b.id)
    expect(copyBlockIds.some((id) => spaceById('today').blocks.some((b) => b.id === id))).toBe(
      false
    )
    expect(blocksEqual(spaceById(copy).blocks, spaceById('today').blocks)).toBe(true)
  })

  test('rename ignores blank names; reset puts a built-in back', () => {
    store.getState().renameSpace('today', '  Morning ')
    store.getState().renameSpace('today', '  ')
    expect(spaceById('today').name).toBe('Morning')
    store.getState().removeBlock('today', 'today:views')
    expect(isSpaceEdited(spaceById('today'))).toBe(true)
    store.getState().resetSpaceToDefault('today')
    expect(spaceById('today')).toEqual(builtinSpace('today'))
  })

  test('move reorders; setSpaces keeps the shown space when it still exists', () => {
    store.getState().moveSpace('planning', 0)
    expect(store.getState().spaces[0].id).toBe('planning')
    store.getState().applySpace('views')
    store.getState().setSpaces(defaultSpaces().filter((s) => s.id !== 'views'))
    expect(store.getState().activeSpaceId).toBe('today')
  })
})

describe('store: blocks', () => {
  beforeEach(() => load({ spacesEnabled: true }))

  test('add appends (or inserts) a block with its defaults', () => {
    const id = store.getState().addBlock('views', 'heading', 0)
    expect(spaceById('views').blocks[0]).toMatchObject({
      id,
      type: 'heading',
      config: { text: 'Section' }
    })
    expect(store.getState().addBlock('gone', 'divider')).toBeNull()
  })

  test('update merges config, and a display one level deeper', () => {
    store.getState().updateBlock('today', 'today:projects', {
      collapsed: true,
      config: { look: 'dense', display: { treeShowTags: true } }
    })
    const block = blockOf(spaceById('today'), 'projects')
    expect(block.collapsed).toBe(true)
    expect(block.config.look).toBe('dense')
    expect(block.config.display.treeShowTags).toBe(true)
    expect(block.config.conditions).toEqual(defaultProjectsConfig().conditions)
  })

  test('move within a space and across spaces', () => {
    store.getState().moveBlock('today:projects', 'today', 0)
    expect(spaceById('today').blocks.map((b) => b.id)).toEqual([
      'today:projects',
      'today:needs',
      'today:views'
    ])
    // Down: the index counts the block in its old place.
    store.getState().moveBlock('today:projects', 'today', 3)
    expect(spaceById('today').blocks.at(-1)?.id).toBe('today:projects')
    store.getState().moveBlock('today:views', 'agents', 1)
    expect(spaceById('today').blocks.map((b) => b.id)).toEqual(['today:needs', 'today:projects'])
    expect(spaceById('agents').blocks[1].id).toBe('today:views')
    expect(moveBlockTo(store.getState().spaces, 'nope', 'today', 0)).toEqual(
      store.getState().spaces
    )
  })

  test('duplicate sits after its source; remove drops it', () => {
    const copy = store.getState().duplicateBlock('agents', 'agents:running')
    const ids = spaceById('agents').blocks.map((b) => b.id)
    expect(ids.indexOf(copy as string)).toBe(ids.indexOf('agents:running') + 1)
    store.getState().removeBlock('agents', copy as string)
    expect(spaceById('agents').blocks.map((b) => b.id)).toEqual(ids.filter((id) => id !== copy))
  })

  test("updateActiveProjectsBlock edits the shown space's first Projects block, or nothing", () => {
    store
      .getState()
      .updateActiveProjectsBlock({ projects: 'all', display: { treeGroupBy: 'none' } })
    const config = primaryProjectsBlock(spaceById('today'))?.config
    expect(config?.projects).toBe('all')
    expect(config?.display.treeGroupBy).toBe('none')
    store.getState().applySpace('views')
    const before = store.getState().spaces
    store.getState().updateActiveProjectsBlock({ projects: 'active' })
    expect(store.getState().spaces).toEqual(before)
  })
})

describe('reading saved blocks: anything unreadable takes its default', () => {
  const block = (raw: Record<string, unknown>) =>
    parseSpaces([{ id: 's', name: 'S', blocks: [raw] }])[0].blocks[0]

  test('a Tasks block: the row time as saved; else on where it showed before (waiting on you)', () => {
    const cfg = (config: Record<string, unknown>) =>
      (block({ id: 'b', type: 'tasks', config }) as TasksBlock).config.time
    expect(cfg({ time: true })).toBe(true)
    expect(cfg({ time: false, show: 'needs' })).toBe(false)
    // Saved before it applied to every row: as it showed.
    expect(cfg({ show: 'needs' })).toBe(true)
    expect(cfg({ show: 'all', groupBy: 'agent', sort: 'manual' })).toBe(true)
    expect(cfg({ show: 'all', groupBy: 'agent', sort: 'title' })).toBe(false)
    expect(cfg({ show: 'all', groupBy: 'status' })).toBe(false)
    expect(cfg({ show: 'needs', waitingTime: false })).toBe(false)
    expect(cfg({ show: 'all', groupBy: 'status', waitingTime: true })).toBe(false)
    // Nothing saved: the default.
    expect(cfg({})).toBe(true)
    // A new block shows it.
    expect(newBlock('tasks').config.time).toBe(true)
  })

  test('a Tasks block: bad entries dropped, the limit rounded into 0–999, flags only when true', () => {
    const tasks = block({
      id: 'b',
      type: 'tasks',
      config: {
        show: 'running',
        status: ['todo', 3, null, 'review'],
        priority: [0, 1, '2', 5, 6],
        tagIds: ['t1', {}, 't2'],
        projects: ['p1', 7, 'p2'],
        groupBy: 'agent',
        sort: 'due_date',
        sortDir: 'sideways',
        arrivals: 'sideways',
        limit: 2.6,
        statusLine: 'yes',
        time: 'no',
        reason: 1,
        nestSubtasks: 'yes',
        display: { treeShowTags: true, treeGroupBy: 'none', treeStatusFilter: ['x'] }
      }
    }) as TasksBlock
    expect(tasks.config).toEqual({
      conditions: {
        op: 'and',
        items: [
          condition('agent', 'is', ['running']),
          condition('status', 'is', ['todo', 'review']),
          condition('priority', 'is', ['1', '5']),
          condition('tags', 'is', ['t1', 't2']),
          condition('project', 'is', ['p1', 'p2'])
        ]
      },
      subtasks: 'matching',
      groupBy: 'agent',
      sort: 'due_date',
      sortDir: 'asc',
      // Unknown: the default (arrivals on top).
      arrivals: 'top',
      limit: 3,
      statusLine: false,
      // Unknown: as it showed before (only waiting on you).
      time: false,
      nestSubtasks: false,
      groupOrder: {},
      // Only the settings a flat list uses; the tree's grouping and filters are not its.
      // Saved before separate groups applied to every grouping: off under `agent`.
      display: {
        ...pickTaskListDisplay(DEFAULT_TREE_DISPLAY),
        treeShowTags: true,
        treeGroupPinned: false,
        treeGroupTemporary: false,
        treeGroupBlocked: false
      }
    })
    const limit = (v: unknown) =>
      (block({ id: 'b', type: 'tasks', config: { limit: v } }) as TasksBlock).config.limit
    expect([5000, -3, Number.NaN, Infinity, '5', null].map(limit)).toEqual([999, 0, 0, 0, 0, 0])
  })

  test('a Tasks block: sub-tasks nested under their parent only when saved on', () => {
    const nest = (config: Record<string, unknown>) =>
      (block({ id: 'b', type: 'tasks', config }) as TasksBlock).config.nestSubtasks
    expect(nest({ nestSubtasks: true })).toBe(true)
    expect(nest({ nestSubtasks: false })).toBe(false)
    // Saved before the setting: flat, as it showed.
    expect(nest({ show: 'needs' })).toBe(false)
    expect(newBlock('tasks').config.nestSubtasks).toBe(false)
  })

  test("a Tasks block's group order: per grouping, known groupings only, strings only, each once", () => {
    const order = (v: unknown) =>
      (block({ id: 'b', type: 'tasks', config: { groupOrder: v } }) as TasksBlock).config.groupOrder
    expect(
      order({ agent: ['running', 'needs-you', 3, 'running'], status: 'todo', bogus: ['x'] })
    ).toEqual({ agent: ['running', 'needs-you'] })
    expect(order('agent')).toEqual({})
    expect(order(undefined)).toEqual({})
  })

  test('separate groups saved before they applied to every grouping stay as the block showed them', () => {
    const flags = { treeGroupPinned: true, treeGroupTemporary: true, treeGroupBlocked: true }
    const display = (config: Record<string, unknown>) => {
      const d = (block({ id: 'b', type: 'tasks', config }) as TasksBlock).config.display
      return [d.treeGroupPinned, d.treeGroupTemporary, d.treeGroupBlocked]
    }
    // Inert under these groupings until now: off, so the block looks as it did.
    for (const groupBy of ['none', 'agent', 'project', 'recent'])
      expect(display({ groupBy, display: flags })).toEqual([false, false, false])
    // Status and priority always split them: kept.
    for (const groupBy of ['status', 'priority'])
      expect(display({ groupBy, display: flags })).toEqual([true, true, true])
    // Saved since (a group order is always saved): the user's choice, kept.
    expect(display({ groupBy: 'agent', display: flags, groupOrder: {} })).toEqual([
      true,
      true,
      true
    ])
  })

  test('built-ins saved before separate groups applied to every grouping are not edited', () => {
    // As the earlier release saved them: no group order, every block on the tree's defaults.
    const old = (id: 'agents' | 'planning' | 'today') => {
      const space = JSON.parse(JSON.stringify(builtinSpace(id)))
      for (const b of space.blocks) {
        if (b.type !== 'tasks') continue
        delete b.config.groupOrder
        Object.assign(b.config.display, { treeGroupPinned: true, treeGroupTemporary: true })
      }
      return space
    }
    for (const id of ['agents', 'planning', 'today'] as const)
      expect(isSpaceEdited(parseSpaces([old(id)])[0])).toBe(false)
  })

  test('a new Tasks block splits no groups off; the built-ins look as they did', () => {
    const d = newBlock('tasks').config.display
    expect([d.treeGroupPinned, d.treeGroupTemporary, d.treeGroupBlocked]).toEqual([
      false,
      false,
      false
    ])
    const upNext = builtinSpace('planning').blocks.find((b) => b.id === 'planning:up-next')
    if (upNext?.type !== 'tasks') throw new Error('no Up next block')
    expect(upNext.config.display.treeGroupPinned).toBe(true)
    expect(upNext.config.display.treeGroupTemporary).toBe(true)
  })

  test('a Tasks block keeps whole priorities 1–5, each once: hand-edited fractions are dropped', () => {
    const priority = (v: unknown) =>
      JSON.stringify(
        (block({ id: 'b', type: 'tasks', config: { show: 'running', priority: v } }) as TasksBlock)
          .config.conditions.items[1] ?? null
      )
    expect(priority([2.5, 3, 1.0, 3, '4', 4.0000001, Number.NaN, 5])).toBe(
      JSON.stringify(condition('priority', 'is', ['3', '1', '5']))
    )
    expect(priority([1.5])).toBe('null')
    expect(priority('2')).toBe('null')
  })

  test("a Views block's style, counts and card: unknown values fall back, an old block takes its built-in's style", () => {
    const views = (id: string, config: Record<string, unknown>) =>
      parseSpaces([{ id: 's', name: 'S', blocks: [{ id, type: 'views', config }] }])[0].blocks[0]
        .config
    expect(views('b', { style: 'chips', counts: false })).toEqual({
      viewIds: null,
      style: 'chips',
      counts: false,
      card: true
    })
    expect(views('b', { style: 'tiles', counts: 'no', card: 'yes' })).toEqual({
      viewIds: null,
      style: 'list',
      counts: true,
      card: true
    })
    // The card frame: off stays off.
    expect(views('b', { card: false })).toMatchObject({ card: false })
    // Saved before styles existed: the Views space's block is the cards it ships with,
    // Today's the list it ships with.
    expect(views('views:views', {})).toMatchObject({ style: 'cards' })
    expect(views('today:views', {})).toMatchObject({ style: 'list' })
    expect(views('views:views', { style: 'list' })).toMatchObject({ style: 'list' })
  })

  test("a Reviews block's config: defaults, unknown values fall back, the limit clamped into 1–50", () => {
    const reviews = (config: Record<string, unknown>) =>
      parseSpaces([{ id: 's', name: 'S', blocks: [{ id: 'b', type: 'reviews', config }] }])[0]
        .blocks[0]
    const fresh = reviews({})
    expect(fresh.config).toEqual({ style: 'list', show: 'needs', projectIds: null, limit: 5 })
    expect(blockTitle(fresh)).toBe('Reviews')
    expect(fresh).toMatchObject({ showTitle: true, hideWhenEmpty: true })
    expect(newBlock('reviews').config).toEqual(fresh.config)
    expect(
      reviews({ style: 'row', show: 'all', projectIds: ['p1', 2, 'p2'], limit: 9.6 }).config
    ).toEqual({ style: 'row', show: 'all', projectIds: ['p1', 'p2'], limit: 10 })
    expect(reviews({ style: 'cards', show: 'mine', projectIds: 'p1', limit: 'x' }).config).toEqual({
      style: 'list',
      show: 'needs',
      projectIds: null,
      limit: 5
    })
    expect(reviews({ limit: 0 }).config).toMatchObject({ limit: 1 })
    expect(reviews({ limit: 400 }).config).toMatchObject({ limit: 50 })
    // An empty project list stays a list (nothing passes), unlike null (every PR).
    expect(reviews({ projectIds: [] }).config).toMatchObject({ projectIds: [] })
  })

  test("a Tasks block's projects: a list stays a list (even empty), 'active' stays, anything else is every project", () => {
    const projects = (v: unknown) =>
      (block({ id: 'b', type: 'tasks', config: { show: 'pinned', projects: v } }) as TasksBlock)
        .config.conditions.items[1] ?? null
    expect(projects([])).toEqual(condition('project', 'is', []))
    expect(projects([null, 4])).toEqual(condition('project', 'is', []))
    expect(projects('active')).toEqual(condition('project', 'is', ['@active']))
    for (const v of [undefined, 'all', 'p1', 42, {}]) expect(projects(v)).toBeNull()
  })

  test("a Projects block's projects: a list stays a list (even empty), 'all' stays, anything else is active & starred", () => {
    const projects = (v: unknown) =>
      (block({ id: 'b', type: 'projects', config: { projects: v } }) as ProjectsBlock).config
        .projects
    expect(projects(['p1', 7, 'p2'])).toEqual(['p1', 'p2'])
    expect(projects([])).toEqual([])
    expect(projects('all')).toBe('all')
    for (const v of [undefined, 'active', 'p1', 42, {}]) expect(projects(v)).toBe('active')
  })

  test('Projects, Views, Heading and Divider blocks', () => {
    expect(
      block({ id: 'b', type: 'projects', config: { look: 'dense', projects: 'some' } })
    ).toMatchObject({
      config: { ...defaultProjectsConfig(), look: 'dense' }
    })
    // Conditions saved: read as saved; a malformed sub-tasks takes the matching ones.
    expect(
      block({
        id: 'b',
        type: 'projects',
        config: { conditions: { op: 'or', items: [condition('open')] }, subtasks: 'some' }
      }).config
    ).toMatchObject({ conditions: { op: 'or', items: [condition('open')] }, subtasks: 'matching' })
    expect(block({ id: 'b', type: 'projects', config: { projects: 'all' } }).config).toMatchObject({
      projects: 'all'
    })
    // Views: a list picks views (an empty one none), anything else shows every view.
    expect(block({ id: 'b', type: 'views', config: { viewIds: ['v1', 2] } }).config).toEqual({
      viewIds: ['v1'],
      style: 'list',
      counts: true,
      card: true
    })
    expect(block({ id: 'b', type: 'views', config: { viewIds: [] } }).config).toEqual({
      viewIds: [],
      style: 'list',
      counts: true,
      card: true
    })
    expect(block({ id: 'b', type: 'views', config: { viewIds: 'v1' } }).config).toEqual({
      viewIds: null,
      style: 'list',
      counts: true,
      card: true
    })
    expect(block({ id: 'b', type: 'heading', config: { text: 5 } }).config).toEqual({
      text: 'Section'
    })
    expect(block({ id: 'b', type: 'heading', config: { text: '' } }).config).toEqual({ text: '' })
    expect(block({ id: 'b', type: 'divider', config: { junk: true } }).config).toEqual({})
    expect(block({ id: 'b', type: 'tasks', config: 'nope' }).config).toEqual(
      newBlock('tasks').config
    )
  })

  test('the title row and folding: missing or unreadable values take the block type’s default', () => {
    const defaults = (type: SpaceBlock['type']) => {
      const b = block({ id: 'b', type, title: '   ', showTitle: 'x', collapsed: 'yes' })
      return [b.title, b.showTitle, b.collapsible, b.collapsed, b.hideWhenEmpty]
    }
    expect(defaults('tasks')).toEqual([null, true, true, false, true])
    expect(defaults('projects')).toEqual([null, false, true, false, true])
    // Views keeps its title row (＋ New view) and stays when empty.
    expect(defaults('views')).toEqual([null, true, true, false, false])
    expect(defaults('heading')).toEqual([null, false, true, false, true])
    expect(defaults('divider')).toEqual([null, false, true, false, true])
    const set = block({
      id: 'b',
      type: 'views',
      title: 'Mine',
      showTitle: false,
      collapsible: false,
      collapsed: true,
      hideWhenEmpty: true
    })
    expect([set.title, set.showTitle, set.collapsible, set.collapsed, set.hideWhenEmpty]).toEqual([
      'Mine',
      false,
      false,
      true,
      true
    ])
  })

  test('a block without an id or with an unknown type is dropped; the space stays', () => {
    const [space] = parseSpaces([
      {
        id: 's',
        name: 'S',
        blocks: [
          { type: 'tasks' },
          { id: '', type: 'tasks' },
          { id: 'b', type: 'chart' },
          null,
          { id: 'ok', type: 'divider' }
        ]
      }
    ])
    expect(space.blocks.map((b) => b.id)).toEqual(['ok'])
    expect(parseSpaces([{ id: 's', blocks: 'nope' }])[0].blocks).toEqual([])
  })

  test('a built-in keeps its built-in name and icon when the saved ones are unreadable', () => {
    const [agents, other] = parseSpaces([
      { id: 'mine', builtin: 'agents', name: ' ', icon: 'nope', blocks: [] },
      { id: 'x', builtin: 'nope', name: ' Spaced ', hidden: 'yes', blocks: [] }
    ])
    expect(agents).toMatchObject({ name: 'Agents', icon: 'bot', builtin: 'agents' })
    expect(other).toMatchObject({ name: 'Spaced', icon: 'layers', builtin: null, hidden: false })
    expect(parseSpaces('nope')).toEqual(defaultSpaces())
  })

  test('a space with every kind of block, set away from its defaults, reads back unchanged', () => {
    const spaces: Space[] = [
      {
        id: 'space-1',
        name: 'Mine',
        icon: 'star',
        builtin: null,
        hidden: true,
        blocks: [
          newBlock('tasks', {
            id: 't',
            title: 'Bugs',
            collapsed: true,
            hideWhenEmpty: false,
            config: {
              conditions: {
                op: 'or',
                items: [
                  condition('open'),
                  {
                    op: 'and',
                    items: [
                      condition('status', 'not', ['todo']),
                      condition('priority', 'is', ['1', '2']),
                      condition('tags', 'is', ['tag-1']),
                      condition('project', 'is', ['p1'])
                    ]
                  }
                ]
              },
              subtasks: 'undone',
              groupBy: 'priority',
              sort: 'title',
              sortDir: 'desc',
              limit: 12,
              statusLine: true,
              display: { ...pickTaskListDisplay(DEFAULT_TREE_DISPLAY), treeShowTags: true }
            }
          }),
          newBlock('projects', {
            id: 'p',
            showTitle: true,
            title: 'Code',
            config: {
              look: 'flat',
              projects: 'all',
              conditions: { op: 'and', items: [condition('pinned', 'not')] },
              subtasks: 'all',
              display: { ...PROJECTS_DISPLAY, treeGroupBy: 'none', treeOrderDir: 'desc' }
            }
          }),
          newBlock('views', { id: 'v', collapsible: false, config: { viewIds: ['v1'] } }),
          newBlock('heading', { id: 'h', config: { text: 'Later' } }),
          newBlock('divider', { id: 'd' })
        ]
      },
      builtinSpace('today')
    ]
    expect(parseSpaces(JSON.parse(JSON.stringify(spaces)))).toEqual(spaces)
  })

  test('a saved Projects block with the removed accordion look shows cards', () => {
    const [space] = parseSpaces([
      {
        id: 's',
        name: 'S',
        blocks: [{ id: 'p', type: 'projects', config: { look: 'accordion', projects: 'all' } }]
      }
    ])
    expect(blockOf(space, 'projects').config).toMatchObject({ look: 'cards', projects: 'all' })
  })
})

describe('store: every space action', () => {
  beforeEach(() => load({ spacesEnabled: true }))

  test('create: "New space", then "New space 2"; a given name is trimmed; it starts with a heading', () => {
    const a = store.getState().createSpace()
    const b = store.getState().createSpace('  ')
    const c = store.getState().createSpace('  Bugs ')
    expect([a, b, c].map((id) => spaceById(id).name)).toEqual(['New space', 'New space 2', 'Bugs'])
    expect(spaceById(c).blocks).toMatchObject([{ type: 'heading', config: { text: 'Start here' } }])
    expect(
      store
        .getState()
        .spaces.slice(-3)
        .map((s) => s.id)
    ).toEqual([a, b, c])
  })

  test('duplicate: a visible, non-built-in copy, independent of its source', () => {
    store.getState().setSpaceHidden('agents', true)
    const copy = store.getState().duplicateSpace('agents')
    expect(spaceById(copy)).toMatchObject({ name: 'Agents copy', builtin: null, hidden: false })
    expect(isSpaceEdited(spaceById(copy))).toBe(false)
    const copied = spaceById(copy).blocks[0]
    store.getState().updateBlock(copy, copied.id, { config: { limit: 9 } })
    expect(blockOf(spaceById('agents'), 'tasks').config.limit).toBe(3)
    expect(store.getState().duplicateSpace('agents')).not.toBe(copy)
    expect(spaceById(store.getState().activeSpaceId).name).toBe('Agents copy 2')
    // Unknown: nothing changes.
    const before = store.getState().spaces
    store.getState().duplicateSpace('gone')
    expect(store.getState().spaces).toBe(before)
  })

  test('delete: unknown is nothing; deleting the only visible space shows the next one', () => {
    const before = store.getState().spaces
    store.getState().deleteSpace('gone')
    expect(store.getState().spaces).toBe(before)
    for (const id of ['projects', 'views', 'agents', 'planning'])
      store.getState().setSpaceHidden(id, true)
    store.getState().deleteSpace('today')
    expect(store.getState().spaces.map((s) => [s.id, s.hidden])).toEqual([
      ['projects', false],
      ['views', true],
      ['agents', true],
      ['planning', true]
    ])
    expect(store.getState().activeSpaceId).toBe('projects')
  })

  test('deleting another space keeps the shown one', () => {
    store.getState().applySpace('agents')
    store.getState().deleteSpace('today')
    expect(store.getState().activeSpaceId).toBe('agents')
  })

  test('icon, hide and show again; a hidden space can still be shown by id', () => {
    store.getState().setSpaceIcon('views', 'star')
    expect(spaceById('views').icon).toBe('star')
    store.getState().setSpaceHidden('views', true)
    store.getState().setSpaceHidden('views', false)
    expect(spaceById('views').hidden).toBe(false)
    store.getState().setSpaceHidden('agents', true)
    store.getState().applySpace('agents')
    expect(store.getState().activeSpaceId).toBe('agents')
  })

  test('apply: an unknown id or index changes nothing', () => {
    store.getState().applySpace('gone')
    store.getState().applySpaceAt(-1)
    store.getState().applySpaceAt(5)
    expect(store.getState().activeSpaceId).toBe('today')
  })

  test('move: clamped to the list; unknown is nothing', () => {
    store.getState().moveSpace('today', 99)
    expect(store.getState().spaces.at(-1)?.id).toBe('today')
    store.getState().moveSpace('today', -5)
    expect(store.getState().spaces[0].id).toBe('today')
    const before = store.getState().spaces
    store.getState().moveSpace('gone', 0)
    expect(store.getState().spaces).toBe(before)
  })

  test('reset: a built-in comes back as shipped, still hidden if it was; others are left alone', () => {
    store.getState().renameSpace('agents', 'Bots')
    store.getState().setSpaceHidden('agents', true)
    store.getState().resetSpaceToDefault('agents')
    expect(spaceById('agents')).toEqual({ ...builtinSpace('agents'), hidden: true })
    const created = store.getState().createSpace()
    const mine = spaceById(created)
    store.getState().resetSpaceToDefault(created)
    expect(spaceById(created)).toEqual(mine)
  })

  test('reset after a shipped block moved to another space: the reset one gets a fresh id', () => {
    store.getState().moveBlock('today:views', 'agents', 0)
    store.getState().resetSpaceToDefault('today')
    const today = spaceById('today')
    expect(today.blocks.map((b) => b.type)).toEqual(['tasks', 'views', 'projects'])
    expect(today.blocks[1].id).not.toBe('today:views')
    expect(spaceById('agents').blocks[0].id).toBe('today:views')
    const ids = store.getState().spaces.flatMap((s) => s.blocks.map((b) => b.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('setSpaces (undo / redo): never empty, never all hidden', () => {
    store.getState().setSpaces([])
    expect(store.getState().spaces).toEqual(defaultSpaces())
    store.getState().setSpaces(defaultSpaces().map((s) => ({ ...s, hidden: true })))
    expect(visibleSpaces(store.getState().spaces).map((s) => s.id)).toEqual(['today'])
  })

  test('the switcher position', () => {
    for (const at of ['bottom', 'footer', 'top'] as const) {
      store.getState().setSpaceSwitcher(at)
      expect(store.getState().spaceSwitcher).toBe(at)
    }
  })
})

describe('store: every block action', () => {
  beforeEach(() => load({ spacesEnabled: true }))

  test('add: each type with its defaults, at the end unless placed; unknown space is null', () => {
    for (const type of ['tasks', 'projects', 'views', 'heading', 'divider'] as const) {
      const id = store.getState().addBlock('views', type) as string
      const added = spaceById('views').blocks.at(-1) as SpaceBlock
      expect(added.id).toBe(id)
      const { id: _id, ...rest } = added
      const { id: _fresh, ...shipped } = newBlock(type)
      expect(rest).toEqual(shipped)
    }
    expect(spaceById('views').blocks.map((b) => b.type)).toEqual([
      'views',
      'tasks',
      'projects',
      'views',
      'heading',
      'divider'
    ])
    const ids = spaceById('views').blocks.map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('update: lists are replaced, not merged; unknown space or block changes nothing', () => {
    store.getState().updateBlock('planning', 'planning:up-next', {
      title: 'Later',
      config: { conditions: { op: 'and', items: [condition('pinned')] }, limit: 4 }
    })
    const upNext = spaceById('planning').blocks.find((b) => b.id === 'planning:up-next')
    expect(upNext).toMatchObject({
      title: 'Later',
      config: {
        conditions: { op: 'and', items: [condition('pinned')] },
        limit: 4,
        groupBy: 'priority'
      }
    })
    store
      .getState()
      .updateBlock('planning', 'planning:up-next', { config: { conditions: emptyConditions() } })
    expect(
      (spaceById('planning').blocks.find((b) => b.id === 'planning:up-next') as TasksBlock).config
        .conditions
    ).toEqual(emptyConditions())
    const before = JSON.stringify(store.getState().spaces)
    store.getState().updateBlock('gone', 'planning:up-next', { title: 'x' })
    store.getState().updateBlock('planning', 'gone', { title: 'x' })
    // A block id is only looked up in the space named.
    store.getState().updateBlock('today', 'planning:up-next', { title: 'x' })
    expect(JSON.stringify(store.getState().spaces)).toBe(before)
  })

  test("update a Tasks block's display: merged, the rest of its display kept", () => {
    store.getState().updateBlock('agents', 'agents:by-agent', {
      config: { display: { treeShowTags: true } }
    })
    const config = (spaceById('agents').blocks[2] as TasksBlock).config
    expect(config.display).toEqual({
      ...newBlock('tasks').config.display,
      treeShowTags: true
    })
    expect(config.groupBy).toBe('agent')
  })

  test('move: to another space keeps the block as it was; past the end goes last; unknown space is nothing', () => {
    const running = spaceById('agents').blocks[1]
    store.getState().moveBlock('agents:running', 'planning', 99)
    expect(spaceById('planning').blocks.at(-1)).toEqual(running)
    expect(spaceById('agents').blocks.map((b) => b.id)).toEqual(['agents:needs', 'agents:by-agent'])
    const before = store.getState().spaces
    store.getState().moveBlock('agents:needs', 'gone', 0)
    expect(store.getState().spaces).toEqual(before)
  })

  test("the settings popover's ↑ / ↓ move a block one place, and stop at the ends", () => {
    const order = () => spaceById('today').blocks.map((b) => b.id)
    const up = (id: string) => store.getState().moveBlock(id, 'today', order().indexOf(id) - 1)
    const down = (id: string) => store.getState().moveBlock(id, 'today', order().indexOf(id) + 2)
    down('today:needs')
    expect(order()).toEqual(['today:views', 'today:needs', 'today:projects'])
    down('today:needs')
    down('today:needs')
    expect(order()).toEqual(['today:views', 'today:projects', 'today:needs'])
    up('today:needs')
    expect(order()).toEqual(['today:views', 'today:needs', 'today:projects'])
    up('today:views')
    expect(order()).toEqual(['today:views', 'today:needs', 'today:projects'])
  })

  test('duplicate: an independent copy; unknown is null', () => {
    const copy = store.getState().duplicateBlock('planning', 'planning:up-next') as string
    const review = { op: 'and' as const, items: [condition('status', 'is', ['review'])] }
    store.getState().updateBlock('planning', copy, { config: { conditions: review } })
    const blocks = spaceById('planning').blocks as TasksBlock[]
    expect(blocks.find((b) => b.id === 'planning:up-next')?.config.conditions).toEqual(
      (builtinSpace('planning').blocks.find((b) => b.id === 'planning:up-next') as TasksBlock)
        .config.conditions
    )
    expect(blocks.find((b) => b.id === copy)?.config.conditions).toEqual(review)
    expect(store.getState().duplicateBlock('planning', 'gone')).toBeNull()
    expect(store.getState().duplicateBlock('gone', 'planning:up-next')).toBeNull()
  })

  test('remove: unknown is nothing; the last block can go (an empty space is allowed)', () => {
    store.getState().removeBlock('views', 'gone')
    expect(spaceById('views').blocks).toHaveLength(1)
    store.getState().removeBlock('views', 'views:views')
    expect(spaceById('views').blocks).toEqual([])
  })

  test('updateActiveProjectsBlock edits only the first Projects block of the shown space', () => {
    const second = store.getState().addBlock('today', 'projects') as string
    store.getState().updateActiveProjectsBlock({ look: 'dense', display: { treeShowTags: true } })
    const [first, other] = spaceById('today').blocks.filter(
      (b): b is ProjectsBlock => b.type === 'projects'
    )
    expect(first.config.look).toBe('dense')
    expect(first.config.display).toEqual({ ...PROJECTS_DISPLAY, treeShowTags: true })
    expect(other.id).toBe(second)
    expect(other.config).toEqual(newBlock('projects').config)
    // Other spaces' Projects blocks are not "the tree" being edited.
    expect(blockOf(spaceById('projects'), 'projects').config.look).toBe('cards')
  })
})

describe('store: what viewState saves', () => {
  afterEach(() => {
    vi.useRealTimers()
    _setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)
  })

  test('every space and block change is written, and the written spaces load back as they were', async () => {
    vi.useFakeTimers()
    load({ spacesEnabled: true })
    const writes: Array<Record<string, unknown>> = []
    _setTrpcClientSingleton({
      settings: {
        set: {
          mutate: async (input: { key: string; value: string }) => {
            if (input.key === 'viewState') writes.push(JSON.parse(input.value))
          }
        }
      }
    } as never)
    const s = () => store.getState()
    const edits: Array<() => unknown> = [
      () => s().createSpace('Mine'),
      () => s().addBlock(s().activeSpaceId, 'tasks'),
      () => s().updateBlock('agents', 'agents:needs', { config: { limit: 7 } }),
      () => s().moveBlock('today:views', 'agents', 0),
      () => s().duplicateBlock('planning', 'planning:pinned'),
      () => s().removeBlock('planning', 'planning:divider'),
      () => s().renameSpace('views', 'Boards'),
      () => s().setSpaceIcon('views', 'star'),
      () => s().setSpaceHidden('projects', true),
      () => s().moveSpace('planning', 0),
      () => s().duplicateSpace('today'),
      () => s().deleteSpace('views'),
      () => s().resetSpaceToDefault('today'),
      () => s().updateActiveProjectsBlock({ projects: 'all' }),
      () => s().applySpace('agents'),
      () => s().setSpaceSwitcher('bottom'),
      () => s().setSpaces(s().spaces.slice(1))
    ]
    for (const edit of edits) {
      const before = writes.length
      edit()
      await vi.advanceTimersByTimeAsync(600)
      expect(writes.length, String(edit)).toBe(before + 1)
      const written = writes.at(-1) as Record<string, unknown>
      expect(loadSpaces(written), String(edit)).toEqual({
        spaces: s().spaces,
        activeSpaceId: s().activeSpaceId,
        spaceSwitcher: s().spaceSwitcher
      })
    }
  })

  test('what is written: the spaces, the shown one and the switcher, never a live tree setting', () => {
    load({})
    const saved = persistedViewState(store.getState()) as Record<string, unknown>
    expect(Object.keys(saved).filter((k) => /space/i.test(k))).toEqual([
      'spaces',
      'activeSpaceId',
      'spaceSwitcher',
      'spacesEnabled',
      'spacesStudio'
    ])
    expect(Object.keys(saved).filter((k) => k.startsWith('tree'))).toEqual([
      'treeOpenProjects',
      'treeGroupsCollapsed'
    ])
    expect(Object.keys(saved).filter((k) => /lens/i.test(k))).toEqual([])
  })
})

describe('store: spaces off (the default)', () => {
  afterEach(() => {
    vi.useRealTimers()
    _setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)
  })

  test('a new user: spaces off, the sidebar shows the plain tree, ⌃1–9 does nothing', () => {
    load({})
    const s = store.getState()
    expect(s.spacesEnabled).toBe(false)
    const shown = shownSpace(s)
    expect(shown.id).toBe(CLASSIC_SPACE_ID)
    expect(shown.blocks.map((b) => b.type)).toEqual(['projects'])
    expect(blockOf(shown, 'projects').config).toEqual({
      ...defaultProjectsConfig(),
      ...NO_PROJECT_FOLDERS
    })
    s.applySpaceAt(1)
    expect(store.getState().activeSpaceId).toBe('today')
  })

  test("the tree's settings edit the plain tree only; the spaces stay as they were", () => {
    load({})
    const spaces = store.getState().spaces
    store.getState().updateActiveProjectsBlock({ projects: 'all', display: { treeShowTags: true } })
    const s = store.getState()
    expect(s.spaces).toBe(spaces)
    expect(blockOf(s.classicSpace, 'projects').config).toMatchObject({
      projects: 'all',
      display: { treeShowTags: true }
    })
  })

  test('turning spaces off and on keeps every space and the shown one', () => {
    load({ spacesEnabled: true })
    const id = store.getState().createSpace('Mine')
    store.getState().setSpacesEnabled(false)
    expect(shownSpace(store.getState()).id).toBe(CLASSIC_SPACE_ID)
    store.getState().setSpacesEnabled(true)
    const s = store.getState()
    expect(s.activeSpaceId).toBe(id)
    expect(shownSpace(s).name).toBe('Mine')
  })

  test('the switch and the plain tree are written and load back', async () => {
    vi.useFakeTimers()
    load({})
    const writes: Array<Record<string, unknown>> = []
    _setTrpcClientSingleton({
      settings: {
        set: {
          mutate: async (input: { key: string; value: string }) => {
            if (input.key === 'viewState') writes.push(JSON.parse(input.value))
          }
        }
      }
    } as never)
    store.getState().updateActiveProjectsBlock({ look: 'dense', display: { treeGroupBy: 'none' } })
    store.getState().setSpacesEnabled(true)
    await vi.advanceTimersByTimeAsync(600)
    const written = writes.at(-1) as Record<string, unknown>
    expect(written.spacesEnabled).toBe(true)
    store.setState(store.getInitialState())
    load(written)
    const s = store.getState()
    expect(s.spacesEnabled).toBe(true)
    expect(blockOf(s.classicSpace, 'projects').config).toMatchObject({
      look: 'dense',
      display: { treeGroupBy: 'none' }
    })
  })

  test('upgrading from a release before spaces: the plain tree keeps its tree settings', () => {
    load({ treeGroupBy: 'priority', treeShowTags: true, treeStatusFilter: ['todo'] })
    const config = blockOf(store.getState().classicSpace, 'projects').config
    expect(config.look).toBe('cards')
    expect(config.display).toMatchObject({ treeGroupBy: 'priority', treeShowTags: true })
    expect(JSON.stringify(config.conditions)).toContain(
      JSON.stringify(condition('status', 'is', ['todo']))
    )
  })

  test("saved spaces and no plain tree yet: it starts as the Today space's tree", () => {
    const today = builtinSpace('today')
    const block = blockOf(today, 'projects')
    const edited = {
      ...today,
      blocks: today.blocks.map((b) =>
        b.id === block.id
          ? { ...block, config: { ...block.config, look: 'flat', projects: 'all' } }
          : b
      )
    }
    load({ spaces: [edited] })
    expect(blockOf(store.getState().classicSpace, 'projects').config).toMatchObject({
      look: 'flat',
      projects: 'all'
    })
  })
})

describe('store: folded Tasks sections', () => {
  test('folding and unfolding a section is kept per block', () => {
    load({ spacesEnabled: true })
    const s = () => store.getState()
    s().setTaskSectionCollapsed('agents:needs', 'status:todo', true)
    s().setTaskSectionCollapsed('agents:needs', 'status:done', true)
    s().setTaskSectionCollapsed('planning:pinned', 'status:todo', true)
    expect(s().taskSectionsCollapsed).toEqual({
      'agents:needs': ['status:todo', 'status:done'],
      'planning:pinned': ['status:todo']
    })
    s().setTaskSectionCollapsed('agents:needs', 'status:todo', false)
    s().setTaskSectionCollapsed('planning:pinned', 'status:todo', false)
    expect(s().taskSectionsCollapsed).toEqual({ 'agents:needs': ['status:done'] })
  })

  test('they are written, and load back only for blocks that still exist', () => {
    load({ spacesEnabled: true })
    store.getState().setTaskSectionCollapsed('agents:needs', 'status:todo', true)
    const saved = persistedViewState(store.getState()) as Record<string, unknown>
    expect(saved.taskSectionsCollapsed).toEqual({ 'agents:needs': ['status:todo'] })
    store.setState(store.getInitialState())
    load({
      ...saved,
      taskSectionsCollapsed: { 'agents:needs': ['status:todo', 7], 'gone-block': ['x'] }
    })
    expect(store.getState().taskSectionsCollapsed).toEqual({ 'agents:needs': ['status:todo'] })
  })
})

describe('store: arrivals in Tasks sections', () => {
  test('set per block, written, and load back only for blocks that still exist', () => {
    load({ spacesEnabled: true })
    store.getState().setTaskSectionArrivals('agents:needs', { running: { a: 0, b: 5 } })
    expect(store.getState().taskSectionArrivals).toEqual({
      'agents:needs': { running: { a: 0, b: 5 } }
    })
    const saved = persistedViewState(store.getState()) as Record<string, unknown>
    expect(saved.taskSectionArrivals).toEqual({ 'agents:needs': { running: { a: 0, b: 5 } } })
    store.setState(store.getInitialState())
    load({
      ...saved,
      taskSectionArrivals: {
        'agents:needs': { running: { a: 0, b: 5, bad: 'x', neg: -1 }, junk: 3 },
        'gone-block': { running: { a: 0 } }
      }
    })
    expect(store.getState().taskSectionArrivals).toEqual({
      'agents:needs': { running: { a: 0, b: 5 } }
    })
  })
})

describe('store: folded tree groups', () => {
  test('folding and unfolding a group is kept per project', () => {
    load({})
    const s = () => store.getState()
    s().setTreeGroupCollapsed('proj-a', 'todo', true)
    s().setTreeGroupCollapsed('proj-a', 'p1', true)
    s().setTreeGroupCollapsed('proj-b', 'todo', true)
    expect(s().treeGroupsCollapsed).toEqual({ 'proj-a': ['todo', 'p1'], 'proj-b': ['todo'] })
    s().setTreeGroupCollapsed('proj-a', 'todo', false)
    s().setTreeGroupCollapsed('proj-b', 'todo', false)
    expect(s().treeGroupsCollapsed).toEqual({ 'proj-a': ['p1'] })
  })

  test('they are written and load back, malformed entries dropped', () => {
    load({})
    store.getState().setTreeGroupCollapsed('proj-a', 'todo', true)
    const saved = persistedViewState(store.getState()) as Record<string, unknown>
    expect(saved.treeGroupsCollapsed).toEqual({ 'proj-a': ['todo'] })
    store.setState(store.getInitialState())
    load({ ...saved, treeGroupsCollapsed: { 'proj-a': ['todo', 7], 'proj-b': 'x', 'proj-c': [] } })
    expect(store.getState().treeGroupsCollapsed).toEqual({ 'proj-a': ['todo'] })
  })
})

describe('store: the Spaces studio as it was left', () => {
  test('preview data, zoom and scroll are written and load back', () => {
    load({})
    expect(store.getState().spacesStudio).toEqual({
      previewSource: 'mock',
      zoom: 1,
      scrollLeft: 0,
      scrollTop: 0
    })
    store.getState().setSpacesStudio({ previewSource: 'real', zoom: 0.8 })
    store.getState().setSpacesStudio({ scrollLeft: 420, scrollTop: 30 })
    const saved = persistedViewState(store.getState()) as Record<string, unknown>
    store.setState(store.getInitialState())
    load(saved)
    expect(store.getState().spacesStudio).toEqual({
      previewSource: 'real',
      zoom: 0.8,
      scrollLeft: 420,
      scrollTop: 30
    })
  })

  test('a hand-edited saved state is kept in range', () => {
    load({ spacesStudio: { previewSource: 'other', zoom: 9, scrollLeft: -5, scrollTop: 'x' } })
    expect(store.getState().spacesStudio).toEqual({
      previewSource: 'mock',
      zoom: 1.4,
      scrollLeft: 0,
      scrollTop: 0
    })
  })
})
