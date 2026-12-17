import { describe, expect, it } from 'vitest'
import { childReposOf } from './child-repos'
import type { RepoEntry } from './types'

const entry = (path: string, kind: RepoEntry['kind']): RepoEntry => ({
  path,
  name: path,
  kind,
  parentPath: null,
  isTaskBound: false,
  hasGitmodules: false
})

describe('childReposOf', () => {
  it("a project's child repos by name, without submodules", () => {
    expect(
      childReposOf([
        entry('/p/web', 'child-repo'),
        entry('/p/api', 'child-repo'),
        entry('/p/api/vendor/x', 'submodule')
      ])
    ).toEqual([
      { name: 'api', path: '/p/api' },
      { name: 'web', path: '/p/web' }
    ])
  })

  it('a project that is a repo itself has none (multi-repo mode off)', () => {
    expect(childReposOf([entry('/p', 'project-root'), entry('/p/sub', 'child-repo')])).toEqual([])
  })

  it("names a Windows computer's repo by its last segment", () => {
    expect(childReposOf([entry('C:\\p\\api', 'child-repo')])).toEqual([
      { name: 'api', path: 'C:\\p\\api' }
    ])
  })
})
