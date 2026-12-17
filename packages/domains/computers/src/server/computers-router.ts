import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import {
  currentSecurityContext,
  securityEvent,
  type SecurityEventName,
  type SecurityOutcome
} from '@slayzone/platform/security-log'
import {
  DIRECT_EXTEND_MAX_GRANTS,
  DIRECT_RTC_MAX_SDP,
  type DirectLinkExtendResult,
  type DirectLinkIssueResult,
  type DirectRtcConnectResult
} from '../shared/direct-link'
import { TRPCError } from '@trpc/server'
import { parseComputerHealth } from '@slayzone/computer-transport/shared'
import {
  router,
  publicProcedure,
  getAuthGate,
  adminOnlyTrpcError,
  callerIsNotAdmin,
  type TrpcContext
} from '@slayzone/trpc-server'
import { getComputersDeps, getComputersDepsOrNull } from './computers-deps'
import {
  getComputersRouterDeps,
  notifyComputerBindingChanged,
  type ComputerManagerAccess
} from './computers-router-deps'
import { decideJoinTokenMint, isJoinTokenForbidden } from './join-token-policy'
import {
  getComputerUpgradeStatuses,
  listComputers as storeListComputers,
  revokeComputer as storeRevokeComputer,
  unrevokeComputer as storeUnrevokeComputer,
  deleteComputer as storeDeleteComputer,
  setProjectDefaultComputer as storeSetProjectDefaultComputer,
  setTaskComputer as storeSetTaskComputer,
  assertTaskMovable,
  TaskFoldersElsewhereError,
  resolveTaskComputerId as storeResolveTaskComputerId,
  getComputer as storeGetComputer,
  setComputerDisabled as storeSetComputerDisabled,
  renameComputer as storeRenameComputer,
  replaceComputer as storeReplaceComputer
} from './store'
import { listComputerTakeovers, replaceRefusal } from './takeovers'
import {
  computerDisabledError,
  computerHasRunningWorkError,
  computerIsLocalError,
  computerNameReservedError,
  isComputerStateError,
  type ComputerStateError
} from './computer-state-errors'
import { DEFAULT_LOCAL_COMPUTER_NAME } from '../shared/types'
import { mintJoinToken as storeMintJoinToken } from './join-tokens'
import {
  machinesByHostId as storeMachinesByHostId,
  renameMachine as storeRenameMachine
} from './machines'
import {
  ownsEveryComputerOnHost,
  claimComputer as storeClaimComputer,
  setComputerVisibility as storeSetComputerVisibility
} from './visibility'

/**
 * Audit line for a change to who can use a computer (T-03). The acting user, peer
 * address and procedure come from the request context `publicProcedure` sets.
 */
function auditComputer(
  event: SecurityEventName,
  computerId: string,
  outcome: SecurityOutcome = 'success',
  detail?: Record<string, unknown>
): void {
  securityEvent({ event, outcome, targetKind: 'computer', targetId: computerId, detail })
}

/**
 * Computers router — the tRPC surface over the hub/computer-split computer (hub side).
 *
 * Two dependency classes, deliberately separated so the router keeps working
 * before the async computer init resolves:
 *
 *  - Pure computer-binding CRUD (`list` store rows, `setTaskComputer`,
 *    `setProjectDefaultComputer`, `revokeComputer`) goes straight through `ctx.db`
 *    against the v149 computer tables. These never need the live gateway, so they
 *    work regardless of computer-init timing.
 *  - Live-computer operations (`list` connection-status merge, `mintJoinToken`)
 *    read the injected `ComputersDeps` (the gateway + hub URL).
 *    `list` degrades gracefully when the gateway isn't wired (store rows with a
 *    `connected: false` status); `mintJoinToken` REQUIRES it and throws a clear
 *    error before the listener has bound — minting a token for a hub that isn't
 *    listening would hand a computer an un-dialable URL.
 *
 * Follows the `processesRouter` conventions: `ctx.db`, `publicProcedure`, zod
 * inputs. `@slayzone/api` mounts it at `computers`.
 */

/**
 * The request as a computer MANAGER (T-19, api's `computer-access.ts` through the
 * router seam): the owner, or an admin, who sees every computer for management only.
 * Binding work to a computer is not management: `setTaskComputer` /
 * `setProjectDefaultComputer` are id-checked by the owner gate (`computer` in
 * owner-policy.ts — the owner only), so the admin role opens no path to run on, or
 * read from, another user's computer.
 */
const managerAccessOf = (
  ctx: Pick<TrpcContext, 'db' | 'principal' | 'dataRoot'>
): ComputerManagerAccess => getComputersRouterDeps().managerAccessFor(ctx)

const noSuchComputer = (): Error => new Error('no such computer, or you do not have access to it')

/** A computer-state refusal as tRPC carries it (`data.appCode` = its code). */
const stateRefusal = (
  code: 'BAD_REQUEST' | 'PRECONDITION_FAILED',
  cause: ComputerStateError
): TRPCError => new TRPCError({ code, message: cause.message, cause })

/** Refuse binding work to a computer that is missing or disabled. */
async function requireBindable(
  ctx: Pick<TrpcContext, 'db'>,
  computerId: string | null
): Promise<void> {
  if (computerId === null) return
  const row = await storeGetComputer(ctx.db, computerId)
  if (!row) throw noSuchComputer()
  if (row.disabled_at != null) {
    throw stateRefusal('PRECONDITION_FAILED', computerDisabledError(row.name))
  }
}

/** The desktop app's own computer on its own hub, which is never disabled or deleted. */
const isProtectedLocal = (computerId: string): boolean =>
  (getComputersDepsOrNull()?.localComputerId ?? null) === computerId

/**
 * Lifecycle of someone else's computer, or an unowned one, is the admin's (T-15,
 * `CONDITIONAL_ADMIN`): a user may revoke, delete or re-scope only their own. The
 * same message for a missing id as for one that is not the caller's.
 */
async function requireManager(
  ctx: Pick<TrpcContext, 'db' | 'principal' | 'dataRoot'>,
  path: string,
  computerId: string
): Promise<void> {
  if (!(await managerAccessOf(ctx).mayManage(computerId))) {
    // An admin manages every computer there is, so for one it is simply missing.
    throw callerIsNotAdmin(ctx) ? adminOnlyTrpcError(path) : noSuchComputer()
  }
  if (!(await storeGetComputer(ctx.db, computerId))) throw noSuchComputer()
}

const itemFaultRefSchema = z.object({
  computerId: z.string().nullable(),
  origin: z.enum(['hub', 'computer']),
  source: z.enum(['ledger', 'quarantine']),
  pass: z.string().min(1).max(128),
  key: z.string().min(1).max(512)
})

/** A computer's faults are its manager's; the hub's own (`null`) are the admin's. */
async function requireFaultScope(
  ctx: Pick<TrpcContext, 'db' | 'principal' | 'dataRoot'>,
  path: string,
  computerId: string | null
): Promise<void> {
  if (computerId !== null) return requireManager(ctx, path, computerId)
  if (callerIsNotAdmin(ctx)) throw adminOnlyTrpcError(path)
}

/** A direct-link target: a computer target (task, optionally its computer) plus the
 *  session or tab in it, owner-checked like every computer target (G2). */
const directIssueTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pty'),
    sessionId: z.string().min(1).max(200),
    taskId: z.string().min(1).max(200),
    computerId: z.string().min(1).max(200).optional()
  }),
  z.object({
    kind: z.literal('chat'),
    tabId: z.string().min(1).max(200),
    taskId: z.string().min(1).max(200),
    computerId: z.string().min(1).max(200).optional()
  })
])

export const computersRouter = router({
  /**
   * All non-revoked computers from the store, each annotated with live status from
   * the computer gateway (when wired). A computer in the store but not currently dialed
   * in reports `connected: false`.
   *
   * `connected` = socket open. `usable` = socket open AND heard from inside the
   * heartbeat window — that is the flag to gate work on. They differ while a computer
   * has gone silent but its watchdog has not reaped it yet, and `connected` alone
   * previously let a caller conclude a computer was available when it was not.
   */
  list: publicProcedure
    .input(z.object({ includeRevoked: z.boolean().optional() }).optional())
    .query(async ({ ctx, input }) => {
      // Revoked rows are RETURNED, not hidden: revoking is a deliberate act and the
      // row is how you undo it. The client dims and sorts them last.
      const rows = await storeListComputers(ctx.db, {
        includeRevoked: input?.includeRevoked ?? true
      })
      // The management view (T-19): the caller's own computers, or every one for an
      // admin — the same decision the lifecycle mutations below take, so the list
      // never shows a computer they would refuse or hides one they would accept.
      // Active rows only, as before T-19: the visibility predicate this replaces
      // never listed a revoked computer, whatever `includeRevoked` said.
      const visible = new Set(
        (await managerAccessOf(ctx).filterManaged(rows.filter((r) => r.revoked_at === null))).map(
          (r) => r.id
        )
      )
      // One query for the whole list rather than a join per row: the machine is
      // decoration, and a computer with no host id is legitimately ungrouped.
      const machines = await storeMachinesByHostId(ctx.db)
      const upgrades = await getComputerUpgradeStatuses(ctx.db)
      // The agent state survives a computer restart even when its in-memory
      // inventory is gone. Keep the persisted count visible until those tabs wake.
      const hibernated = new Map(
        (
          await ctx.db.all<{ computer_id: string; count: number }>(
            `SELECT o.computer_id, COUNT(*) AS count
             FROM terminal_tabs t
             JOIN chat_tab_bindings b ON b.tab_id = t.id
             JOIN chat_ownership o ON o.id = b.conversation_id
            WHERE t.agent_state = 'auto_stopped' AND o.state = 'active'
            GROUP BY o.computer_id`
          )
        ).map((r) => [r.computer_id, r.count])
      )
      const deps = getComputersDepsOrNull()
      const gateway = deps?.getGateway()
      const live = gateway?.listComputers() ?? []
      const liveById = new Map(live.map((r) => [r.computerId, r]))
      const usableIds = new Set((gateway?.listUsableComputers() ?? []).map((r) => r.computerId))
      const localComputerId = deps?.localComputerId ?? null
      return rows
        .filter((row) => visible.has(row.id))
        .map((row) => {
          const conn = liveById.get(row.id)
          const health = parseComputerHealth(row.health_json)
          return {
            id: row.id,
            name: row.name,
            platform: row.platform,
            version: row.version,
            upgradeStatus: upgrades.get(row.id) as
              | (import('../shared/upgrade-status').ComputerUpgradeStatus & { reportedAt: number })
              | undefined,
            capabilities: parseCapabilities(row.capabilities_json),
            lastSeenAt: row.last_seen_at,
            ...(health
              ? {
                  health: {
                    ...health,
                    hibernated: Math.max(health.hibernated, hibernated.get(row.id) ?? 0)
                  }
                }
              : {}),
            createdAt: row.created_at,
            connected: conn !== undefined,
            usable: usableIds.has(row.id),
            ...(conn?.recovering ? { recovering: true } : {}),
            connectedAt: conn?.connectedAt ?? null,
            revokedAt: row.revoked_at,
            // Enrolled and connected, but given no new work (`setDisabled`).
            disabledAt: row.disabled_at ?? null,
            // This hub's own co-located computer (`resolveTaskComputer`'s
            // `onHubMachine`, per row) — so a client tells "runs on the hub's machine"
            // from one list instead of a query per task.
            onHubMachine: localComputerId !== null && row.id === localComputerId,
            // `hostId`, never a machine id: a merge destroys the losing row, so a
            // client holding one could act on an id that no longer exists. The host
            // id survives on the winner.
            machine: row.host_id
              ? (() => {
                  const m = machines.get(row.host_id)
                  return m ? { hostId: m.host_id, name: m.name } : null
                })()
              : null
          }
        })
    }),

  /**
   * Mint a single-use enrollment token. The token embeds the hub's computer WS URL
   * (sourced from the injected deps), so it can only be minted once the hub
   * listener has bound. It carries no certificate pin: the hub does not terminate
   * TLS, so a computer verifies the front end's certificate the normal way.
   *
   * `hubUrl` is returned alongside the token so a client can tell whether the
   * token is usable off-box (see `isLoopbackComputerUrl`) WITHOUT decoding it —
   * `decodeJoinToken` needs `Buffer`, which the renderer does not have. It is not
   * a secret: it is embedded in the token the caller already receives in full.
   * The REST twin has always returned it; this closes that shape gap.
   *
   * WHO IT IS FOR (T-20 + self-enroll, `join-token-policy.ts`): on a hub with login
   * every user mints for themselves (no `forUser`, or their own); only an admin may
   * name someone else — an account id or email of an enabled account, which owns the
   * computer that redeems the token. Without login, as before: no user, an unowned
   * computer. `ttlMs` at most 1 hour.
   */
  mintJoinToken: publicProcedure
    .input(
      z.object({
        label: z.string().min(1),
        ttlMs: z.number().int().positive().optional(),
        forUser: z.string().max(320).optional()
      })
    )
    .mutation(async ({ ctx, input }) => {
      const deps = getComputersDeps()
      const decision = await decideJoinTokenMint({
        loginRequired: getAuthGate(),
        forUser: input.forUser,
        ttlMs: input.ttlMs,
        caller: ctx.principal?.userId
          ? { userId: ctx.principal.userId, isAdmin: ctx.principal.role === 'admin' }
          : null,
        findAccount: deps.findAccount
      })
      if (!decision.ok) {
        throw new TRPCError({
          code: isJoinTokenForbidden(decision.error.code) ? 'FORBIDDEN' : 'BAD_REQUEST',
          message: decision.error.message,
          cause: decision.error
        })
      }
      const hubUrl = deps.getHubUrl()
      if (!hubUrl) {
        throw new Error('cannot mint join token — the computer listener has not bound its URL yet')
      }
      const minted = await storeMintJoinToken(ctx.db, {
        hubUrl,
        ttlMs: decision.ttlMs,
        label: input.label,
        mintedByUserId: ctx.principal?.userId ?? null,
        // The named user, or null on a hub without login (the normal local case),
        // which leaves the computer honestly unowned rather than attributed to a guess.
        ownerUserId: decision.ownerUserId
      })
      return {
        id: minted.id,
        token: minted.token,
        label: minted.label,
        createdAt: minted.created_at,
        expiresAt: minted.expires_at,
        hubUrl
      }
    }),

  /**
   * Pin a task to a computer (`null` = inherit the project default).
   *
   * Binding a task to a computer is code execution in that computer's $HOME. On a hub
   * with login the owner gate checks both ids before this runs (owner-policy.ts): the
   * task and the computer must both be the caller's, so the computer is the task
   * owner's. `null` (unbind) names no computer and can only narrow.
   */
  setTaskComputer: publicProcedure
    .input(z.object({ taskId: z.string(), computerId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await requireBindable(ctx, input.computerId)
      await getComputersDepsOrNull()?.assertTaskRebind?.(input.taskId, input.computerId)
      // Its folder exists only on the computer holding it (robustness plan §9, 7e).
      const me = ctx.principal?.userId ?? null
      await assertTaskMovable(ctx.db, input.taskId, input.computerId, me).catch(
        (error: unknown) => {
          if (error instanceof TaskFoldersElsewhereError)
            throw new TRPCError({ code: 'PRECONDITION_FAILED', message: error.message })
          throw error
        }
      )
      // The caller's own workspace on the task (T-100): the task row when they created it.
      await storeSetTaskComputer(ctx.db, input.taskId, input.computerId, me)
      notifyComputerBindingChanged({ taskId: input.taskId })
      return { ok: true as const }
    }),

  /** Set a project's default computer (`null` = no explicit default; exec falls back
   *  to the connected default computer). Checked like {@link setTaskComputer}. */
  setProjectDefaultComputer: publicProcedure
    .input(z.object({ projectId: z.string(), computerId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await requireBindable(ctx, input.computerId)
      await storeSetProjectDefaultComputer(ctx.db, input.projectId, input.computerId)
      notifyComputerBindingChanged({ projects: true })
      return { ok: true as const }
    }),

  /**
   * A short-lived capability to reach a terminal session or chat tab directly on the
   * computer that holds it (docs/direct-link.md). The owner gate has checked the
   * session/tab before this runs; the hub's issuer adds the placement gate and the
   * reachability rule. `available: false` means "use the hub relay", never an error.
   */
  issueDirectLink: publicProcedure
    .input(
      z.object({
        // A computer target (task, optionally its computer) plus the session or tab
        // in it: owner-checked like every computer target (G2).
        target: directIssueTargetSchema,
        // What the client can use. Absent (an older client): WebSocket only.
        transports: z
          .array(z.enum(['ws', 'webrtc']))
          .max(2)
          .optional()
      })
    )
    .mutation(async ({ ctx, input }): Promise<DirectLinkIssueResult> => {
      const issue = getComputersDepsOrNull()?.issueDirectLink
      if (!issue) return { available: false, reason: 'unsupported' }
      return issue(
        input.target,
        { userId: ctx.principal?.userId ?? null, ip: currentSecurityContext()?.ip ?? null },
        input.transports ? { transports: input.transports } : {}
      )
    }),

  /**
   * Renew direct-link grants the caller holds (docs/direct-link.md): the same grants
   * live on, re-gated, with one frame per computer. Each target is owner-checked like
   * `issueDirectLink`'s. One result per grant, in order; not extended means "issue a
   * new one", never an error.
   */
  extendDirectLinks: publicProcedure
    .input(
      z.object({
        grants: z
          .array(z.object({ grantId: z.string().min(1).max(200), target: directIssueTargetSchema }))
          .min(1)
          .max(DIRECT_EXTEND_MAX_GRANTS)
      })
    )
    .mutation(async ({ ctx, input }): Promise<DirectLinkExtendResult[]> => {
      const extend = getComputersDepsOrNull()?.extendDirectLinks
      if (!extend) {
        return input.grants.map((g) => ({
          grantId: g.grantId,
          extended: false as const,
          reason: 'unknown' as const
        }))
      }
      return extend(input.grants, {
        userId: ctx.principal?.userId ?? null,
        ip: currentSecurityContext()?.ip ?? null
      })
    }),

  /**
   * Broker a WebRTC offer for a direct-link grant the caller holds (docs/direct-link.md):
   * the hub sends it to the grant's computer over that computer's authenticated link
   * and returns the computer's answer. `ok: false` means "use the hub relay".
   */
  directRtcConnect: publicProcedure
    .input(
      z.object({
        grantId: z.string().min(1).max(200),
        sdp: z.string().min(1).max(DIRECT_RTC_MAX_SDP)
      })
    )
    .mutation(async ({ ctx, input }): Promise<DirectRtcConnectResult> => {
      const connect = getComputersDepsOrNull()?.directRtcConnect
      if (!connect) return { ok: false, reason: 'refused' }
      return connect(input.grantId, input.sdp, {
        userId: ctx.principal?.userId ?? null,
        ip: currentSecurityContext()?.ip ?? null
      })
    }),

  /**
   * Effective computer for a task (task binding → project default → null), and
   * whether that is this hub's own co-located computer (`onHubMachine`; null resolves
   * to it when the hub has one) — how a client tells "the terminal is on my machine".
   */
  resolveTaskComputer: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(async ({ ctx, input }) => {
      const computerId = await storeResolveTaskComputerId(
        ctx.db,
        input.taskId,
        ctx.principal?.userId ?? null
      )
      const localComputerId = getComputersDepsOrNull()?.localComputerId ?? null
      const onHubMachine =
        localComputerId !== null && (computerId ?? localComputerId) === localComputerId
      return { computerId, onHubMachine }
    }),

  /**
   * Name a machine (`null` clears it).
   *
   * Keyed on HOST ID, never a machine id. Two rows can merge between a render and
   * a click, which deletes one of the ids the client was holding; the host id is
   * what survives on the winner.
   */
  renameMachine: publicProcedure
    .input(z.object({ hostId: z.string().min(1), name: z.string().trim().max(64).nullable() }))
    .mutation(async ({ ctx, input, path }) => {
      // A machine shared with anyone else, or unowned, is the admin's to name (T-15).
      if (callerIsNotAdmin(ctx)) {
        const userId = ctx.principal?.userId
        if (!userId || !(await ownsEveryComputerOnHost(ctx.db, input.hostId, userId))) {
          throw adminOnlyTrpcError(path)
        }
      }
      await storeRenameMachine(ctx.db, input.hostId, input.name)
      return { ok: true as const }
    }),

  /**
   * Take ownership of an UNOWNED computer. Never reassigns an owned one.
   *
   * REFUSED on a hub with login (T-19). There every computer gets its owner at enroll
   * — the user its join token was minted for — and an unowned one is visible to
   * admins only and serves nobody (`computer-access.ts`). Claiming would let whoever
   * asks first take a shell in an account that may not be theirs; the hub cannot
   * know whose machine it is. Re-enroll it with a token minted for its owner instead.
   */
  claim: publicProcedure
    .input(z.object({ computerId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      if (getAuthGate()) {
        auditComputer('computer.claim', input.computerId, 'denied', { reason: 'login_hub' })
        throw new TRPCError({
          code: 'FORBIDDEN',
          message:
            'claiming a computer is off on a hub with login: re-enroll it with a join token ' +
            'minted for its owner'
        })
      }
      const userId = ctx.principal?.userId
      if (!userId) throw new Error('sign in to claim a computer')
      const claimed = await storeClaimComputer(ctx.db, input.computerId, userId)
      // Not claimed = it already has an owner, and claiming never reassigns one.
      auditComputer('computer.claim', input.computerId, claimed ? 'success' : 'denied')
      return { claimed }
    }),

  /**
   * Private, or visible to everyone on this hub. The owner or an admin.
   *
   * On a hub with login a computer is private, full stop (O-6, T-19): only `private`
   * is accepted there, because any other value would claim to open a machine that
   * the access rule (`canAccess`, owner only) keeps closed.
   */
  setVisibility: publicProcedure
    .input(z.object({ computerId: z.string(), visibility: z.enum(['private', 'hub', 'shared']) }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      if (getAuthGate() && input.visibility !== 'private') {
        auditComputer('computer.visibility.set', input.computerId, 'denied', {
          visibility: input.visibility
        })
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'computers are private on a hub with login'
        })
      }
      await storeSetComputerVisibility(ctx.db, input.computerId, input.visibility)
      auditComputer('computer.visibility.set', input.computerId, 'success', {
        visibility: input.visibility
      })
      return { ok: true as const }
    }),

  /**
   * Clear a revocation. An admin's alone on a hub with login (T-19, `admin-policy.ts`):
   * it re-trusts a credential, and the revocation may have been the admin's response
   * to a lost machine or the side effect of disabling its owner (T-12) — neither is the
   * owner's to undo.
   *
   * Not enough on its own to bring the computer back: revoking made its next
   * `hello` fatal, so the process exited and its supervisor latched. Un-revoking
   * is half a RE-INVITE — the caller mints a fresh join token and hands it over.
   */
  unrevoke: publicProcedure
    .input(z.object({ computerId: z.string() }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      await storeUnrevokeComputer(ctx.db, input.computerId)
      auditComputer('computer.unrevoke', input.computerId)
      return { ok: true as const }
    }),

  /**
   * Delete a computer and everything pointing at it.
   *
   * Bindings are NULLed rather than repointed — there is no survivor — and
   * placements and grants go with it. The columns carry no foreign keys, so
   * nothing does this for us and a dangling id resolves to a dead machine at
   * exec time.
   */
  delete: publicProcedure
    .input(z.object({ computerId: z.string() }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      if (isProtectedLocal(input.computerId)) {
        throw stateRefusal('BAD_REQUEST', computerIsLocalError('deleted'))
      }
      await storeDeleteComputer(ctx.db, input.computerId)
      // Its open socket would otherwise keep it in the usable set until it re-dialed.
      getComputersDepsOrNull()?.getGateway()?.disconnect?.(input.computerId, 'computer deleted')
      auditComputer('computer.delete', input.computerId)
      return { ok: true as const }
    }),

  /**
   * Re-enrolled computers to offer for replacement: a computer holds chats the hub
   * assigns to another, registered computer that is offline — possibly the same
   * machine, enrolled again under a new id after losing its credential. Only an offer:
   * the hub cannot prove it (host ids may be shared), so the user confirms `replace`.
   * The caller's managed computers only, as `list`.
   */
  takeovers: publicProcedure.query(async ({ ctx }) => {
    const deps = getComputersDepsOrNull()
    const live = new Set((deps?.getGateway()?.listComputers() ?? []).map((r) => r.computerId))
    const access = managerAccessOf(ctx)
    return listComputerTakeovers(
      {
        db: ctx.db,
        isConnected: (id) => live.has(id),
        localComputerId: deps?.localComputerId ?? null,
        mayManage: (id) => access.mayManage(id)
      },
      deps?.takeoverCandidates?.() ?? []
    )
  }),

  /**
   * Replace a computer with its successor: the same machine, enrolled again under a
   * new id. The former's tasks, project defaults, folders and worktrees move to the
   * successor, its chats follow (the chat domain repoints them and the successor adopts
   * the ones it holds at once), and the former row is deleted.
   *
   * The caller must manage both. Refused while the former is connected (it is still
   * itself), for the desktop app's own computer, by itself, and for a revoked successor.
   */
  replace: publicProcedure
    .input(z.object({ computerId: z.string(), successorId: z.string() }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      await requireManager(ctx, path, input.successorId)
      const former = await storeGetComputer(ctx.db, input.computerId)
      if (!former) throw noSuchComputer()
      const deps = getComputersDepsOrNull()
      const live = new Set((deps?.getGateway()?.listComputers() ?? []).map((r) => r.computerId))
      const refusal = replaceRefusal(
        { isConnected: (id) => live.has(id), localComputerId: deps?.localComputerId ?? null },
        former,
        input.successorId
      )
      if (refusal) throw stateRefusal(refusal.code, refusal.error)
      try {
        await storeReplaceComputer(ctx.db, input)
      } catch (err) {
        if (isComputerStateError(err)) throw stateRefusal('BAD_REQUEST', err)
        throw err
      }
      auditComputer('computer.replace', input.computerId, 'success', {
        successorId: input.successorId
      })
      // Placement's default pick changes with the moved bindings.
      notifyComputerBindingChanged()
      return { ok: true as const }
    }),

  /**
   * Needs attention (P3): items a pass on this computer (or, `computerId: null`, on
   * the hub itself) could not process, each failing alone. The computer's manager
   * sees its own; the hub's are the admin's.
   */
  listFaults: publicProcedure
    .input(z.object({ computerId: z.string().nullable() }))
    .query(async ({ ctx, input, path }) => {
      await requireFaultScope(ctx, path, input.computerId)
      const faults = getComputersDepsOrNull()?.itemFaults
      return faults ? faults.list({ computerId: input.computerId, dataRoot: ctx.dataRoot }) : []
    }),

  /** Task ids with a fault the caller may see: the task badge. */
  faultedTasks: publicProcedure.query(async ({ ctx }) => {
    const faults = getComputersDepsOrNull()?.itemFaults
    if (!faults) return [] as string[]
    const access = managerAccessOf(ctx)
    const out = new Set<string>()
    const allowed = new Map<string | null, boolean>()
    for (const row of await faults.byTask()) {
      let ok = allowed.get(row.computerId)
      if (ok === undefined) {
        ok =
          row.computerId === null ? !callerIsNotAdmin(ctx) : await access.mayManage(row.computerId)
        allowed.set(row.computerId, ok)
      }
      if (ok) out.add(row.taskId)
    }
    return [...out]
  }),

  /** Retry: run the item again now (a quarantined file moves back where it was). */
  retryFault: publicProcedure.input(itemFaultRefSchema).mutation(async ({ ctx, input, path }) => {
    await requireFaultScope(ctx, path, input.computerId)
    const faults = getComputersDepsOrNull()?.itemFaults
    if (!faults) throw new Error('Faults are unavailable on this host')
    await faults.retry(input, ctx.dataRoot)
    auditComputer('computer.fault.retry', input.computerId ?? 'hub', 'success', {
      pass: input.pass
    })
    return { ok: true as const }
  }),

  /** Discard: permanently delete the item. The client confirms first. */
  discardFault: publicProcedure.input(itemFaultRefSchema).mutation(async ({ ctx, input, path }) => {
    await requireFaultScope(ctx, path, input.computerId)
    const faults = getComputersDepsOrNull()?.itemFaults
    if (!faults) throw new Error('Faults are unavailable on this host')
    await faults.discard(input, ctx.dataRoot)
    auditComputer('computer.fault.discard', input.computerId ?? 'hub', 'success', {
      pass: input.pass
    })
    return { ok: true as const }
  }),

  /**
   * Rename a computer (what Settings and every computer picker show). The manager's,
   * as for disable. Not the desktop app's own computer on its own hub, and never TO
   * the name that hub reserves for it: the hub picks its default computer by that
   * name, so a second one would take its place.
   */
  rename: publicProcedure
    .input(z.object({ computerId: z.string(), name: z.string().trim().min(1).max(64) }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      if (isProtectedLocal(input.computerId)) {
        throw stateRefusal('BAD_REQUEST', computerIsLocalError('renamed'))
      }
      if (input.name === DEFAULT_LOCAL_COMPUTER_NAME) {
        throw stateRefusal('BAD_REQUEST', computerNameReservedError(input.name))
      }
      await storeRenameComputer(ctx.db, input.computerId, input.name)
      auditComputer('computer.rename', input.computerId)
      return { ok: true as const }
    }),

  /**
   * Disable (`disabled: true`) or enable a computer. A disabled computer stays
   * enrolled, listed and connected, but gets no new work: placement leaves it out of
   * every default pick, nothing new may be bound to it, and the hub refuses to start
   * a terminal, agent or process on it (the spawn guard in `apps/hub` composition).
   *
   * Refused while terminals, agents or processes run on it — the operator stops them first, so a
   * disable never strands work — and for the desktop app's own computer on its own
   * hub, without which nothing on the machine could run. Enabling has no such check.
   * Who may: the computer's manager (its owner, or an admin), as for revoke.
   */
  setDisabled: publicProcedure
    .input(z.object({ computerId: z.string(), disabled: z.boolean() }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      if (input.disabled) {
        if (isProtectedLocal(input.computerId)) {
          throw stateRefusal('BAD_REQUEST', computerIsLocalError('disabled'))
        }
        const row = await storeGetComputer(ctx.db, input.computerId)
        const runningWorkOn = getComputersDepsOrNull()?.runningWorkOn
        const running = runningWorkOn ? await runningWorkOn(input.computerId) : null
        if (running === null) {
          throw new Error('cannot tell what runs on this computer yet; try again in a moment')
        }
        if (running > 0) {
          throw stateRefusal('PRECONDITION_FAILED', computerHasRunningWorkError(running, row?.name))
        }
      }
      await storeSetComputerDisabled(ctx.db, input.computerId, input.disabled)
      auditComputer(input.disabled ? 'computer.disable' : 'computer.enable', input.computerId)
      // Placement's default pick changes with it, exactly as a binding change does.
      notifyComputerBindingChanged()
      return { ok: true as const }
    }),

  /**
   * Connection changes, pushed.
   *
   * Fed by the gateway events that ALREADY exist — `computer-connected`,
   * `computer-disconnected` and the watchdog's `computer-lost`. Until now their
   * only consumer was exec-proxies disposing pty sessions, so every signal the
   * system computed about a computer going away was thrown at the wall: the
   * Settings list had no polling and refreshed only when a human clicked.
   *
   * Deliberately NOT fed by the computer's own HubDialer events. Those live in
   * the computer's process and exist only while it is running — the hub cannot
   * learn "the computer is gone" from a process that is gone. The silent-but-open
   * case is covered here too, because the watchdog fires `computer-lost` after
   * the heartbeat window.
   *
   * Emits an id, not a row: the row carries machine and ownership fields this
   * event knows nothing about, so the client invalidates and refetches.
   *
   * On a hub with login each subscriber hears only about the computers it may see in
   * `list` (its own; every one for an admin), decided per event in arrival order.
   */
  onStatusChange: publicProcedure.subscription(({ ctx }) =>
    observable<{ computerId: string; connected: boolean; usable?: boolean; recovering?: boolean }>(
      (emit) => {
        const subscribe = getComputersDepsOrNull()?.subscribeComputerStatus
        if (!subscribe) return () => undefined
        const access = managerAccessOf(ctx)
        if (!access.enforcing) return subscribe((change) => emit.next(change))
        let closed = false
        let tail: Promise<void> = Promise.resolve()
        const unsubscribe = subscribe((change) => {
          tail = tail.then(async () => {
            const allowed = await access.mayManage(change.computerId).catch(() => false)
            if (allowed && !closed) emit.next(change)
          })
        })
        return () => {
          closed = true
          unsubscribe()
        }
      }
    )
  ),

  /** Revoke a computer (idempotent — first revocation time wins). */
  revokeComputer: publicProcedure
    .input(z.object({ computerId: z.string() }))
    .mutation(async ({ ctx, input, path }) => {
      await requireManager(ctx, path, input.computerId)
      await storeRevokeComputer(ctx.db, input.computerId)
      // As the REST twin does: a revoked computer stops working now, not at its next dial.
      getComputersDepsOrNull()?.getGateway()?.disconnect?.(input.computerId, 'computer revoked')
      auditComputer('computer.revoke', input.computerId)
      return { ok: true as const }
    })
})

/** Reverse of the enroll-time capability map (`{ tag: true }`) → tag list. Also
 *  tolerates a bare array. Anything else → []. */
function parseCapabilities(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json)
    if (Array.isArray(parsed)) return parsed.filter((e): e is string => typeof e === 'string')
    if (parsed !== null && typeof parsed === 'object') return Object.keys(parsed as object)
  } catch {
    /* malformed — no capabilities */
  }
  return []
}

export type ComputersRouter = typeof computersRouter
/** Where `@slayzone/api` mounts it: `computers`. */
export type ComputersMounts = { computers: ComputersRouter }
