/**
 * Which computer a piece of work runs on, and whether it may (T-19).
 *
 * Every exec path asks here: pty and chat spawns, the warm pool, worktree and git
 * work, the workspace filesystem, `gh`. The decisions are transport's
 * `computer-access.ts` (T-17's `canAccess`): a computer works only for its owner.
 *
 * WITHOUT LOGIN (the desktop app's hub): a task's binding, else its project's default,
 * else the connected default computer (the sole usable one, else the one named
 * {@link DEFAULT_LOCAL_COMPUTER_NAME}), and no gate.
 *
 * EVERYWHERE, a DISABLED computer (`computers.setDisabled`) is left out of the default
 * picks — one query, and only when there is no binding to return. A binding to one is
 * returned as is: the hub's spawn guard (`computer-new-work.ts`) refuses the work with
 * a message naming the computer, rather than placement silently running it elsewhere.
 *
 * WITH LOGIN:
 *   - a binding must name a computer owned by the task's (project's) owner, else the
 *     work is refused — the binding may predate ownership, or point at a computer
 *     its owner lost;
 *   - an unbound task picks among the usable computers its OWNER owns (same rule:
 *     the sole one, else the local-named one). None → "bind a computer", even when
 *     someone else's computer is the only one connected;
 *   - a caller naming a computer directly (the directory picker, the file editor)
 *     gets only their own, and with nothing named, their own default;
 *   - {@link ComputerPlacement.gate} is asked again by every routing backend right
 *     before a request leaves for a computer (`exec-proxies.ts`), so a computer id
 *     that reached a spawn spec some other way is still checked against the work.
 *
 * The caller of a direct request is read from the security context the tRPC and REST
 * entry points set (`runWithSecurityContext`); it only ever NARROWS — no actor means
 * no computer.
 *
 * @module hub/computer-placement
 */
import { DESKTOP_COMPUTER_CAPABILITY } from '@slayzone/platform/computer-identity'
import {
  DEFAULT_LOCAL_COMPUTER_NAME,
  listDisabledComputerIds,
  personalWorkspaceUser,
  resolveTaskComputerId
} from '@slayzone/computers/server'
import type { ComputerWork, ComputerWorkGate } from '@slayzone/computer-transport/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { currentSecurityContext, securityEvent } from '@slayzone/platform/security-log'
import {
  computerOwnerOf,
  computerServes,
  createComputerUseCache,
  resource,
  type OwnedResource
} from '@slayzone/api'
import type { WorkspaceComputerTarget } from '@slayzone/file-editor/server'

/** A connected computer, as the gateway lists it. */
export interface UsableComputer {
  readonly computerId: string
  readonly name?: string
  readonly capabilities?: readonly string[]
}

/** Raised on a hub with login when work has no computer of its owner's to run on. */
export class BindComputerError extends Error {
  constructor(what: string) {
    super(
      `No computer of yours is connected to run ${what}: bind a computer you own to this ` +
        `task or its project (Settings → Computers). On this hub work runs only on its ` +
        `owner's computers.`
    )
    this.name = 'BindComputerError'
  }
}

/** Raised when a computer may not do the work it was named for. Says nothing about
 *  whether it exists or whose it is. */
export class ComputerNotYoursError extends Error {
  constructor() {
    super('no such computer, or it is not yours: bind a computer you own')
    this.name = 'ComputerNotYoursError'
  }
}

export interface ComputerPlacementDeps {
  db: SlayzoneDb
  /** `SLAYZONE_HUB_REQUIRE_LOGIN`. Off: today's resolution, no gate. */
  requireLogin: boolean
  /** Connected AND heard from inside the heartbeat window (the gateway's
   *  `listUsableComputers`); empty until the gateway is up. */
  usable: () => readonly UsableComputer[]
}

export interface ComputerPlacement {
  /** The routing backends' resolver: a spec's computer, else (no login only) the
   *  connected default. Synchronous: pty-manager's local path needs a sync handle. */
  forSpec(computerId: string | null | undefined): string | null
  /** A task's computer. With login: refuses (throws) rather than return null. */
  forTask(taskId: string): Promise<string | null>
  /** A project's computer. With login: null when it has none of its owner's. */
  forProject(projectId: string): Promise<string | null>
  /** The workspace filesystem's target: an explicit computer, a task, a project, or
   *  the caller's default. */
  forTarget(target: WorkspaceComputerTarget): Promise<string | null>
  /** The caller's default computer (`gh`, a picker with no target). */
  forCaller(): Promise<string | null>
  /**
   * The usable computers the caller may work on — what {@link forCaller} picks its
   * default among (with login: their own; without: every enabled one). Account-level
   * `gh` falls back among these when the default cannot answer.
   */
  callerComputers(): Promise<UsableComputer[]>
  /** The connected default for work owned by `ownerUserId` whose task and project rows
   *  may already be gone (permanent deletion's worktree cleanup). Without login: the
   *  connected default. With login: among the owner's own computers; no owner, none. */
  forOwner(ownerUserId: string | null): Promise<string | null>
  /** The check before a request leaves for a computer; undefined without login. */
  readonly gate: ComputerWorkGate | undefined
  /** Whether this computer may hold a project's paths (its owner owns the project).
   *  Always true without login. */
  servesProject(computerId: string, projectId: string): Promise<boolean>
}

/**
 * The connected default among `candidates`: the sole one, else the local-named one,
 * else the sole one that is NOT a desktop's joined computer. A desktop app joins its
 * computer to every hub it lists ({@link DESKTOP_COMPUTER_CAPABILITY}); that must not
 * take the default from a computer its user already had on the hub — it becomes the
 * default only where it is the only one.
 */
function pickDefault(candidates: readonly UsableComputer[]): string | null {
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0].computerId
  const local = candidates.find((r) => r.name === DEFAULT_LOCAL_COMPUTER_NAME)
  if (local) return local.computerId
  const dedicated = candidates.filter(
    (r) => !(r.capabilities ?? []).includes(DESKTOP_COMPUTER_CAPABILITY)
  )
  return dedicated.length === 1 ? dedicated[0].computerId : null
}

const callerPrincipal = (): { userId: string } | null => {
  const actor = currentSecurityContext()?.actor
  return actor ? { userId: actor } : null
}

function auditRefusal(computerId: string, work: OwnedResource | null): void {
  securityEvent({
    event: 'authz.denied',
    outcome: 'denied',
    targetKind: 'computer',
    targetId: computerId,
    detail: { reason: 'not_owner', ...(work ? { work: work.kind, workId: work.id } : {}) }
  })
}

export function createComputerPlacement(deps: ComputerPlacementDeps): ComputerPlacement {
  const { db, requireLogin } = deps
  /** "Is it the caller's computer?", asked per keystroke: a yes reused (computer-access). */
  const mayUseComputer = createComputerUseCache(db)

  /** May this computer do `work` (a resource), or the caller's own request (null)? */
  const serves = (computerId: string, work: OwnedResource | null): Promise<boolean> =>
    work
      ? computerServes(db, true, computerId, work)
      : mayUseComputer({ authRequired: true, principal: callerPrincipal() }, computerId)

  /**
   * Throw unless this computer may do `work` — and, for a request a user made, unless
   * it is that user's own computer (T-100): a member of a shared task works on its
   * own computers, never on the owner's (or anyone else's), whatever the task allows.
   * Work the hub does on its own (no acting user) is decided by the work alone.
   */
  const admit = async (computerId: string, work: OwnedResource | null): Promise<void> => {
    const asked = await asCallersWork(work)
    // The caller's own request (no work): both questions below are "is it the
    // caller's computer?" — asked once (each keystroke of a terminal comes here).
    if (asked === null) {
      if (await serves(computerId, null)) return
    } else if ((await callerOwns(computerId)) && (await serves(computerId, asked))) return
    auditRefusal(computerId, work)
    throw new ComputerNotYoursError()
  }

  /** No acting user (the hub's own work), or the computer is the acting user's. */
  const callerOwns = async (computerId: string): Promise<boolean> => {
    const caller = callerPrincipal()
    return (
      caller === null ||
      (await mayUseComputer({ authRequired: true, principal: caller }, computerId))
    )
  }

  /**
   * The work as the acting user does it (T-100): a task they did not create is run in
   * their PERSONAL workspace (`taskRunner`), a project they do not own on their own
   * computer (`projectRunner`) — both need edit, and only ever reach their computers.
   * The creator's (owner's) work, and the hub's own, stay as named.
   */
  const asCallersWork = async (work: OwnedResource | null): Promise<OwnedResource | null> => {
    const caller = callerPrincipal()
    if (!work || !caller) return work
    if (work.kind === 'task' && (await personalWorkspaceUser(db, work.id, caller.userId)))
      return { kind: 'taskRunner', id: work.id }
    if (work.kind === 'project') {
      const row = await db.get<{ owner_user_id: string | null }>(
        'SELECT owner_user_id FROM projects WHERE id = ?',
        [work.id]
      )
      if (row && row.owner_user_id !== caller.userId) return { kind: 'projectRunner', id: work.id }
    }
    return work
  }

  /** The usable computers that are not disabled — what a default pick chooses among. */
  const enabledUsable = async (): Promise<UsableComputer[]> => {
    const usable = deps.usable()
    if (usable.length === 0) return []
    const disabled = await listDisabledComputerIds(db)
    return usable.filter((c) => !disabled.has(c.computerId))
  }

  /** The acting user's usable computers that may do `work`. */
  const eligibleFor = async (work: OwnedResource | null): Promise<UsableComputer[]> => {
    const asked = await asCallersWork(work)
    const candidates: UsableComputer[] = []
    for (const c of await enabledUsable())
      if ((await callerOwns(c.computerId)) && (await serves(c.computerId, asked)))
        candidates.push(c)
    return candidates
  }

  /** The connected default among the acting user's computers that may do `work`. */
  const pickFor = async (work: OwnedResource | null): Promise<string | null> =>
    pickDefault(await eligibleFor(work))

  const projectBinding = async (projectId: string): Promise<string | null> => {
    const row = await db.get<{ default_computer_id?: string | null }>(
      'SELECT default_computer_id FROM projects WHERE id = ?',
      [projectId]
    )
    return row?.default_computer_id ?? null
  }

  const forTask = async (taskId: string): Promise<string | null> => {
    // The acting user's workspace on the task (T-100): the task row's for its creator
    // and for the hub's own work, a personal one for anyone else.
    const bound = requireLogin
      ? await resolveTaskComputerId(db, taskId, callerPrincipal()?.userId ?? null)
      : await resolveTaskComputerId(db, taskId)
    if (!requireLogin) return bound ?? pickDefault(await enabledUsable())
    const work = resource('task', taskId)
    if (bound !== null) {
      await admit(bound, work)
      return bound
    }
    const picked = await pickFor(work)
    if (picked === null) throw new BindComputerError(`task ${taskId}`)
    return picked
  }

  const forProject = async (projectId: string): Promise<string | null> => {
    const bound = await projectBinding(projectId)
    if (!requireLogin) return bound ?? pickDefault(await enabledUsable())
    const work = resource('project', projectId)
    // The project's default is its owner's computer: another user's work never runs
    // there (T-100), it picks among their own.
    if (bound !== null && (await callerOwns(bound)))
      return (await serves(bound, await asCallersWork(work))) ? bound : null
    return pickFor(work)
  }

  const forCaller = async (): Promise<string | null> =>
    requireLogin ? pickFor(null) : pickDefault(await enabledUsable())

  const callerComputers = async (): Promise<UsableComputer[]> =>
    requireLogin ? eligibleFor(null) : enabledUsable()

  const forOwner = async (ownerUserId: string | null): Promise<string | null> => {
    if (!requireLogin) return pickDefault(await enabledUsable())
    if (ownerUserId === null) return null
    const candidates: UsableComputer[] = []
    for (const c of await enabledUsable()) {
      if ((await computerOwnerOf(db, c.computerId)) === ownerUserId) candidates.push(c)
    }
    return pickDefault(candidates)
  }

  return {
    forSpec: (computerId) =>
      computerId != null ? computerId : requireLogin ? null : pickDefault(deps.usable()),
    forTask,
    forProject,
    forCaller,
    callerComputers,
    forOwner,
    async forTarget({ computerId, taskId, projectId }) {
      // An id the user explicitly chose wins — the create-project flow picks a
      // computer before any task or project row exists to resolve from.
      if (computerId != null) {
        if (requireLogin) {
          await admit(
            computerId,
            taskId != null
              ? resource('task', taskId)
              : projectId != null
                ? resource('project', projectId)
                : null
          )
        }
        return computerId
      }
      if (taskId != null) return forTask(taskId)
      if (projectId != null) {
        if (!requireLogin) return forProject(projectId)
        // A project with none of its owner's computers: theirs to bind, not the hub's
        // disk to browse in its place.
        const id = await forProject(projectId)
        if (id === null) throw new BindComputerError(`project ${projectId}`)
        return id
      }
      return forCaller()
    },
    gate: requireLogin
      ? async (computerId: string, work: ComputerWork) =>
          admit(computerId, work ? resource(work.kind, work.id) : null)
      : undefined,
    servesProject: async (computerId, projectId) =>
      !requireLogin || computerServes(db, true, computerId, resource('project', projectId))
  }
}
