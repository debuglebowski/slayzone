/**
 * Who may see and use a computer — the store-level (SQL) form.
 *
 * A computer is one OS user's environment: its `$HOME`, its credentials, its
 * ptys. Binding a task to someone else's computer is therefore CODE EXECUTION in
 * that person's account.
 *
 * On a hub, requests are decided by T-17's `canAccess` on the `computer` resource
 * (transport `computer-access.ts`, T-19): its owner, nobody else; an admin manages
 * (lists, renames, revokes) but never uses one. The predicate here is the same rule
 * as SQL, for store queries that take a viewer:
 *
 *   owner              — always, and nobody else (O-6: strictly private). An
 *                        unowned computer is nobody's; `visibility = 'hub'` and
 *                        `computer_grants` open nothing (they stay stored, inert).
 *   hub admin          — every computer, and only for MANAGEMENT: see
 *                        {@link ComputerViewer.isHubAdmin}
 *   no user            — everything: a hub without login (the desktop app's) has
 *                        one human and no identities.
 *
 * @module computers/server/visibility
 */

import { computerOwnershipChanged } from './ownership-generation'
import type { SlayzoneDb } from '@slayzone/platform'

export interface ComputerViewer {
  /** Null = unauthenticated. Only reachable on a supervised hub, where the
   *  Electron host owns the process and there is exactly one user. */
  userId: string | null
  /**
   * The viewer is a hub admin AND is managing computers: listing them, revoking,
   * deleting, changing visibility. Sees every computer for that.
   *
   * NEVER set it for a guard that puts work on a computer or reads from one
   * (binding a task, spawning, browsing files): an admin manages accounts and
   * machines and has no read path to anyone's sessions, prompts, files or computers
   * (O-4). Such a guard uses the plain viewer, where an admin is a user like any other.
   */
  isHubAdmin?: boolean
}

/**
 * SQL fragment + params for "computers this viewer may see".
 *
 * Returned rather than inlined so the list query and the single-row guard are
 * literally the same predicate — the failure mode worth designing against is a
 * list that hides a computer while a mutation still accepts its id.
 */
export function visibilityClause(viewer: ComputerViewer): { sql: string; params: unknown[] } {
  // A supervised hub has no user identity and exactly one human; gating there
  // would break the desktop app for no gain.
  if (!viewer.userId) return { sql: '1 = 1', params: [] }
  if (viewer.isHubAdmin) return { sql: '1 = 1', params: [] }
  return { sql: 'owner_user_id = ?', params: [viewer.userId] }
}

export async function listVisibleComputerIds(
  db: SlayzoneDb,
  viewer: ComputerViewer
): Promise<Set<string>> {
  const { sql, params } = visibilityClause(viewer)
  const rows = await db.all<{ id: string }>(
    `SELECT id FROM computers WHERE revoked_at IS NULL AND ${sql}`,
    params
  )
  return new Set(rows.map((r) => r.id))
}

export async function isComputerVisible(
  db: SlayzoneDb,
  computerId: string,
  viewer: ComputerViewer
): Promise<boolean> {
  const { sql, params } = visibilityClause(viewer)
  const row = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM computers WHERE id = ? AND ${sql}`,
    [computerId, ...params]
  )
  return (row?.n ?? 0) > 0
}

/**
 * Throw unless this viewer may bind work to that computer.
 *
 * Deliberately the same message whether the computer is invisible or absent: the
 * difference would tell an unauthorized caller that a given id exists.
 */
export async function assertComputerVisible(
  db: SlayzoneDb,
  computerId: string | null,
  viewer: ComputerViewer
): Promise<void> {
  // null = "unbind", which needs no permission — it can only ever narrow.
  if (computerId === null) return
  if (!(await isComputerVisible(db, computerId, viewer))) {
    throw new Error('no such computer, or you do not have access to it')
  }
}

/** Whether `userId` owns the computer. An unowned or absent computer is owned by no one. */
export async function isComputerOwnedBy(
  db: SlayzoneDb,
  computerId: string,
  userId: string
): Promise<boolean> {
  const row = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM computers WHERE id = ? AND owner_user_id = ?`,
    [computerId, userId]
  )
  return (row?.n ?? 0) > 0
}

/** Whether `userId` owns every computer on a machine (`host_id`), and there is one. */
export async function ownsEveryComputerOnHost(
  db: SlayzoneDb,
  hostId: string,
  userId: string
): Promise<boolean> {
  const row = await db.get<{ total: number; mine: number }>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN owner_user_id = ? THEN 1 ELSE 0 END), 0) AS mine
       FROM computers WHERE host_id = ?`,
    [userId, hostId]
  )
  return (row?.total ?? 0) > 0 && row?.total === row?.mine
}

/** Take ownership of an unowned computer. Never reassigns an owned one. */
export async function claimComputer(
  db: SlayzoneDb,
  computerId: string,
  userId: string
): Promise<boolean> {
  const res = await db.run(
    `UPDATE computers SET owner_user_id = ? WHERE id = ? AND owner_user_id IS NULL`,
    [userId, computerId]
  )
  const claimed = ((res as { changes?: number })?.changes ?? 0) > 0
  if (claimed) computerOwnershipChanged()
  return claimed
}

export async function setComputerVisibility(
  db: SlayzoneDb,
  computerId: string,
  visibility: 'private' | 'hub' | 'shared'
): Promise<void> {
  await db.run(`UPDATE computers SET visibility = ? WHERE id = ?`, [visibility, computerId])
}

export async function grantComputerAccess(
  db: SlayzoneDb,
  opts: {
    computerId: string
    userId: string
    grantedByUserId: string | null
    role?: 'use' | 'admin'
  }
): Promise<void> {
  await db.run(
    `INSERT INTO computer_grants (computer_id, user_id, role, granted_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(computer_id, user_id) DO UPDATE SET role = excluded.role`,
    [opts.computerId, opts.userId, opts.role ?? 'use', opts.grantedByUserId, Date.now()]
  )
}

export async function revokeComputerAccess(
  db: SlayzoneDb,
  computerId: string,
  userId: string
): Promise<void> {
  await db.run(`DELETE FROM computer_grants WHERE computer_id = ? AND user_id = ?`, [
    computerId,
    userId
  ])
}
