/**
 * Computers on a hub with login (T-19): who may see, manage and use one, and whom a
 * computer may work for. Every decision is T-17's `canAccess` on the `computer`
 * resource (its owner, nobody else) — this module only adds the admin's MANAGEMENT
 * view on top, so there is still one access function.
 *
 *   use     bind a task or project to it, spawn on it, browse its files, change its
 *           allowed roots: its owner only (`canAccess` computer). An admin is no
 *           exception — that would be code execution in someone else's account (O-6).
 *   manage  see it in a list (metadata only), rename, revoke, delete: its owner or an
 *           admin. Un-revoking is the admin's alone (`computers.unrevoke`).
 *   serve   the work a computer does — a task's agent, a project's warm agent — must
 *           be its OWNER's: `canAccess` asked as the computer's owner about that task
 *           or project. Not just "visible to the caller": a caller acting on their own
 *           task still cannot have it run on a computer that belongs to someone else.
 *
 * An unowned computer (enrolled with a token nobody was recorded minting, e.g. on a
 * hub that ran without login) is visible to admins only and serves nobody: the hub
 * cannot know whose machine it is, and giving it to the first admin or the first
 * claimant would hand one of them a shell in an account that may not be theirs. The
 * fix is a re-enroll with a token minted for its owner.
 *
 * Without login (the desktop app's hub) every answer is yes, before any query.
 *
 * @module api/computer-access
 */
import type { SlayzoneDb } from '@slayzone/platform'
import { computerOwnershipGeneration } from '@slayzone/computers/server'
import { canAccess, resource, type AccessRequest, type OwnedResource } from './access'
import type { PrincipalRole } from '@slayzone/trpc-server'

/** A request that may MANAGE computers: the facts `canAccess` needs, plus the role. */
export interface ComputerManagerRequest extends AccessRequest {
  readonly role?: PrincipalRole | null
}

/** Whether the request may use this computer: bind work to it, browse it. Owner only. */
export function mayUseComputer(
  db: SlayzoneDb,
  req: AccessRequest,
  computerId: string
): Promise<boolean> {
  return canAccess(db, req, resource('computer', computerId))
}

/**
 * How long the keystroke cache reuses a "yes, it is theirs". A change of owner drops
 * it at once ({@link computerOwnershipGeneration}); this only bounds a change made
 * some other way.
 */
export const OWNED_COMPUTER_TTL_MS = 60_000
const OWNED_COMPUTER_CACHE_MAX = 10_000

/** {@link mayUseComputer} for one database, reusing a yes: see {@link createComputerUseCache}. */
export type ComputerUseCache = (req: AccessRequest, computerId: string) => Promise<boolean>

/**
 * {@link mayUseComputer} for the hub → computer path, asked before every request
 * there (each keystroke of a terminal). Bound to ONE database and owned by its caller
 * (the hub's computer placement), never module state: an answer can only come from
 * the database it was read from. A yes is reused per user and computer until its
 * ownership changes or the TTL passes; a no is never reused (a computer enrolled or
 * claimed a moment ago works at once). Management and every other decision read the
 * owner fresh ({@link mayManageComputer}, {@link mayUseComputer}).
 */
export function createComputerUseCache(db: SlayzoneDb): ComputerUseCache {
  /** `userId\0computerId` → when a yes was decided, under `seenGeneration`. */
  const owned = new Map<string, number>()
  let seenGeneration = computerOwnershipGeneration()
  return async (req, computerId) => {
    if (!req.authRequired) return true
    if (!req.principal) return false
    const generation = computerOwnershipGeneration()
    if (generation !== seenGeneration) {
      owned.clear()
      seenGeneration = generation
    }
    const key = `${req.principal.userId}\u0000${computerId}`
    const at = owned.get(key)
    if (at !== undefined && Date.now() - at < OWNED_COMPUTER_TTL_MS) return true
    const allowed = await mayUseComputer(db, req, computerId)
    // Not over a change made while this was asked.
    if (allowed && computerOwnershipGeneration() === generation) {
      if (owned.size >= OWNED_COMPUTER_CACHE_MAX) owned.clear()
      owned.set(key, Date.now())
    } else if (!allowed) {
      owned.delete(key)
    }
    return allowed
  }
}

/**
 * Whether the request may manage this computer: its owner, or an admin (who sees
 * every existing computer, unowned ones included, for management only).
 */
export async function mayManageComputer(
  db: SlayzoneDb,
  req: ComputerManagerRequest,
  computerId: string
): Promise<boolean> {
  if (!req.authRequired) return true
  if (!req.principal) return false
  if (req.role === 'admin') {
    return (await db.get('SELECT 1 FROM computers WHERE id = ?', [computerId])) !== undefined
  }
  return mayUseComputer(db, req, computerId)
}

/** The rows of a computer list this request may see (management view). */
export async function filterManagedComputers<T extends { id: string }>(
  db: SlayzoneDb,
  req: ComputerManagerRequest,
  rows: readonly T[]
): Promise<T[]> {
  if (!req.authRequired) return [...rows]
  if (!req.principal) return []
  if (req.role === 'admin') return [...rows]
  const out: T[] = []
  for (const row of rows) if (await mayUseComputer(db, req, row.id)) out.push(row)
  return out
}

/** Who owns a computer; null when unowned or missing. */
export async function computerOwnerOf(db: SlayzoneDb, computerId: string): Promise<string | null> {
  const row = await db.get<{ owner_user_id: string | null }>(
    'SELECT owner_user_id FROM computers WHERE id = ?',
    [computerId]
  )
  return row?.owner_user_id ?? null
}

/**
 * Whether this computer may do `work` (a task, a project, an agent session): is its
 * OWNER the work's owner? A task or project is asked as `taskOwner` / `projectOwner`
 * (T-100): a member of a shared project may SEE the task, but its agents never run on
 * the member's computer, nor the member's on the owner's. An unowned computer serves
 * nothing on a hub with login.
 */
export async function computerServes(
  db: SlayzoneDb,
  authRequired: boolean,
  computerId: string,
  work: OwnedResource
): Promise<boolean> {
  if (!authRequired) return true
  const owner = await computerOwnerOf(db, computerId)
  // Running a task / a project's work as one's own (T-100): its owner may edit it.
  const need = work.kind === 'taskRunner' || work.kind === 'projectRunner' ? 'edit' : 'view'
  return canAccess(
    db,
    { authRequired, principal: owner ? { userId: owner } : null },
    ownerWork(work),
    need
  )
}

/** The owner-only kind of a piece of work (T-100); other kinds are owner-only already. */
function ownerWork(work: OwnedResource): OwnedResource {
  if (work.kind === 'task') return { kind: 'taskOwner', id: work.id }
  if (work.kind === 'project') return { kind: 'projectOwner', id: work.id }
  return work
}
