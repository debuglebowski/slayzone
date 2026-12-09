/**
 * The upgrade to spaces, case by case: what an older release saved in `viewState` (its
 * lenses with the live `tree*` settings, or before lenses only the `tree*` settings)
 * must come back as spaces showing the same sidebar, in the same ⌃1–9 order, once, and
 * stay that way across reloads. Built from the exact shape the lens release wrote.
 */
import { NO_PROJECT_FOLDERS } from './project-folders'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { _setTrpcClientSingleton } from '@slayzone/transport/client'
import {
  defaultSpaces,
  loadSpaces,
  visibleSpaces,
  type Space,
  type SpaceBlock,
  type TasksBlock
} from './spaces.js'
import { builtinLens, type Lens } from './legacy-lenses.js'
import { condition, legacyTasksFilter, legacyTreeFilter } from './task-conditions.js'
import {
  DEFAULT_TREE_DISPLAY,
  pickProjectsDisplay,
  pickTreeDisplay,
  type TreeDisplay
} from './tree-display.js'
import { persistedViewState, useTabStore } from './useTabStore.js'

const quietTrpc = (): void =>
  _setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)
quietTrpc()

/** A Projects block showing what a tree with these display settings showed. */
const treeOf = (display: TreeDisplay) => ({
  ...legacyTreeFilter(display),
  display: pickProjectsDisplay(display)
})

const store = useTabStore
beforeEach(() => store.setState(store.getInitialState()))

/** The live fields the lens release saved for a lens it showed unchanged. */
function liveOf(lens: Lens): Record<string, unknown> {
  return {
    ...pickTreeDisplay(lens.spec.display),
    treeLensGroup: lens.spec.group,
    treeLensLook: lens.spec.look,
    treeShowAllProjects: lens.spec.projects === 'all',
    treeNeedsYou: lens.spec.needsYou
  }
}

/** `viewState` as the lens release wrote it (JSON round-tripped, as read from disk). */
function lensRelease(
  lenses: Lens[],
  activeLensId: string,
  live: Record<string, unknown> = {}
): Record<string, unknown> {
  const shown = lenses.find((l) => l?.id === activeLensId) ?? lenses[0]
  return JSON.parse(
    JSON.stringify({
      tabs: [{ type: 'home' }],
      activeTabIndex: 0,
      selectedProjectId: '',
      sidebarView: 'tree',
      treeOpenProjects: { p1: true },
      treeAccordionOpen: null,
      ...liveOf(shown),
      ...live,
      lenses,
      activeLensId
    })
  )
}

const BUILTIN_LENSES = ['today', 'agent-status', 'task-status', 'recent', 'accordion'] as const
const lens = (id: (typeof BUILTIN_LENSES)[number], patch: Partial<Lens> = {}): Lens => ({
  ...builtinLens(id),
  ...patch
})
const custom = (id: string, spec: Partial<Lens['spec']>, patch: Partial<Lens> = {}): Lens => {
  const base = builtinLens('today')
  return {
    ...base,
    id,
    name: id,
    icon: 'lens',
    builtin: null,
    ...patch,
    spec: { ...base.spec, ...spec, display: { ...base.spec.display, ...spec.display } }
  }
}

const load = (state: Record<string, unknown>) =>
  store.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '', ...state })
const spaceById = (spaces: readonly Space[], id: string): Space => {
  const space = spaces.find((s) => s.id === id)
  if (!space) throw new Error(`no space ${id}`)
  return space
}
const shape = (space: Space) =>
  space.blocks.map((b: SpaceBlock) =>
    b.type === 'tasks' ? `tasks:${b.config.sort === 'waiting' ? 'needs' : 'all'}` : b.type
  )
const tasksBlock = (space: Space, n = 0): TasksBlock =>
  space.blocks.filter((b): b is TasksBlock => b.type === 'tasks')[n]
const OPEN_STATUSES = ['inbox', 'backlog', 'todo', 'in_progress', 'review']

describe('the upgrade is a one-time, stable step', () => {
  // First in the file: no debounced write of an earlier test is pending.
  afterEach(() => {
    vi.useRealTimers()
    quietTrpc()
  })

  test('it is written at once, without any lens key, and that write reads back unchanged', async () => {
    vi.useFakeTimers()
    const writes: string[] = []
    _setTrpcClientSingleton({
      settings: {
        set: {
          mutate: async (input: { key: string; value: string }) => {
            if (input.key === 'viewState') writes.push(input.value)
          }
        }
      }
    } as never)
    const mine = custom('lens-mine', { group: 'agent', projects: 'all', needsYou: true })
    load(lensRelease([lens('today'), mine, lens('recent', { hidden: true })], 'lens-mine'))
    const migrated = store.getState()
    await vi.advanceTimersByTimeAsync(600)

    // Nothing else changed: the load alone saved the spaces.
    expect(writes).toHaveLength(1)
    const written = JSON.parse(writes[0]) as Record<string, unknown>
    const leftovers = Object.keys(written).filter(
      (k) =>
        /lens/i.test(k) ||
        (k.startsWith('tree') && k !== 'treeOpenProjects' && k !== 'treeGroupsCollapsed')
    )
    expect(leftovers).toEqual([])
    expect(written).toMatchObject({ activeSpaceId: 'lens-mine', spaceSwitcher: 'footer' })
    // The tree's open projects and folded groups are UI state, still kept.
    expect(written.treeOpenProjects).toEqual({ p1: true })

    store.setState(store.getInitialState())
    load(written)
    expect(store.getState().spaces).toEqual(migrated.spaces)
    expect(store.getState()).toMatchObject({
      activeSpaceId: 'lens-mine',
      spaceSwitcher: 'footer'
    })
    await vi.advanceTimersByTimeAsync(600)
    // A fixpoint: the next save is byte for byte the first.
    expect(writes.at(-1)).toBe(writes[0])
  })

  test('the same saved state migrates the same way every time (the read retry re-applies it)', () => {
    const saved = lensRelease(
      [lens('today', { spec: { ...lens('today').spec, needsYou: true } }), lens('recent')],
      'recent',
      { treeShowTags: true }
    )
    load(saved)
    const first = persistedViewState(store.getState())
    load(saved)
    expect(persistedViewState(store.getState())).toEqual(first)
    expect(loadSpaces(saved)).toEqual({
      spaces: first.spaces,
      activeSpaceId: first.activeSpaceId,
      spaceSwitcher: first.spaceSwitcher
    })
  })

  test('saved spaces always win: leftover lens keys or tree settings never re-migrate', () => {
    const spaces = defaultSpaces().slice(0, 2)
    const loaded = loadSpaces({
      spaces,
      activeSpaceId: 'projects',
      spaceSwitcher: 'bottom',
      ...lensRelease([lens('recent')], 'recent', { treeLensGroup: 'agent' })
    })
    expect(loaded).toEqual({ spaces, activeSpaceId: 'projects', spaceSwitcher: 'bottom' })
  })

  test('saved spaces that are all unreadable fall back to the defaults, not to lenses beside them', () => {
    for (const raw of [[], [null, 42, 'x', { id: '' }, { name: 'no id' }]]) {
      const loaded = loadSpaces({ spaces: raw, lenses: [lens('recent')], activeLensId: 'recent' })
      expect(loaded.spaces).toEqual(defaultSpaces())
      expect(loaded.activeSpaceId).toBe('today')
    }
  })
})

describe('an older release with lenses', () => {
  test('untouched built-in lenses: the same five, in order, each drawing the same sidebar', () => {
    const loaded = loadSpaces(
      lensRelease(
        BUILTIN_LENSES.map((id) => lens(id)),
        'today'
      )
    )
    expect(loaded.activeSpaceId).toBe('today')
    // The lens button sat in the footer: the switcher stays there.
    expect(loaded.spaceSwitcher).toBe('footer')
    expect(
      loaded.spaces.map((s) => ({
        id: s.id,
        name: s.name,
        icon: s.icon,
        builtin: s.builtin,
        hidden: s.hidden,
        blocks: shape(s)
      }))
    ).toEqual([
      {
        id: 'today',
        name: 'Today',
        icon: 'tree',
        builtin: 'today',
        hidden: false,
        blocks: ['views', 'projects']
      },
      {
        id: 'agent-status',
        name: 'Agent status',
        icon: 'sparkles',
        builtin: null,
        hidden: false,
        blocks: ['tasks:all']
      },
      {
        id: 'task-status',
        name: 'Task status',
        icon: 'status',
        builtin: null,
        hidden: false,
        blocks: ['tasks:all']
      },
      {
        id: 'recent',
        name: 'Recent',
        icon: 'clock',
        builtin: null,
        hidden: false,
        blocks: ['tasks:all']
      },
      {
        id: 'accordion',
        name: 'Accordion',
        icon: 'rows',
        builtin: null,
        hidden: false,
        blocks: ['projects']
      }
    ])
    const today = spaceById(loaded.spaces, 'today')
    expect(today.blocks[1]).toMatchObject({
      id: 'today:projects',
      showTitle: false,
      config: { look: 'cards', projects: 'active', ...treeOf(DEFAULT_TREE_DISPLAY) }
    })
    // The accordion look is gone: the Accordion lens's space shows cards.
    expect(spaceById(loaded.spaces, 'accordion').blocks[0].config).toMatchObject({
      look: 'cards',
      projects: 'all',
      ...treeOf(DEFAULT_TREE_DISPLAY)
    })
    for (const [id, groupBy, sort] of [
      ['agent-status', 'agent', 'manual'],
      ['task-status', 'status', 'manual'],
      ['recent', 'recent', 'last_interaction']
    ] as const) {
      const block = tasksBlock(spaceById(loaded.spaces, id))
      // A full-height list, as the lens was: no title row, and it says when it is empty.
      expect(block).toMatchObject({ id: `${id}:tasks`, showTitle: false, hideWhenEmpty: false })
      expect(block.config).toMatchObject({
        groupBy,
        limit: 0,
        ...legacyTasksFilter({
          show: 'all',
          sort,
          status: OPEN_STATUSES,
          priority: [1, 2, 3, 4, 5],
          display: DEFAULT_TREE_DISPLAY
        })
      })
      // The open statuses were picked: "only active" stays as the lens had it (the filter branch).
      expect(JSON.stringify(block.config.conditions)).toContain('"status"')
    }
  })

  test('a custom lens of each kind keeps its look, projects, grouping, filters and Needs you', () => {
    const lenses = [
      lens('today'),
      custom('lens-tree', {
        group: 'project',
        look: 'dense',
        projects: 'all',
        needsYou: true,
        display: { ...DEFAULT_TREE_DISPLAY, treeGroupBy: 'priority', treeShowTags: true }
      }),
      custom('lens-agents', {
        group: 'agent',
        projects: 'active',
        display: {
          ...DEFAULT_TREE_DISPLAY,
          treeStatusFilter: ['todo'],
          treePriorityFilter: [1, 2],
          treeOrderBy: 'priority',
          treeOrderDir: 'desc',
          treeShowClosedTemporary: false
        }
      }),
      custom('lens-status', { group: 'status', needsYou: true }),
      custom('lens-recent', { group: 'recent', display: { ...DEFAULT_TREE_DISPLAY } })
    ]
    const { spaces } = loadSpaces(lensRelease(lenses, 'today'))

    const tree = spaceById(spaces, 'lens-tree')
    // Only Today gets the Views block (views had their own section before blocks).
    expect(shape(tree)).toEqual(['tasks:needs', 'projects'])
    expect(tree).toMatchObject({ name: 'lens-tree', icon: 'layers', builtin: null })
    expect(tree.blocks[1].config).toEqual({
      look: 'dense',
      projects: 'all',
      ...treeOf({ ...DEFAULT_TREE_DISPLAY, treeGroupBy: 'priority', treeShowTags: true }),
      ...NO_PROJECT_FOLDERS
    })
    // The strip drew its rows like the lens's tree.
    expect(tasksBlock(tree).config.display.treeShowTags).toBe(true)

    const agents = tasksBlock(spaceById(spaces, 'lens-agents'))
    expect(agents.config).toMatchObject({
      groupBy: 'agent',
      ...legacyTasksFilter({
        show: 'all',
        projects: 'active',
        status: ['todo'],
        priority: [1, 2],
        sort: 'priority',
        sortDir: 'desc',
        display: { ...DEFAULT_TREE_DISPLAY, treeShowClosedTemporary: false }
      })
    })
    expect(JSON.stringify(agents.config.conditions)).toContain('"temporary"')

    expect(shape(spaceById(spaces, 'lens-status'))).toEqual(['tasks:needs', 'tasks:all'])
    expect(tasksBlock(spaceById(spaces, 'lens-status'), 1).config.groupBy).toBe('status')
    expect(tasksBlock(spaceById(spaces, 'lens-recent')).config.groupBy).toBe('recent')

    // Block ids come from the lens: no two blocks anywhere share one.
    const ids = spaces.flatMap((s) => s.blocks.map((b) => b.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('hidden lenses stay hidden, and ⌃1–9 picks the lens it picked before', () => {
    const lenses = [
      lens('recent'),
      custom('lens-secret', { group: 'agent' }, { hidden: true }),
      lens('today'),
      lens('accordion', { hidden: true })
    ]
    load({ ...lensRelease(lenses, 'today'), spacesEnabled: true })
    const { spaces } = store.getState()
    expect(spaces.map((s) => [s.id, s.hidden])).toEqual([
      ['recent', false],
      ['lens-secret', true],
      ['today', false],
      ['accordion', true],
      // Built-in lenses missing from the list were appended on load, as the lens release did.
      ['agent-status', false],
      ['task-status', false]
    ])
    const switcher = ['recent', 'today', 'agent-status', 'task-status']
    expect(visibleSpaces(spaces).map((s) => s.id)).toEqual(switcher)
    switcher.forEach((id, i) => {
      store.getState().applySpaceAt(i)
      expect(store.getState().activeSpaceId, `⌃${i + 1}`).toBe(id)
    })
    store.getState().applySpaceAt(switcher.length)
    expect(store.getState().activeSpaceId).toBe('task-status')
  })

  test('every lens hidden: the first comes back into the switcher, as the lens release did', () => {
    const lenses = BUILTIN_LENSES.map((id) => lens(id, { hidden: true }))
    const loaded = loadSpaces(lensRelease(lenses, 'recent'))
    expect(loaded.spaces.filter((s) => !s.hidden).map((s) => s.id)).toEqual(['today'])
    // The shown lens stays shown, hidden or not.
    expect(loaded.activeSpaceId).toBe('recent')
  })

  test('the shown lens with unsaved edits comes back as the sidebar showed it; the rest as saved', () => {
    const saved = custom('lens-tree', { group: 'project', look: 'dense', needsYou: true })
    const lenses = [lens('today'), saved, custom('lens-twin', saved.spec)]
    const loaded = loadSpaces(
      lensRelease(lenses, 'lens-tree', {
        // Edited after the lens was saved, never saved into it.
        treeLensLook: 'flat',
        treeShowAllProjects: true,
        treeNeedsYou: false,
        treeShowTags: true,
        treeStatusFilter: ['review']
      })
    )
    const shown = spaceById(loaded.spaces, 'lens-tree')
    expect(shape(shown)).toEqual(['projects'])
    expect(shown.blocks[0].config).toMatchObject({
      look: 'flat',
      projects: 'all',
      display: { treeShowTags: true }
    })
    expect(
      JSON.stringify((shown.blocks[0].config as { conditions: unknown }).conditions)
    ).toContain(JSON.stringify(condition('status', 'is', ['review'])))
    // Same saved lens, not shown: as saved.
    const twin = spaceById(loaded.spaces, 'lens-twin')
    expect(shape(twin)).toEqual(['tasks:needs', 'projects'])
    expect(twin.blocks[1].config).toEqual({
      look: 'dense',
      projects: 'active',
      ...treeOf(DEFAULT_TREE_DISPLAY),
      ...NO_PROJECT_FOLDERS
    })
  })

  test('the shown lens regrouped since it was saved: the space draws the grouping shown', () => {
    // A cross-project lens switched to the project tree, and Today switched to a list.
    const toTree = loadSpaces(
      lensRelease([lens('today'), lens('recent')], 'recent', { treeLensGroup: 'project' })
    )
    expect(shape(spaceById(toTree.spaces, 'recent'))).toEqual(['projects'])
    const toList = loadSpaces(
      lensRelease([lens('today'), lens('recent')], 'today', {
        treeLensGroup: 'status',
        treeStatusFilter: []
      })
    )
    const today = spaceById(toList.spaces, 'today')
    expect(shape(today)).toEqual(['views', 'tasks:all'])
    // No status picked showed only active tasks; an empty list means any status now.
    expect(tasksBlock(today).config).toMatchObject({ groupBy: 'status' })
    expect(JSON.stringify(tasksBlock(today).config.conditions)).not.toContain('"status"')
  })

  test('unreadable lenses are dropped; unknown values take defaults; a duplicate keeps the first', () => {
    const loaded = loadSpaces(
      lensRelease(
        [
          null,
          42,
          'x',
          { id: '' },
          { id: 'no-spec' },
          { id: 'bad-spec', spec: 'x' },
          {
            id: 'weird',
            name: '  ',
            icon: 'nope',
            builtin: 'nope',
            hidden: 'yes',
            spec: {
              group: 'sideways',
              look: 'huge',
              projects: 'some',
              needsYou: 'yes',
              display: { treeStatusFilter: [1], treeOrderBy: 'random', treeShowTags: 'on' }
            }
          },
          lens('recent'),
          { ...lens('recent'), name: 'Second recent' }
        ] as unknown as Lens[],
        'recent'
      )
    )
    expect(loaded.spaces.map((s) => [s.id, s.name])).toEqual([
      ['weird', 'Lens'],
      ['recent', 'Recent'],
      ['today', 'Today'],
      ['agent-status', 'Agent status'],
      ['task-status', 'Task status'],
      ['accordion', 'Accordion']
    ])
    const weird = spaceById(loaded.spaces, 'weird')
    expect(weird).toMatchObject({ icon: 'layers', builtin: null, hidden: false })
    expect(shape(weird)).toEqual(['projects'])
    expect(weird.blocks[0].config).toEqual({
      look: 'cards',
      projects: 'active',
      ...treeOf(DEFAULT_TREE_DISPLAY),
      ...NO_PROJECT_FOLDERS
    })
    expect(loaded.activeSpaceId).toBe('recent')
  })

  test('an unknown shown lens: the first visible one is shown, with the live settings it showed', () => {
    const loaded = loadSpaces({
      ...lensRelease(
        [custom('lens-hidden', {}, { hidden: true }), lens('recent'), lens('today')],
        'recent',
        { treeLensGroup: 'status', treeShowTags: true }
      ),
      activeLensId: 42
    })
    expect(loaded.activeSpaceId).toBe('recent')
    const recent = tasksBlock(spaceById(loaded.spaces, 'recent'))
    expect(recent.config.groupBy).toBe('status')
    expect(recent.config.display.treeShowTags).toBe(true)
  })

  test('lenses saved as something other than a list read like a release from before lenses', () => {
    const loaded = loadSpaces({
      lenses: { today: true },
      activeLensId: 'recent',
      treeLensGroup: 'agent',
      treeStatusFilter: ['todo']
    })
    expect(loaded.spaces.map((s) => s.id)).toEqual(BUILTIN_LENSES)
    expect(loaded.activeSpaceId).toBe('today')
    const today = spaceById(loaded.spaces, 'today')
    expect(shape(today)).toEqual(['views', 'tasks:all'])
    expect(tasksBlock(today).config).toMatchObject({ groupBy: 'agent' })
    expect(JSON.stringify(tasksBlock(today).config.conditions)).toContain('"values":["todo"]')
  })
})

describe('a release from before lenses', () => {
  test('the tree settings it saved become Today; Needs you and every display setting carry over', () => {
    const display: TreeDisplay = {
      ...DEFAULT_TREE_DISPLAY,
      treeStatusFilter: ['todo', 'in_progress'],
      treePriorityFilter: [1],
      treeShowStatus: true,
      treeShowPriority: false,
      treeShowAllUndoneSubtasks: true,
      treeCrossOutDone: true,
      treeShowBlocked: false,
      treeShowSnoozed: false,
      treeShowAllOpen: false,
      treeShowWorktree: false,
      treeShowBlockedBadge: false,
      treeGroupBy: 'none',
      treeOrderBy: 'due_date',
      treeOrderDir: 'desc',
      treeGroupTemporary: false,
      treeGroupPinned: false,
      treeGroupBlocked: true,
      treeShowEmptyGroups: true
    }
    const loaded = loadSpaces({ ...display, treeNeedsYou: true })
    const today = spaceById(loaded.spaces, 'today')
    expect(shape(today)).toEqual(['tasks:needs', 'views', 'projects'])
    expect(today.blocks[2].config).toEqual({
      look: 'cards',
      projects: 'active',
      ...treeOf(display),
      ...NO_PROJECT_FOLDERS
    })
    expect(loaded).toMatchObject({ activeSpaceId: 'today', spaceSwitcher: 'footer' })
  })

  test('unreadable tree settings take their defaults: Today is the tree as it ships', () => {
    const loaded = loadSpaces({
      treeLensGroup: 'sideways',
      treeLensLook: 7,
      treeShowAllProjects: 'yes',
      treeNeedsYou: 1,
      treeStatusFilter: [1, 2],
      treePriorityFilter: ['a'],
      treeOrderBy: 'random',
      treeOrderDir: 'up',
      treeGroupBy: 'project',
      treeShowTags: 'true'
    })
    const today = spaceById(loaded.spaces, 'today')
    expect(shape(today)).toEqual(['views', 'projects'])
    expect(today.blocks[1].config).toEqual({
      look: 'cards',
      projects: 'active',
      ...treeOf(DEFAULT_TREE_DISPLAY),
      ...NO_PROJECT_FOLDERS
    })
  })

  test('no tree settings at all (only tabs, or only which projects were open): a new user', () => {
    for (const saved of [
      { tabs: [{ type: 'home' }], sidebarWidth: 300, sidebarView: 'projects' },
      { treeOpenProjects: { p1: true }, treeAccordionOpen: 'p1' }
    ]) {
      const loaded = loadSpaces(saved)
      expect(loaded.spaces).toEqual(defaultSpaces())
      expect(loaded).toMatchObject({ activeSpaceId: 'today', spaceSwitcher: 'top' })
    }
  })
})
