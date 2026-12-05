/**
 * The tab store's project folders: each Projects block's own, and the one-time import
 * of the hub-wide folders older releases kept.
 */
import { beforeEach, describe, expect, test } from 'vitest'
import { _setTrpcClientSingleton } from '@slayzone/transport/client'
import { createFolder } from './project-folders'
import { CLASSIC_SPACE_ID, primaryProjectsBlock, type ProjectsBlock } from './spaces'
import { persistedViewState, useTabStore } from './useTabStore'

// `_loadState` arms the debounced view-state write; give it somewhere to go.
_setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)

const store = useTabStore
const load = (state: Record<string, unknown>) =>
  store.getState()._loadState({ tabs: [], activeTabIndex: 0, selectedProjectId: '', ...state })
const projectsBlocks = (): ProjectsBlock[] => [
  ...store
    .getState()
    .spaces.flatMap((s) => s.blocks.filter((b): b is ProjectsBlock => b.type === 'projects')),
  primaryProjectsBlock(store.getState().classicSpace)!
]

const ALL = ['a', 'b', 'c']
const HUB = {
  groups: [{ id: 'R', name: 'Remote', collapsed: 0 }],
  projects: [
    { id: 'a', group_id: null, sort_order: 0 },
    { id: 'b', group_id: 'R', sort_order: 0 },
    { id: 'c', group_id: null, sort_order: 2 }
  ],
  groupRanks: new Map([['R', 1]])
}

beforeEach(() => store.setState(store.getInitialState()))

describe("importing a hub's old folders", () => {
  test('every Projects block gets them, the plain tree too; once per hub', () => {
    load({})
    expect(projectsBlocks().length).toBeGreaterThan(1)
    store.getState().importHubProjectGroups(['hub-1'], HUB, ALL)
    for (const block of projectsBlocks()) {
      expect(block.config.folders).toEqual([
        { id: 'R', name: 'Remote', collapsed: false, projectIds: ['b'] }
      ])
      expect(block.config.order).toEqual(['a', 'R', 'c'])
    }
    expect(store.getState().importedProjectGroupHubs).toEqual(['hub-1'])

    // Renamed since: a second import of the same hub changes nothing.
    const classic = primaryProjectsBlock(store.getState().classicSpace)!
    store.getState().updateProjectFolders(CLASSIC_SPACE_ID, classic.id, (f) => ({
      ...f,
      folders: f.folders.map((x) => ({ ...x, name: 'Mine' }))
    }))
    store.getState().importHubProjectGroups(['hub-1'], HUB, ALL)
    expect(primaryProjectsBlock(store.getState().classicSpace)!.config.folders[0].name).toBe('Mine')
  })

  test('saved and read back: the folders, and which hubs are done', () => {
    load({})
    store.getState().importHubProjectGroups(['hub-1'], HUB, ALL)
    const saved = JSON.parse(JSON.stringify(persistedViewState(store.getState())))
    store.setState(store.getInitialState())
    load(saved)
    expect(store.getState().importedProjectGroupHubs).toEqual(['hub-1'])
    for (const block of projectsBlocks())
      expect(block.config.folders.map((x) => x.id)).toEqual(['R'])
  })

  test('a block added after the import starts with no folders', () => {
    load({})
    store.getState().importHubProjectGroups(['hub-1'], HUB, ALL)
    const spaceId = store.getState().spaces[0].id
    const blockId = store.getState().addBlock(spaceId, 'projects')!
    const block = store.getState().spaces[0].blocks.find((b) => b.id === blockId) as ProjectsBlock
    expect(block.config.folders).toEqual([])
  })
})

describe("a block's folders", () => {
  test('one space changes its folders; another keeps its own', () => {
    load({ spacesEnabled: true })
    const [first, second] = store.getState().spaces.filter((s) => primaryProjectsBlock(s))
    const block = primaryProjectsBlock(first)!
    store
      .getState()
      .updateProjectFolders(first.id, block.id, (f) => createFolder(f, ALL, { name: 'Remote' }))
    const after = store.getState().spaces
    expect(primaryProjectsBlock(after.find((s) => s.id === first.id))!.config.folders).toHaveLength(
      1
    )
    expect(primaryProjectsBlock(after.find((s) => s.id === second.id))!.config.folders).toEqual([])
  })
})
