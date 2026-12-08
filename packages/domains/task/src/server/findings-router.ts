import { z } from 'zod'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { TRPCError } from '@trpc/server'
import { findingInput, findingsAgentPrompt, isPendingFinding } from '@slayzone/task-contracts'
import { FindingError, listFindings, recordFindings, setFindingsState } from './findings'

/**
 * `findings.*`: the app's side of task findings (findings.ts). Read a task's pending
 * findings, record one the app found itself (the PR of the task's branch), dismiss,
 * mark one done after acting on it, or hand them to the task's agent.
 */
export interface FindingsRouterDeps {
  /** Deliver text into a task's main agent (`POST /api/agent/:id/send`'s path). */
  deliver: (taskId: string, text: string) => Promise<void>
  /** The board/task refresh signal after a write. */
  changed: (taskId: string) => void
  /**
   * Run a git op on the task's computer, scoped to the task (`worktrees`'
   * `executeGitOp`). Unwired (no computers): the branch actions are refused.
   */
  gitOp?: (taskId: string, op: FindingGitOp, input: Record<string, unknown>) => Promise<unknown>
  /** Make the task's worktree on an existing branch and link it (`createTaskWorktreeOp`). */
  createWorktree?: (taskId: string, existingBranch: string) => Promise<{ worktreePath: string }>
}

/** The git ops the branch actions run (`@slayzone/worktrees` git-ops-contract). */
export type FindingGitOp = 'checkoutBranch' | 'listChangedFiles' | 'commitPaths' | 'uncommitLast'

/** The subject of the commit that carries the picked files over (undone at once). */
const carrySubject = (findingId: string) =>
  `SlayZone: carry uncommitted work to the task worktree (${findingId.slice(0, 8)})`

let deps: FindingsRouterDeps | null = null
export function setFindingsRouterDeps(next: FindingsRouterDeps): void {
  deps = next
}

function toTrpc(err: unknown): never {
  if (err instanceof FindingError)
    throw new TRPCError({
      code: err.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST',
      message: err.message
    })
  throw err
}

const ids = z.array(z.string()).min(1).max(100)

/** A pending branch switch of the task, with the folder and branch to act on. */
async function branchSwitchOf(db: Parameters<typeof listFindings>[0], taskId: string, id: string) {
  const f = (await listFindings(db, taskId)).find((x) => x.id === id)
  if (!f) throw new TRPCError({ code: 'NOT_FOUND', message: `No finding ${id} on this task` })
  if (f.kind !== 'branch_switch')
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a branch switch' })
  const { folder, from, branch } = f.payload
  if (!folder || !from)
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'This branch switch does not say which folder or branch it left'
    })
  return { finding: f, folder, from, branch }
}

function git(): NonNullable<FindingsRouterDeps['gitOp']> {
  if (!deps?.gitOp)
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Connect a computer first' })
  return deps.gitOp
}

/** git's own message, for the toast. */
const gitMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

export const findingsRouter = router({
  /** What the task's badge and card show: open findings and those its agent is deciding. */
  listForTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => listFindings(ctx.db, input.taskId, { pendingOnly: true })),

  /** A finding the app made itself (the PR it sees for the task's branch). */
  record: publicProcedure
    .input(z.object({ taskId: z.string(), finding: findingInput }))
    .mutation(async ({ ctx, input }) => {
      const added = await recordFindings(ctx.db, input.taskId, [input.finding])
      if (added) deps?.changed(input.taskId)
      return { added }
    }),

  /** ✕: never suggested again. */
  dismiss: publicProcedure
    .input(z.object({ taskId: z.string(), ids }))
    .mutation(async ({ ctx, input }) => {
      await setFindingsState(ctx.db, input.taskId, input.ids, 'dismissed').catch(toTrpc)
      deps?.changed(input.taskId)
    }),

  /** Acted on outside the task's fields (a URL opened in the task's browser). */
  resolve: publicProcedure
    .input(z.object({ taskId: z.string(), ids }))
    .mutation(async ({ ctx, input }) => {
      await setFindingsState(ctx.db, input.taskId, input.ids, 'resolved').catch(toTrpc)
      deps?.changed(input.taskId)
    }),

  /** The files a branch switch's folder has uncommitted (Move to task worktree's picker). */
  changedFiles: publicProcedure
    .input(z.object({ taskId: z.string(), id: z.string() }))
    .query(async ({ ctx, input }) => {
      const { folder } = await branchSwitchOf(ctx.db, input.taskId, input.id)
      return (await git()(input.taskId, 'listChangedFiles', { repoPath: folder })) as {
        path: string
        status: string
      }[]
    }),

  /** Switch the shared folder back to the branch it was on. The agent's branch is kept. */
  switchBack: publicProcedure
    .input(z.object({ taskId: z.string(), id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { folder, from } = await branchSwitchOf(ctx.db, input.taskId, input.id)
      try {
        await git()(input.taskId, 'checkoutBranch', { path: folder, branch: from })
      } catch (err) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: gitMessage(err) })
      }
      await setFindingsState(ctx.db, input.taskId, [input.id], 'resolved')
      deps?.changed(input.taskId)
    }),

  /**
   * Move to task worktree: the agent's branch leaves the shared folder for a worktree of
   * the task's own, and the folder goes back to the branch it was on. `files`: the
   * uncommitted files that go along (the user picked them; the rest stay in the folder).
   * They ride a commit on the branch that is undone in the new worktree, so they arrive
   * uncommitted. A failed step undoes the ones before it.
   */
  moveToWorktree: publicProcedure
    .input(z.object({ taskId: z.string(), id: z.string(), files: z.array(z.string()).max(5000) }))
    .mutation(async ({ ctx, input }) => {
      const { folder, from, branch } = await branchSwitchOf(ctx.db, input.taskId, input.id)
      const run = git()
      if (!deps?.createWorktree)
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Connect a computer first' })
      const subject = carrySubject(input.id)
      const carried = input.files.length > 0
      const fail = (err: unknown): never => {
        throw new TRPCError({ code: 'BAD_REQUEST', message: gitMessage(err) })
      }
      if (carried)
        await run(input.taskId, 'commitPaths', {
          repoPath: folder,
          filePaths: input.files,
          message: subject
        }).catch(fail)
      try {
        await run(input.taskId, 'checkoutBranch', { path: folder, branch: from })
      } catch (err) {
        if (carried) await run(input.taskId, 'uncommitLast', { repoPath: folder, subject })
        fail(err)
      }
      let worktreePath: string
      try {
        ;({ worktreePath } = await deps.createWorktree(input.taskId, branch))
      } catch (err) {
        // Put the folder back on the agent's branch, as it was.
        await run(input.taskId, 'checkoutBranch', { path: folder, branch })
        if (carried) await run(input.taskId, 'uncommitLast', { repoPath: folder, subject })
        fail(err)
        return
      }
      let carryUndone = true
      if (carried)
        carryUndone = (await run(input.taskId, 'uncommitLast', {
          repoPath: worktreePath,
          subject
        }).catch(() => false)) as boolean
      await setFindingsState(ctx.db, input.taskId, [input.id], 'resolved')
      deps.changed(input.taskId)
      return { worktreePath, carryUndone }
    }),

  /**
   * Let agent decide: the task's agent gets the findings with how to link each, and they
   * show as deciding until it links or dismisses them. Omit `ids` for every pending one.
   * A delivery failure leaves them open and says why.
   */
  delegate: publicProcedure
    .input(z.object({ taskId: z.string(), ids: ids.optional() }))
    .mutation(async ({ ctx, input }) => {
      const pending = (await listFindings(ctx.db, input.taskId)).filter(
        (f) => isPendingFinding(f) && (!input.ids || input.ids.includes(f.id))
      )
      if (!pending.length) return { delivered: false, deliveryError: 'Nothing to decide' }
      if (!deps) return { delivered: false, deliveryError: 'The agent cannot be reached' }
      try {
        await deps.deliver(input.taskId, findingsAgentPrompt(pending))
      } catch (err) {
        return { delivered: false, deliveryError: err instanceof Error ? err.message : String(err) }
      }
      await setFindingsState(
        ctx.db,
        input.taskId,
        pending.map((f) => f.id),
        'delegated'
      )
      deps.changed(input.taskId)
      return { delivered: true, deliveryError: null }
    })
})

export type FindingsRouter = typeof findingsRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `findings`). */
export type FindingsMounts = { findings: FindingsRouter }
