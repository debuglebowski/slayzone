/**
 * Boot step: give the hub's unowned data to its first admin (T-16).
 *
 * `projects.owner_user_id` (migration v169) is NULL on every project that existed
 * before ownership, and on every project created while the hub ran without login
 * (no user on the request). The migration cannot fill it — the users live in the
 * auth database — so this does, on every boot of a hub that REQUIRES login:
 *
 *   - unowned projects → the first admin (`findFirstAdmin`: the oldest enabled
 *     admin, i.e. the person who ran the hub before it had users);
 *   - `user`-scoped rows of the global `settings` table (that person's open tabs,
 *     layout, filters, views) → the same admin's `user_settings`;
 *   - that person's views' artifacts (`view_artifact_owners` with no user) → the
 *     same admin's, so their views keep their files.
 *
 * Nothing is deleted or hidden: every project stays, now with an owner, and the
 * settings move rather than vanish. Idempotent — after the first run there is
 * nothing left to assign, and later runs change nothing and log nothing. One
 * `project.owner.backfill` audit line when anything changed, with the counts.
 *
 * A hub WITHOUT login (the desktop app's) is left alone: no request carries a user
 * there, ownership is never consulted (`mayAccessProject`), and its projects stay
 * NULL until login is turned on — at which boot this assigns them.
 *
 * Runs in `startServer` after the accounts are settled (`createHubAuth`'s
 * `ensureFirstAdmin`, then `ensureBootstrapOwner`) and before the hub listens, so
 * no request ever sees a project without an owner on a login hub.
 *
 * @module server/ownership-backfill
 */
import { findFirstAdmin, type HubAuth } from '@slayzone/hub-auth/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { securityEvent } from '@slayzone/platform/security-log'
import { assignUnownedProjects } from '@slayzone/projects/server'
import { adoptLegacyUserSettings } from '@slayzone/settings-core/server'
import { adoptLegacyPushDevices } from '@slayzone/push/server'
import { adoptLegacyOpenTabs } from '@slayzone/tabs-state/server'
import { adoptLegacyViewArtifacts } from '@slayzone/task-artifacts/server'

export interface OwnershipBackfillResult {
  /** Who received the data, or null when the hub has no admin yet. */
  ownerUserId: string | null
  /** Projects that got an owner. */
  projects: number
  /** Settings keys moved from the global table to the owner. */
  settings: number
  /** Open task tabs moved from the no-login user ('') to the owner. */
  openTabs: number
  /** Phones registered for push without login ('') moved to the owner. */
  pushDevices: number
  /** Views whose artifacts moved from no user to the owner. */
  viewArtifacts: number
}

export async function backfillOwnership(opts: {
  db: SlayzoneDb
  hubAuth: HubAuth | null
  /** The `SLAYZONE_HUB_REQUIRE_LOGIN` switch. Off → nothing to do. */
  requireLogin: boolean
  log?: (message: string) => void
}): Promise<OwnershipBackfillResult | null> {
  const { db, hubAuth, log } = opts
  // `assertAuthLoaded` (B11) refuses a login hub whose auth failed, so a null
  // hubAuth here means login is off.
  if (!opts.requireLogin || !hubAuth) return null

  // Computers are NOT backfilled (T-19): an unowned one is visible to admins only and
  // serves nobody (transport `computer-access.ts` says why). Name the count, since
  // each needs a re-enroll with a join token minted for its owner.
  const unownedComputers = await db.get<{ n: number }>(
    'SELECT count(*) AS n FROM computers WHERE owner_user_id IS NULL AND revoked_at IS NULL'
  )
  if ((unownedComputers?.n ?? 0) > 0) {
    log?.(
      `[ownership] ${unownedComputers!.n} computer(s) have no owner: visible to admins only ` +
        'and usable by nobody; re-enroll each with a join token minted for its owner'
    )
  }

  const owner = await findFirstAdmin(hubAuth)
  if (!owner) {
    // Only reachable with no human account at all (the bootstrap owner failed).
    // Nothing is lost by waiting: unowned projects are refused to everyone, not
    // shown to everyone, and the first boot with an admin assigns them.
    const row = await db.get<{ n: number }>(
      'SELECT count(*) AS n FROM projects WHERE owner_user_id IS NULL'
    )
    if ((row?.n ?? 0) > 0) {
      log?.(
        `[ownership] ${row!.n} project(s) have no owner and this hub has no admin yet; ` +
          'they go to the first admin at the next boot that has one'
      )
    }
    return {
      ownerUserId: null,
      projects: 0,
      settings: 0,
      openTabs: 0,
      pushDevices: 0,
      viewArtifacts: 0
    }
  }

  const projects = await assignUnownedProjects(db, owner)
  const settings = await adoptLegacyUserSettings(db, owner)
  const openTabs = await adoptLegacyOpenTabs(db, owner)
  const pushDevices = await adoptLegacyPushDevices(db, owner)
  const views = await adoptLegacyViewArtifacts(db, owner)
  const viewArtifacts = views.moved
  if (views.kept > 0)
    log?.(
      `[ownership] ${views.kept} view(s) of the hub without login kept their artifacts unassigned: ` +
        'the first admin already has artifacts in a view of the same id'
    )
  if (projects > 0 || settings > 0 || openTabs > 0 || pushDevices > 0 || viewArtifacts > 0) {
    securityEvent({
      event: 'project.owner.backfill',
      outcome: 'success',
      actor: null,
      targetKind: 'user',
      targetId: owner,
      detail: {
        projectCount: projects,
        settingCount: settings,
        openTabCount: openTabs,
        pushDeviceCount: pushDevices,
        viewArtifactOwnerCount: viewArtifacts
      }
    })
    log?.(
      `[ownership] assigned ${projects} unowned project(s), ${settings} setting(s), ${openTabs} open tab(s), ${pushDevices} phone(s) and ${viewArtifacts} view(s) with artifacts to the first admin`
    )
  }
  return { ownerUserId: owner, projects, settings, openTabs, pushDevices, viewArtifacts }
}
