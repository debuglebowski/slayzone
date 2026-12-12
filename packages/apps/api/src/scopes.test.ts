/**
 * The exhaustiveness guarantee `scopes.ts` is built around, plus the specific
 * classifications a security reviewer would want asserted by name.
 *
 * THIS IS THE LOAD-BEARING TEST. `SCOPE_POLICY` is deliberately a static map
 * with no router import (see its docstring) — this file is where that map is
 * cross-checked against the LIVE `appRouter`, so a procedure added anywhere in
 * the 32-router tree without being classified fails here, naming the exact
 * path. A vanished path (a rename, or the computer-rename kind of whole-surface
 * move) is caught the same way, from the other direction.
 */
import { describe, expect, test } from 'vitest'
import { appRouter } from './router'
import { SCOPE_POLICY, isPathAllowed, type Scope } from '@slayzone/transport/scopes'

const LIVE_PATHS = Object.keys(appRouter._def.procedures).sort()
const POLICY_PATHS = Object.keys(SCOPE_POLICY).sort()

describe('SCOPE_POLICY exhaustiveness', () => {
  test('every live procedure path is classified', () => {
    const missing = LIVE_PATHS.filter((p) => !POLICY_PATHS.includes(p))
    expect(missing, `unclassified paths (add to SCOPE_POLICY): ${missing.join(', ')}`).toEqual([])
  })

  test('no policy entry names a path that no longer exists', () => {
    const stale = POLICY_PATHS.filter((p) => !LIVE_PATHS.includes(p))
    expect(stale, `stale policy entries (remove from SCOPE_POLICY): ${stale.join(', ')}`).toEqual(
      []
    )
  })

  test('the live router and the policy map name the exact same paths', () => {
    // Belt-and-braces restatement of the two tests above as one equality — if
    // this ever passes while either of those fails, the harness itself is
    // broken, not the policy.
    expect(POLICY_PATHS).toEqual(LIVE_PATHS)
  })
})

/**
 * No `test*` procedure is reachable outside PLAYWRIGHT. This is independent of
 * scopes (a `full` principal is not gated by SCOPE_POLICY at all — see
 * `isPathAllowed`), so it is asserted here as a property of the LIVE ROUTER,
 * not of the policy. `pty.testExecutionContext` had no such gate before this
 * plan's Phase 0/1 work landed; this is the regression guard.
 */
describe('test-only procedures never reach a real caller', () => {
  test('SCOPE_POLICY denies every test* path to every scope', () => {
    const testPaths = LIVE_PATHS.filter((p) => /(^|\.)test[A-Z]/.test(p))
    expect(testPaths.length).toBeGreaterThan(0) // sanity: this suite still exists
    for (const p of testPaths) {
      expect(SCOPE_POLICY[p], `${p} must be 'never'`).toBe('never')
    }
  })
})

/** Explicit spot checks a reviewer would look for — named individually so a
 *  failure reads as "X is no longer denied", not just a diff. */
describe('SCOPE_POLICY — specific classifications', () => {
  const never: Array<[string, string]> = [
    ['pty.create', 'takes anyInput — an unvalidated spawn spec'],
    ['pty.kill', 'ends the host process'],
    ['pty.killTask', 'ends every host process of a task'],
    ['pty.setShellOverride', 'changes which binary a terminal launches'],
    ['chat.reset', 're-creates a session with an attacker-chosen mode + cwd'],
    ['task.startMainAgent', 'starts a process with flags/cwd a tasks-scoped session can write'],
    ['task.promoteMainAgent', 'changes the target of task-wide agent commands'],
    ['workspace.setAllowedRoots', 'mutates the filesystem sandbox itself'],
    ['app.browserRelay.serve', "receives arbitrary JS to run in this client's live browser tabs"],
    ['app.shell.openExternal', 'opens an arbitrary URL/path on the hub machine'],
    ['computers.mintJoinToken', 'mints a computer enrollment secret'],
    ['computers.setTaskComputer', 'chooses which computer a task runs on'],
    ['computers.setProjectDefaultComputer', 'chooses where new tasks run by default'],
    [
      'pty.warmSetProjectTabCounts',
      'makes the hub spawn warm shells for pty.create, which no scoped session can call'
    ]
  ]
  for (const [path, why] of never) {
    test(`${path} is never — ${why}`, () => {
      expect(SCOPE_POLICY[path]).toBe('never')
    })
  }

  test('every aiConfig.* procedure is never (provider API keys)', () => {
    const paths = LIVE_PATHS.filter((p) => p.startsWith('aiConfig.'))
    expect(paths.length).toBeGreaterThan(0)
    for (const p of paths) expect(SCOPE_POLICY[p], p).toBe('never')
  })

  test('fileEditor is files (task-confined), except the two that leave every root', () => {
    const paths = LIVE_PATHS.filter((p) => p.startsWith('fileEditor.'))
    expect(paths.length).toBeGreaterThan(0)
    // showInFinder opens the HOST's file manager; copyIn reads an arbitrary host path.
    const outsideAnyRoot = new Set(['fileEditor.showInFinder', 'fileEditor.copyIn'])
    for (const p of paths) {
      expect(SCOPE_POLICY[p], p).toBe(outsideAnyRoot.has(p) ? 'never' : 'files')
    }
  })

  test('no path outside fileEditor is files (the confinement only knows editor inputs)', () => {
    const files = LIVE_PATHS.filter((p) => SCOPE_POLICY[p] === 'files')
    for (const p of files) expect(p.startsWith('fileEditor.'), p).toBe(true)
  })

  test('every integrations.* procedure is never (credential-store backed)', () => {
    const paths = LIVE_PATHS.filter((p) => p.startsWith('integrations.'))
    expect(paths.length).toBeGreaterThan(0)
    for (const p of paths) expect(SCOPE_POLICY[p], p).toBe('never')
  })

  const agent: string[] = [
    'pty.write',
    'pty.submit',
    'pty.interrupt',
    'chat.start',
    'chat.conversationPreview'
  ]
  for (const path of agent) {
    test(`${path} is agent`, () => {
      expect(SCOPE_POLICY[path]).toBe('agent')
    })
  }

  const read: string[] = [
    'agentSessions.forTab',
    'computers.list',
    'computers.resolveTaskComputer',
    'computers.onStatusChange',
    // #164: the renderer reads its own UI state through these. Per user since T-16;
    // `internal` keys are never served, project keys are cut by the owner policy.
    'settings.get',
    'settings.getAll'
  ]

  for (const path of read) {
    test(`${path} is read`, () => {
      expect(SCOPE_POLICY[path]).toBe('read')
    })
  }
  // #164: per key — `settingsWriteProcedure` keeps every non-`user` key from a
  // scoped session (settings-admin.test.ts).
  test('settings.set is tasks', () => {
    expect(SCOPE_POLICY['settings.set']).toBe('tasks')
  })
})

describe('isPathAllowed', () => {
  test('a web session (read+tasks+agent) reads settings but cannot drive the warm pool (#164)', () => {
    const web = ['read', 'tasks', 'agent'] as const
    expect(isPathAllowed(web, 'settings.get')).toBe(true)
    expect(isPathAllowed(web, 'settings.getAll')).toBe(true)
    expect(isPathAllowed(web, 'pty.warmSetProjectTabCounts')).toBe(false)
  })

  const FULL: readonly Scope[] = ['full']
  const AGENT: readonly Scope[] = ['agent']
  const READ_TASKS: readonly Scope[] = ['read', 'tasks']

  test('full reaches a never-classified path (desktop/CLI unaffected)', () => {
    expect(isPathAllowed(FULL, 'pty.create')).toBe(true)
  })

  test('agent scope reaches pty.write but not pty.create', () => {
    expect(isPathAllowed(AGENT, 'pty.write')).toBe(true)
    expect(isPathAllowed(AGENT, 'pty.create')).toBe(false)
  })

  test('read+tasks does not reach an agent-only path', () => {
    expect(isPathAllowed(READ_TASKS, 'pty.write')).toBe(false)
    expect(isPathAllowed(READ_TASKS, 'task.create')).toBe(true)
  })

  test('an UNKNOWN path is refused for every scope EXCEPT full', () => {
    // full is defined as "skip the policy entirely", so it is the one caller
    // that survives a made-up path — every scoped principal must not, which is
    // exactly the fail-closed property a procedure added tomorrow relies on.
    expect(isPathAllowed(FULL, 'not.a.real.path')).toBe(true)
    expect(isPathAllowed(AGENT, 'not.a.real.path')).toBe(false)
    expect(isPathAllowed(READ_TASKS, 'not.a.real.path')).toBe(false)
  })

  test('no scopes at all reaches nothing, not even a read-classified path', () => {
    expect(isPathAllowed([], 'task.get')).toBe(false)
    expect(isPathAllowed([], 'hub.describe')).toBe(false)
    expect(isPathAllowed(['read'], 'hub.describe')).toBe(true)
  })
})
