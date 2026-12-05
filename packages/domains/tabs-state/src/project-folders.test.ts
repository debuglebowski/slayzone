import { describe, expect, test } from 'vitest'
import {
  createFolder,
  createFolderWith,
  deleteFolder,
  importHubGroups,
  moveProject,
  parseProjectFolders,
  reorderFolder,
  reorderTopLevel,
  renameFolder,
  setFolderCollapsed,
  topLevelRefs,
  type ProjectFolders
} from './project-folders'

const ALL = ['a', 'b', 'c', 'd']
const ids = (f: ProjectFolders, projectIds: readonly string[] = ALL) =>
  topLevelRefs(f, projectIds).map((r) => (r.kind === 'group' ? `[${r.id}]` : r.id))
const folder = (id: string, projectIds: string[], extra: Partial<{ name: string }> = {}) => ({
  id,
  name: extra.name ?? id,
  collapsed: false,
  projectIds
})

describe('reading saved folders', () => {
  test('malformed folders and ids dropped; a project in one folder only; every folder ordered', () => {
    const f = parseProjectFolders(
      [
        { id: 'F', name: 'One', collapsed: true, projectIds: ['a', 7, 'b'] },
        { id: 'F', projectIds: ['c'] },
        { name: 'no id' },
        { id: 'G', projectIds: ['b', 'c'] },
        'junk'
      ],
      ['c', 'a', 'c', 9, 'G']
    )
    expect(f.folders).toEqual([
      { id: 'F', name: 'One', collapsed: true, projectIds: ['a', 'b'] },
      { id: 'G', name: '', collapsed: false, projectIds: ['c'] }
    ])
    // 'a' and 'c' are in folders, so not top level; F was missing, so it goes last.
    expect(f.order).toEqual(['G', 'F'])
  })

  test('nothing saved → no folders', () => {
    expect(parseProjectFolders(undefined, undefined)).toEqual({ folders: [], order: [] })
  })
})

describe('the top level', () => {
  test('no folders, nothing placed: the sidebar order', () => {
    expect(ids({ folders: [], order: [] })).toEqual(['a', 'b', 'c', 'd'])
  })

  test('placed first, then the unplaced loose projects in sidebar order', () => {
    const f = { folders: [folder('F', ['b'])], order: ['d', 'F'] }
    expect(ids(f)).toEqual(['d', '[F]', 'a', 'c'])
  })

  test('an unknown project in order is skipped, not drawn', () => {
    expect(ids({ folders: [], order: ['x', 'b'] })).toEqual(['b', 'a', 'c', 'd'])
  })
})

describe('changing folders', () => {
  test('a new folder goes last, folded, and everything above keeps its place', () => {
    const f = createFolder({ folders: [], order: [] }, ALL, { id: 'F', name: ' Remote ' })
    expect(ids(f)).toEqual(['a', 'b', 'c', 'd', '[F]'])
    expect(f.folders[0]).toEqual({ id: 'F', name: 'Remote', collapsed: true, projectIds: [] })
    // A project made later still shows, after everything placed.
    expect(ids(f, [...ALL, 'e'])).toEqual(['a', 'b', 'c', 'd', '[F]', 'e'])
  })

  test('drop one project on another: a folder where the first member was', () => {
    const f = createFolderWith({ folders: [], order: [] }, ALL, ['c', 'b'], { id: 'F' })
    expect(ids(f)).toEqual(['a', '[F]', 'd'])
    expect(f.folders[0].projectIds).toEqual(['c', 'b'])
  })

  test('a member taken into a new folder leaves its old one', () => {
    const start = { folders: [folder('G', ['a', 'b'])], order: ['G'] }
    const f = createFolderWith(start, ALL, ['c', 'b'], { id: 'F' })
    expect(f.folders.find((x) => x.id === 'G')!.projectIds).toEqual(['a'])
    expect(f.folders.find((x) => x.id === 'F')!.projectIds).toEqual(['c', 'b'])
  })

  test('deleting a folder puts its members in its place, in its order', () => {
    const start = { folders: [folder('F', ['c', 'b'])], order: ['a', 'F', 'd'] }
    expect(ids(deleteFolder(start, 'F'))).toEqual(['a', 'c', 'b', 'd'])
  })

  test('moving a project into a folder at an index, and out again', () => {
    const start = { folders: [folder('F', ['b', 'c'])], order: ['a', 'F', 'd'] }
    const into = moveProject(start, ALL, 'd', 'F', 1)
    expect(into.folders[0].projectIds).toEqual(['b', 'd', 'c'])
    expect(ids(into)).toEqual(['a', '[F]'])
    const out = moveProject(into, ALL, 'b', null, 0)
    expect(out.folders[0].projectIds).toEqual(['d', 'c'])
    expect(ids(out)).toEqual(['b', 'a', '[F]'])
  })

  test('moving into a folder that is gone changes nothing', () => {
    const start = { folders: [], order: [] }
    expect(moveProject(start, ALL, 'a', 'nope', 0)).toBe(start)
  })

  test('reordering the top level; a stale ref can not ungroup a member', () => {
    const start = { folders: [folder('F', ['b'])], order: ['a', 'F'] }
    const f = reorderTopLevel(start, ALL, [
      { kind: 'project', id: 'd' },
      { kind: 'group', id: 'F' },
      { kind: 'project', id: 'b' }
    ])
    expect(ids(f)).toEqual(['d', '[F]', 'a', 'c'])
    expect(f.folders[0].projectIds).toEqual(['b'])
  })

  test('reordering within a folder', () => {
    const start = { folders: [folder('F', ['a', 'b', 'c'])], order: ['F'] }
    expect(reorderFolder(start, 'F', ['c', 'a', 'b']).folders[0].projectIds).toEqual([
      'c',
      'a',
      'b'
    ])
  })

  test('rename and fold', () => {
    const start = { folders: [folder('F', [])], order: ['F'] }
    expect(renameFolder(start, 'F', ' New ').folders[0].name).toBe('New')
    expect(setFolderCollapsed(start, 'F', true).folders[0].collapsed).toBe(true)
  })
})

describe('projects this window does not know (a hub not connected)', () => {
  test('keep their top-level place through a reorder', () => {
    const start = { folders: [], order: ['a', 'x', 'b'] }
    const f = reorderTopLevel(start, ALL, [
      { kind: 'project', id: 'b' },
      { kind: 'project', id: 'a' }
    ])
    // x followed a, so it still does.
    expect(f.order.slice(0, 3)).toEqual(['b', 'a', 'x'])
    expect(ids(f, [...ALL, 'x'])).toEqual(['b', 'a', 'x', 'c', 'd'])
  })

  test('stay in their folder through a member reorder', () => {
    const start = { folders: [folder('F', ['a', 'x', 'b'])], order: ['F'] }
    expect(reorderFolder(start, 'F', ['b', 'a']).folders[0].projectIds).toEqual(['b', 'a', 'x'])
  })

  test('go with their folder when it is deleted', () => {
    const start = { folders: [folder('F', ['x', 'a'])], order: ['F'] }
    const f = deleteFolder(start, 'F')
    expect(f.order).toEqual(expect.arrayContaining(['x', 'a']))
    expect(ids(f, [...ALL, 'x'])).toEqual(['x', 'a', 'b', 'c', 'd'])
  })
})

describe("the hub's old folders", () => {
  // The hub had: a, [Remote: c, b], d — Remote ranked between a and d.
  const hub = {
    groups: [{ id: 'R', name: 'Remote', collapsed: 1 }],
    projects: [
      { id: 'a', group_id: null, sort_order: 0 },
      { id: 'b', group_id: 'R', sort_order: 1 },
      { id: 'c', group_id: 'R', sort_order: 0 },
      { id: 'd', group_id: null, sort_order: 2 }
    ],
    groupRanks: new Map([['R', 1]])
  }

  test('a block with nothing yet shows them as the sidebar did', () => {
    const f = importHubGroups({ folders: [], order: [] }, ALL, hub)
    expect(ids(f)).toEqual(['a', '[R]', 'd'])
    expect(f.folders).toEqual([
      { id: 'R', name: 'Remote', collapsed: true, projectIds: ['c', 'b'] }
    ])
  })

  test('a folder and a loose project of equal rank: the folder first', () => {
    const f = importHubGroups({ folders: [], order: [] }, ALL, {
      ...hub,
      groupRanks: new Map([['R', 2]])
    })
    expect(ids(f)).toEqual(['a', '[R]', 'd'])
  })

  test('a block with its own arrangement keeps it and gets them after', () => {
    const own = { folders: [folder('Mine', ['d'])], order: ['Mine'] }
    const f = importHubGroups(own, ALL, hub)
    expect(ids(f)).toEqual(['[Mine]', 'a', '[R]'])
    expect(f.folders.find((x) => x.id === 'Mine')!.projectIds).toEqual(['d'])
  })

  test('imported twice: nothing changes', () => {
    const once = importHubGroups({ folders: [], order: [] }, ALL, hub)
    expect(importHubGroups(once, ALL, hub)).toBe(once)
  })

  test('a hub with no folders changes nothing', () => {
    const none = { folders: [], order: [] }
    expect(importHubGroups(none, ALL, { ...hub, groups: [], groupRanks: new Map() })).toBe(none)
  })
})
