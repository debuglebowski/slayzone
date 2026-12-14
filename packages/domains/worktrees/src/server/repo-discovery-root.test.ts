/**
 * Where repo discovery runs, and on which folder: one resolution for both.
 *
 * The client used to send the folder (the project's, on the TASK's computer) while the
 * hub routed by project (the PROJECT's computer): a Mac path walked on a Linux
 * computer, refused there (-32006) on every refetch.
 */
import { describe, expect, test } from 'vitest'
import { resolveDiscoveryRoot, type DiscoveryRootDeps } from './repo-discovery-root'

const db = {
  get: async <T>(sql: string, params: unknown[]): Promise<T | undefined> => {
    if (/FROM tasks/.test(sql) && params[0] === 'task-on-linux') return { project_id: 'proj' } as T
    return undefined
  }
} as never

/** Project `proj`: its default is the Mac; the task runs on the Linux computer. */
const folders: Record<string, string> = { mac: '/Users/me/dev/app', linux: '/home/me/app' }
const deps: DiscoveryRootDeps = {
  resolveComputer: async (target) =>
    target.computerId ?? (target.taskId === 'task-on-linux' ? 'linux' : 'mac'),
  projectRootOn: async (_db, projectId, computerId) =>
    projectId === 'proj' && computerId ? (folders[computerId] ?? null) : null
}

describe('resolveDiscoveryRoot', () => {
  test("a task: its computer, and the project's folder on that computer", async () => {
    expect(await resolveDiscoveryRoot(db, { taskId: 'task-on-linux' }, deps)).toEqual({
      computerId: 'linux',
      root: '/home/me/app'
    })
  })

  test('a folder the client sends is never used: the hub resolves it', async () => {
    expect(
      await resolveDiscoveryRoot(
        db,
        { taskId: 'task-on-linux', projectId: 'proj', projectPath: '/Users/me/dev/app' },
        deps
      )
    ).toEqual({ computerId: 'linux', root: '/home/me/app' })
  })

  test('a project: its computer, and its folder there', async () => {
    expect(await resolveDiscoveryRoot(db, { projectId: 'proj' }, deps)).toEqual({
      computerId: 'mac',
      root: '/Users/me/dev/app'
    })
  })

  test('no folder on that computer: no root', async () => {
    const none: DiscoveryRootDeps = { ...deps, projectRootOn: async () => null }
    expect(await resolveDiscoveryRoot(db, { taskId: 'task-on-linux' }, none)).toEqual({
      computerId: 'linux',
      root: null
    })
  })

  test('an unknown task: no root', async () => {
    expect((await resolveDiscoveryRoot(db, { taskId: 'gone' }, deps)).root).toBeNull()
  })
})
