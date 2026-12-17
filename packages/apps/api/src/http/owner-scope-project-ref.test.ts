// The owner check and the route's resolver must name the SAME project for a
// `--project <name|id>` reference: the role checked is the role on the project the
// route then acts on — never the best role among every name containing the ref.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import type { AccessRole, AccessScope } from '../access'
import { refRole } from './owner-scope'
import { resolveProjectRef } from './rest-api/resolve'

const h = await createTestHarness()
afterAll(() => h.cleanup())

const EXACT = 'aaaa0000-0000-4000-8000-000000000001'
const LONGER = 'bbbb0000-0000-4000-8000-000000000002'

function scopeWith(roles: Record<string, AccessRole>): AccessScope {
  const roleOf = (r: { id: string }) => roles[r.id] ?? null
  return {
    enforcing: true,
    userId: 'u1',
    roleOf,
    allows: () => true,
    prime: async () => undefined,
    allowsAll: async () => true,
    filter: async (rows) => [...rows],
    accessibleProjectIds: async () => Object.keys(roles),
    ownedProjectIds: async () => Object.keys(roles)
  } as AccessScope
}

const ref = { at: 'body.project', kind: 'project', match: 'projectRef' } as const

beforeEach(() => {
  h.db.exec('DELETE FROM tasks; DELETE FROM projects;')
  const add = h.db.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)')
  add.run(EXACT, 'SlayZone', '#000')
  add.run(LONGER, 'SlayZone Website', '#000')
})

describe('project references: exact name first, same answer for owner check and resolver', () => {
  test('the resolver picks the exact name over names containing it', async () => {
    expect(await resolveProjectRef(h.slayDb, 'slayzone')).toEqual({
      row: { id: EXACT, name: 'SlayZone' }
    })
  })

  test('a name only contained in several projects stays ambiguous', async () => {
    const r = await resolveProjectRef(h.slayDb, 'slay')
    expect('status' in r && r.status).toBe(400)
  })

  test('the role is the one on the exact-name project, not the best among the others', async () => {
    const scope = scopeWith({ [EXACT]: 'view', [LONGER]: 'manage' })
    expect(await refRole(h.slayDb, scope, ref, 'SlayZone')).toBe('view')
    expect(await refRole(h.slayDb, scope, ref, 'website')).toBe('manage')
  })
})
