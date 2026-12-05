/**
 * buildTopLevelEntries / entriesToRefs — pure, no electron / better-sqlite3.
 */
import type { Project } from '@slayzone/projects-contracts'
import type { ProjectFolders } from '@slayzone/tabs-state'
import { describe, expect, test } from 'vitest'
import { buildTopLevelEntries, entriesToRefs } from './projectGrouping.js'

const proj = (id: string): Project => ({ id, name: id.toUpperCase() }) as Project
const folder = (id: string, projectIds: string[]) => ({
  id,
  name: '',
  collapsed: false,
  projectIds
})
const shape = (projects: Project[], f: ProjectFolders) =>
  buildTopLevelEntries(projects, f).map((e) => `${e.kind}:${e.id}`)

describe('buildTopLevelEntries', () => {
  test('no folders, nothing placed → the projects in the order given', () => {
    expect(shape([proj('a'), proj('b'), proj('c')], { folders: [], order: [] })).toEqual([
      'project:a',
      'project:b',
      'project:c'
    ])
  })

  test("folders and loose projects in the block's order; members in the folder's order", () => {
    const projects = [proj('top'), proj('m1'), proj('m2'), proj('tail')]
    const f = { folders: [folder('g1', ['m2', 'm1'])], order: ['top', 'g1', 'tail'] }
    expect(shape(projects, f)).toEqual(['project:top', 'group:g1', 'project:tail'])
    const g = buildTopLevelEntries(projects, f).find((e) => e.kind === 'group')
    expect(g?.kind === 'group' && g.projects.map((p) => p.id)).toEqual(['m2', 'm1'])
  })

  test('a filtered project list: a folder keeps only the shown members', () => {
    const f = { folders: [folder('g', ['a', 'b'])], order: ['g'] }
    const g = buildTopLevelEntries([proj('b')], f)[0]
    expect(g.kind === 'group' && g.projects.map((p) => p.id)).toEqual(['b'])
  })

  test('a member id with no project (erased, or a hub not connected) is not drawn', () => {
    const f = { folders: [folder('g', ['ghost', 'a'])], order: ['ghost2', 'g'] }
    const entries = buildTopLevelEntries([proj('a')], f)
    expect(entries.map((e) => `${e.kind}:${e.id}`)).toEqual(['group:g'])
    expect(entries[0].kind === 'group' && entries[0].projects.map((p) => p.id)).toEqual(['a'])
  })
})

describe('entriesToRefs', () => {
  test('flattens to {kind,id}', () => {
    const entries = buildTopLevelEntries([proj('a')], {
      folders: [folder('g', [])],
      order: ['a', 'g']
    })
    expect(entriesToRefs(entries)).toEqual([
      { kind: 'project', id: 'a' },
      { kind: 'group', id: 'g' }
    ])
  })
})
