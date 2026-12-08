import { describe, expect, test } from 'vitest'
import { resolveRepoPath } from './resolve-repo'
import type { DetectedRepo } from './types'

const SANDBOX = '/sandbox/workspace'
const api: DetectedRepo = { name: 'api', path: `${SANDBOX}/api`, kind: 'child-repo' }
const web: DetectedRepo = { name: 'web', path: `${SANDBOX}/web`, kind: 'child-repo' }
const children = [api, web]

describe('resolveRepoPath', () => {
  test.each([
    {
      when: 'a folder without child repos, nothing saved',
      args: [SANDBOX, [], null] as const,
      want: { path: SANDBOX, stale: false }
    },
    {
      when: 'a folder without child repos, a name saved anyway',
      args: [SANDBOX, [], 'api'] as const,
      want: { path: SANDBOX, stale: false }
    },
    {
      when: 'the saved name is one of the child repos',
      args: [SANDBOX, children, 'web'] as const,
      want: { path: web.path, stale: false }
    },
    {
      when: 'the saved name is gone (renamed or deleted repo)',
      args: [SANDBOX, children, 'mobile'] as const,
      want: { path: api.path, stale: true }
    },
    {
      // Regression: a project with child repos but no pick must not land in the first child.
      when: 'child repos exist but no name was ever saved',
      args: [SANDBOX, children, null] as const,
      want: { path: SANDBOX, stale: false }
    },
    {
      when: 'no project folder, no child repos',
      args: [null, [], null] as const,
      want: { path: null, stale: false }
    },
    {
      when: 'no project folder, child repos, no name saved',
      args: [null, children, null] as const,
      want: { path: null, stale: false }
    }
  ])('$when', ({ args: [folder, repos, name], want }) => {
    expect(resolveRepoPath(folder, [...repos], name)).toEqual(want)
  })

  test('the stale fallback follows detection order', () => {
    expect(resolveRepoPath(SANDBOX, [web, api], 'gone')).toEqual({ path: web.path, stale: true })
  })
})
