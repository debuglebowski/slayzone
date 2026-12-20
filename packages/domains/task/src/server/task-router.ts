import { z } from 'zod'
import { computerMoves } from './computer-move'
import { observable } from '@trpc/server/observable'
import { TRPCError } from '@trpc/server'
import { taskEvents, type TaskEventMap } from './events'
import {
  boardAsColumns,
  SEARCH_TASKS_MAX_LIMIT,
  resetConversation,
  switchConversation,
  deleteSession,
  SessionsOfflineError,
  taskSessionLedger
} from './ops'
import {
  InvalidTaskUpdateError,
  ProjectNotFoundError,
  readTaskPaths,
  TaskFoldersUnavailableError,
  type OpDeps
} from './ops/shared'
import { promoteMainAgent } from './promote-main-agent'
import { startMainAgent, switchMainAgentMode } from './main-agent'
import {
  TASK_PATHS_MAX,
  mainAgentTabId,
  moveTasksToProjectInputSchema,
  movePreviewInputSchema,
  duplicateTaskInputSchema,
  TriageInputSchema,
  snoozeWatchStateSchema,
  SNOOZE_WATCH_LIMIT,
  LinkedActionRefusedError,
  planLinkedActions,
  type CreateTaskInput,
  type Task,
  type TaskLayoutChangedEvent,
  type UpdateTaskInput
} from '@slayzone/task-contracts'
import { router, publicProcedure, type TrpcContext } from '@slayzone/trpc-server'
import { getBoardJournal } from '@slayzone/notify/server'
import { getProject } from '@slayzone/projects/server'
import { getTagsForTask, listProjectTags } from '@slayzone/tags/server'
import { overlayWorkspace, overlayWorkspaces } from './workspace-overlay'
import { findTaskMentions } from './mentions'
import { openTaskPage, openTaskPageInput, taskPageReads } from './task-page'

/** The acting user: tasks they read carry their own workspace (T-100). */
const me = (ctx: Pick<TrpcContext, 'principal'>): string | null => ctx.principal?.userId ?? null

/** Tasks as the caller sees them: their own workspace (worktree, branch) laid over. */
const withWorkspaces = async (
  ctx: Pick<TrpcContext, 'principal' | 'db'>,
  tasks: Task[]
): Promise<Task[]> => (me(ctx) ? overlayWorkspaces(ctx.db, tasks, me(ctx)) : tasks)
import {
  conversationInOtherTabMessage,
  liveConversationSession,
  releaseConversation
} from '@slayzone/terminal/hub'
import {
  getTaskBus,
  getTaskOps,
  getTaskSearchScope,
  getTaskOnMutation,
  getTaskReserveWarmTaskId,
  getTaskCompletionDeps
} from './task-router-deps'
import { CompleteTaskNotFoundError, CompletionRefusedError } from './ops/complete-errors'
import type { CompletionLinksAdapter } from './ops/complete-links'

/** A Done's linked worktree/PR choices (`CompletionLinkedInput`). */
const linkedInput = z.object({
  worktree: z.enum(['remove', 'keep', 'default']).optional(),
  pr: z.enum(['keep', 'close', 'merge', 'default']).optional(),
  mergeStrategy: z.enum(['squash', 'merge', 'rebase']).optional(),
  discardChanges: z.boolean().optional()
})

/** The host's git/gh work for a Done's links; a hub without it refuses. */
function linksAdapter(): CompletionLinksAdapter {
  const adapter = getTaskCompletionDeps().completionLinks
  if (!adapter)
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: "This hub can't act on a task's worktree or pull request"
    })
  return adapter
}

/** The computer holding a task's sessions is offline: a precondition, named so. */
function offline(): TRPCError {
  return new TRPCError({ code: 'PRECONDITION_FAILED', message: new SessionsOfflineError().message })
}

/** Run a session operation; the computer being offline answers as {@link offline}. */
async function asOffline<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (
      error instanceof SessionsOfflineError ||
      (error as { code?: string })?.code === 'computer-offline'
    )
      throw offline()
    throw error
  }
}

// Mirrors the 16 `db:tasks:*` + 6 `db:taskDependencies:*` + `db:loadBoardData` IPC
// handlers (task/src/main/handlers.ts) plus the `taskEvents` broadcast. The ops are
// electron-coupled (createTaskOp → worktrees → electron), so the Electron-main host
// injects them via `setTaskDeps()`; both the live IPC handlers and these procedures
// call the same instances (coexistence until slice 5). create/update pass their
// shapes through unchecked — the still-live IPC path validates by TypeScript only.
const createInput = z.unknown() as unknown as z.ZodType<CreateTaskInput>
const updateInput = z.unknown() as unknown as z.ZodType<UpdateTaskInput>

const ops = (): ReturnType<typeof getTaskOps> => getTaskOps()

// Per-call OpDeps for the mutating procedures, all injected by the host via
// `setTaskDeps`:
//   - `ipcMain`: the hub's task bus, so the `db:tasks:*:done` events reach their
//     listeners (integration push) for the renderer's mutations as they do for
//     REST and MCP;
//   - `onMutation` (notifyTasksChanged): the `notify.onTasksChanged` renderer
//     refresh. A given renderer call uses one transport (tRPC OR IPC), so each fires
//     exactly once per mutation;
//   - the warm pool's reserve, for `create` (the renderer is the only caller that
//     opens what it creates).
const deps = (): Pick<OpDeps, 'ipcMain' | 'onMutation' | 'reserveWarmTaskId'> => ({
  ipcMain: getTaskBus(),
  onMutation: getTaskOnMutation(),
  reserveWarmTaskId: getTaskReserveWarmTaskId()
})

// An update that breaks a task invariant (unknown status, bad priority) is the
// caller's fault — surface it as BAD_REQUEST, not INTERNAL_SERVER_ERROR.
const asBadRequest = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (err) {
    if (err instanceof InvalidTaskUpdateError || err instanceof ProjectNotFoundError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err })
    }
    if (err instanceof TaskFoldersUnavailableError) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err })
    }
    throw err
  }
}

const boardRowsInput = z
  .object({
    rows: z.enum(['full', 'card']).optional(),
    encoding: z.enum(['columns']).optional(),
    archived: z.enum(['include', 'exclude']).optional()
  })
  .optional()

export const taskRouter = router({
  computerMovePreview: publicProcedure
    .input(z.object({ taskId: z.string().min(1), computerId: z.string().nullable() }))
    .query(({ input }) => computerMoves().preview(input.taskId, input.computerId)),
  computerMove: publicProcedure
    .input(z.object({ taskId: z.string().min(1) }))
    .query(({ input }) => computerMoves().get(input.taskId)),
  beginComputerMove: publicProcedure
    .input(
      z.object({
        taskId: z.string().min(1),
        computerId: z.string().nullable(),
        allowFreshSessions: z.boolean().default(false)
      })
    )
    .mutation(async ({ input }) => {
      const move = await computerMoves().begin(input)
      // Owned by the hub, independent of the requesting tab or WebSocket lifetime.
      void computerMoves()
        .run(input.taskId)
        .catch((error: unknown) => console.error('[computer-move] runner:', error))
      return move
    }),
  runComputerMove: publicProcedure
    .input(z.object({ taskId: z.string().min(1) }))
    .mutation(({ input }) => {
      void computerMoves()
        .run(input.taskId)
        .catch((error: unknown) => console.error('[computer-move] runner:', error))
      return { ok: true }
    }),
  /** Clone the task's repository into the project folder on the computer it would move to. */
  cloneForComputerMove: publicProcedure
    .input(z.object({ taskId: z.string().min(1), computerId: z.string().nullable() }))
    .mutation(({ input }) => computerMoves().cloneRepository(input.taskId, input.computerId)),
  cancelComputerMove: publicProcedure
    .input(z.object({ taskId: z.string().min(1) }))
    .mutation(({ input }) => computerMoves().cancel(input.taskId)),
  // --- Task CRUD ---
  getAll: publicProcedure.query(async ({ ctx }) =>
    overlayWorkspaces(ctx.db, await ops().getAllTasksOp(ctx.db), me(ctx))
  ),

  getByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) =>
      overlayWorkspaces(ctx.db, await ops().getByProjectOp(ctx.db, input.projectId), me(ctx))
    ),

  /** Fallback browser URL for a task with none of its own (see the op). */
  getSiblingBrowserUrl: publicProcedure
    .input(z.object({ projectId: z.string(), excludeTaskId: z.string() }))
    .query(({ ctx, input }) =>
      ops().getSiblingBrowserUrlOp(ctx.db, input.projectId, input.excludeTaskId)
    ),

  get: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) =>
      overlayWorkspace(ctx.db, await ops().getTaskOp(ctx.db, input.id), me(ctx))
    ),

  /** The hub-owned data a cold task page needs in one request. Workspace and
   * browser probes run in the respective panels after the page opens. */
  openDetails: publicProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const { db } = ctx
    const task = await ops().getTaskOp(db, input.id)
    if (!task) return null
    const [project, tags, taskTags, children, parent] = await Promise.all([
      getProject(db, task.project_id),
      listProjectTags(db, task.project_id),
      getTagsForTask(db, task.id),
      ops().getSubTasksOp(db, task.id),
      task.parent_id ? ops().getTaskOp(db, task.parent_id) : null
    ])
    const [current, ...related] = await withWorkspaces(ctx, [
      task,
      ...children,
      ...(parent ? [parent] : [])
    ])
    return {
      task: current,
      project,
      tags,
      taskTags,
      subTasks: related.slice(0, children.length),
      parentTask: parent ? related[children.length] : null
    }
  }),

  /** Everything opening the task's page reads, in one request: `openDetails`, the
   * terminal tabs, the asked-for effective settings and the main agent's live state,
   * each read through its own procedure and gates (see task-page.ts). */
  openPage: publicProcedure
    .input(openTaskPageInput)
    .query(({ ctx, input }) => openTaskPage(taskPageReads(ctx), input)),

  // A task's worktree path and custom folder live on its computer (§9 Phase 7d):
  // read there, never from the hub. A task whose computer is away answers `offline`.
  paths: publicProcedure
    .input(z.object({ taskIds: z.array(z.string().min(1)).min(1).max(TASK_PATHS_MAX) }))
    .query(({ input }) => readTaskPaths([...new Set(input.taskIds)])),

  getDeleted: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(({ ctx, input }) => ops().getDeletedTasksOp(ctx.db, input.projectId)),

  // Test-only: seed the `pending-spawn` provenance row slay normally writes when
  // it launches an agent (pty-manager.recordPendingSpawn). Specs that fire an
  // agent-hook directly (without spawning a real PTY) need this so the hook's
  // session id is honored (slay-spawned) rather than rejected as foreign-observed
  // — the latter intentionally skips the legacy provider_config dual-write
  // (RC1 clobber guard). PLAYWRIGHT-gated, mirrors menu.testEmit.
  testRecordPendingSpawn: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        mode: z.string(),
        expectedSessionId: z.string().nullable(),
        usedResume: z.boolean().optional(),
        tabId: z.string().optional()
      })
    )
    .mutation(async ({ input }) => {
      if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
      // On the computer holding the task's sessions (robustness plan §9).
      const ledger = taskSessionLedger()
      const computerId = await ledger.forTask(input.taskId)
      if (!computerId) throw offline()
      await ledger.store.recordPendingSpawn(computerId, {
        taskId: input.taskId,
        mode: input.mode,
        tabId: input.tabId,
        expectedSessionId: input.expectedSessionId,
        usedResume: input.usedResume ?? false
      })
      return { ok: true }
    }),

  create: publicProcedure.input(createInput).mutation(async ({ ctx, input }) => {
    let r
    try {
      // The signed-in user (a shared hub): a teammate's create may land in triage.
      r = await asBadRequest(() => ops().createTaskOp(ctx.db, input, deps(), { userId: me(ctx) }))
    } catch (e) {
      // A project lives in exactly ONE hub's DB, so a create routed to the wrong
      // hub is a missing project, not a server fault. Surfaced by `code` (see
      // PROJECT_NOT_FOUND in task/server/ops/create.ts) — matching on it here
      // keeps this router free of that electron-coupled import.
      if ((e as { code?: string })?.code === 'PROJECT_NOT_FOUND') {
        throw new TRPCError({ code: 'NOT_FOUND', message: (e as Error).message })
      }
      throw e
    }
    if (!r)
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'createTaskOp returned null' })
    return r
  }),

  /**
   * One triage action on a task in triage: accept, decline (reason), mark duplicate,
   * snooze (task-contracts triage.ts). Answers the task as it now is.
   */
  triage: publicProcedure.input(TriageInputSchema).mutation(async ({ ctx, input }) => {
    try {
      const r = await asBadRequest(() => ops().triageTaskOp(ctx.db, input, deps()))
      return (await overlayWorkspace(ctx.db, r, me(ctx))) ?? r
    } catch (e) {
      if ((e as { code?: string })?.code === 'TRIAGE_TASK_NOT_FOUND')
        throw new TRPCError({ code: 'NOT_FOUND', message: (e as Error).message })
      throw e
    }
  }),

  getSubTasks: publicProcedure
    .input(z.object({ parentId: z.string() }))
    .query(async ({ ctx, input }) =>
      overlayWorkspaces(ctx.db, await ops().getSubTasksOp(ctx.db, input.parentId), me(ctx))
    ),

  // A status write into a completed column is a "mark done" (`updateOrCompleteTaskOp`):
  // agents stopped, tab closed. Forced: the app asks first (the Complete dialog warns of
  // an agent mid-reply).
  update: publicProcedure.input(updateInput).mutation(async ({ ctx, input }) => {
    const r = await asBadRequest(() =>
      ops().updateOrCompleteTaskOp(
        ctx.db,
        input,
        { ...deps(), ...getTaskCompletionDeps() },
        { force: true }
      )
    )
    if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
    if (me(ctx)) return (await overlayWorkspace(ctx.db, r, me(ctx))) ?? r
    return r
  }),

  /**
   * Mark tasks done — the one path every "mark done" takes (`completeTasksOp`): each
   * project's done status (or the completed column named), refused while an agent is
   * mid-reply unless `force` (CONFLICT: the client asks, then forces), their tabs closed.
   */
  complete: publicProcedure
    .input(
      z.object({
        ids: z.array(z.string()).min(1),
        status: z.string().optional(),
        force: z.boolean().optional(),
        close: z.boolean().optional(),
        linked: linkedInput.optional()
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const r = await asBadRequest(() =>
          ops().completeTasksOp(ctx.db, input, { ...deps(), ...getTaskCompletionDeps() })
        )
        const tasks = me(ctx) ? await overlayWorkspaces(ctx.db, r.tasks, me(ctx)) : r.tasks
        return { tasks, closed: r.closed, linked: r.linked }
      } catch (e) {
        if (e instanceof CompletionRefusedError || e instanceof LinkedActionRefusedError)
          throw new TRPCError({ code: 'CONFLICT', message: e.message, cause: e })
        if (e instanceof Error && e.name === 'LinkedPrFailedError')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: e.message, cause: e })
        if (e instanceof CompleteTaskNotFoundError)
          throw new TRPCError({ code: 'NOT_FOUND', message: e.message })
        throw e
      }
    }),

  /**
   * What a Done of these tasks would touch: each one's own worktree (and what removing
   * it would lose) and its PR — the Complete dialog's linked section (complete-links.ts).
   */
  completionLinks: publicProcedure
    .input(z.object({ ids: z.array(z.string()).min(1).max(50) }))
    .query(({ ctx, input }) => ops().inspectCompletionLinksOp(ctx.db, input.ids, linksAdapter())),

  /**
   * Close or merge the tasks' PRs, as the Complete dialog chose — BEFORE the app writes
   * the done status (a failure cancels the Done). Read again first: a PR that can no
   * longer be merged is refused (CONFLICT).
   */
  applyLinkedPrs: publicProcedure
    .input(
      z.object({
        choices: z.array(z.object({ taskId: z.string(), pr: z.enum(['close', 'merge']) })).min(1),
        mergeStrategy: z.enum(['squash', 'merge', 'rebase']).optional()
      })
    )
    .mutation(async ({ ctx, input }) => {
      const adapter = linksAdapter()
      const ids = input.choices.map((c) => c.taskId)
      const links = await ops().inspectCompletionLinksOp(ctx.db, ids, adapter)
      try {
        const plans = links.flatMap((l) => {
          const pr = input.choices.find((c) => c.taskId === l.taskId)?.pr
          return pr ? planLinkedActions([l], { pr }, { worktree: 'ask', pr: 'ask' }) : []
        })
        await ops().applyLinkedPrsOp(ctx.db, plans, links, adapter, input.mergeStrategy)
      } catch (e) {
        if (e instanceof LinkedActionRefusedError)
          throw new TRPCError({ code: 'CONFLICT', message: e.message, cause: e })
        if (e instanceof Error && e.name === 'LinkedPrFailedError')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: e.message, cause: e })
        throw e
      }
    }),

  /**
   * Remove a done task's worktree, once its agents exited — the Complete dialog's
   * "Remove worktree", after the app's done write. Read again first: work that would be
   * lost keeps it unless `discardChanges` (the user ticked it knowing). Never deletes a
   * branch.
   */
  removeCompletedWorktree: publicProcedure
    .input(z.object({ id: z.string(), discardChanges: z.boolean().optional() }))
    .mutation(({ ctx, input }) =>
      ops().removeCompletedWorktreeOp(
        ctx.db,
        input.id,
        { discardChanges: input.discardChanges },
        linksAdapter(),
        deps()
      )
    ),

  // The task actions taken by name — one op each, single or bulk (ops/task-actions.ts).
  // Each answers the tasks as written: undo restores what the hub changed with it.
  backToTodo: publicProcedure
    .input(z.object({ ids: z.array(z.string()).min(1) }))
    .mutation(async ({ ctx, input }) =>
      withWorkspaces(ctx, await asBadRequest(() => ops().backToTodoTasksOp(ctx.db, input, deps())))
    ),

  // Retired Acknowledge: an older app's button still calls it; it only reads the tasks.
  acknowledge: publicProcedure
    .input(z.object({ ids: z.array(z.string()).min(1) }))
    .mutation(async ({ ctx, input }) =>
      withWorkspaces(ctx, await asBadRequest(() => ops().acknowledgeTasksOp(ctx.db, input, deps())))
    ),

  setBlocked: publicProcedure
    .input(
      z.object({
        ids: z.array(z.string()).min(1),
        blocked: z.boolean(),
        comment: z.string().nullable().optional(),
        until: z.string().nullable().optional()
      })
    )
    .mutation(async ({ ctx, input }) =>
      withWorkspaces(ctx, await asBadRequest(() => ops().setTasksBlockedOp(ctx.db, input, deps())))
    ),

  snooze: publicProcedure
    .input(z.object({ ids: z.array(z.string()).min(1), until: z.string().nullable() }))
    .mutation(async ({ ctx, input }) =>
      withWorkspaces(ctx, await asBadRequest(() => ops().snoozeTasksOp(ctx.db, input, deps())))
    ),

  // "Start fresh" / reset conversation: a reset intent (`session_resets`) the hub
  // delivers to the task's computers, whose session ledger then resolves no earlier
  // session for the tab (robustness plan §9). Works with the computer offline.
  // Returns the task.
  //
  // Per tab (v201): `tabId` names the terminal tab whose session resets; omitted =
  // the main tab. Other tabs keep theirs.
  resetConversation: publicProcedure
    .input(z.object({ id: z.string(), mode: z.string(), tabId: z.string().optional() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ops().getTaskOp(ctx.db, input.id)
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      if (input.tabId && input.tabId !== mainAgentTabId(existing)) {
        const tab = await ctx.db.get('SELECT id FROM terminal_tabs WHERE id = ? AND task_id = ?', [
          input.tabId,
          existing.id
        ])
        if (!tab) throw new TRPCError({ code: 'NOT_FOUND', message: 'Agent tab not found' })
      }
      await resetConversation(ctx.db, {
        taskId: input.id,
        mode: input.mode,
        scope: { tabId: input.tabId ?? mainAgentTabId(existing) }
      })
      getTaskOnMutation()?.()
      const r = await ops().getTaskOp(ctx.db, input.id)
      if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      return r
    }),

  // Switch the task's agent back to an EARLIER session (sessions sidebar).
  // Appends a `user-selected` row to the computer's session ledger, which becomes
  // the newest honored row → the spawn-time resolver → `--resume <picked>` on the
  // next spawn. Durable by
  // construction: it survives a reopen even if the respawn never confirms (a
  // provider without hooks never does). The caller restarts the terminal after
  // this returns. `isHonoredConversation` is the anti-laundering guard — only a
  // conversation this task+mode already owns can be selected. Returns the
  // refreshed task.
  switchConversation: publicProcedure
    .input(
      z.object({
        id: z.string(),
        mode: z.string(),
        conversationId: z.string(),
        // The mode that ran it. The chat ↔ terminal partner: the conversation
        // moves over (a hand-off, chat A); absent = `mode` itself.
        sourceMode: z.string().optional(),
        // The terminal tab picking it (omitted = the main tab). A session of
        // another tab MOVES here (that tab no longer resumes it).
        tabId: z.string().optional()
      })
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await ops().getTaskOp(ctx.db, input.id)
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      if (input.tabId && input.tabId !== mainAgentTabId(existing)) {
        const tab = await ctx.db.get('SELECT id FROM terminal_tabs WHERE id = ? AND task_id = ?', [
          input.tabId,
          existing.id
        ])
        if (!tab) throw new TRPCError({ code: 'NOT_FOUND', message: 'Agent tab not found' })
      }
      const outcome = await asOffline(() =>
        switchConversation(
          ctx.db,
          {
            taskId: input.id,
            mode: input.mode,
            conversationId: input.conversationId,
            ...(input.sourceMode ? { sourceMode: input.sourceMode } : {}),
            tabId: input.tabId ?? mainAgentTabId(existing)
          },
          {
            // Never two processes on one conversation: a chat still running it — on
            // its computer — stops (and has exited) before the terminal resumes it.
            release: (taskId, conversationId) =>
              releaseConversation('chat', taskId, conversationId),
            // …and a terminal tab running it keeps it: the pick is refused, naming
            // that tab (never a silent stop of the user's live agent).
            liveInOtherTab: async (taskId, conversationId, tabId) => {
              const live = liveConversationSession('terminal', taskId, conversationId)
              const holderTab = live ? live.slice(live.indexOf(':') + 1) : null
              if (!holderTab || holderTab === tabId) return null
              const row = await ctx.db.get<{ label: string | null; is_main: number }>(
                'SELECT label, is_main FROM terminal_tabs WHERE id = ?',
                [holderTab]
              )
              return row?.label || (row?.is_main || holderTab === taskId ? 'Main' : holderTab)
            }
          }
        )
      )
      if (typeof outcome === 'object') {
        throw new TRPCError({
          code: 'CONFLICT',
          message: conversationInOtherTabMessage(outcome.inUseBy)
        })
      }
      if (outcome !== 'switched') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            outcome === 'not-partner'
              ? `A ${input.sourceMode} session cannot move to ${input.mode}`
              : 'Not a session of this task'
        })
      }
      getTaskOnMutation()?.()
      const r = await ops().getTaskOp(ctx.db, input.id)
      if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      return r
    }),

  // Delete a session from the task (sessions sidebar). Writes a
  // `session_deletions` tombstone — never a `DELETE FROM` — so the provenance
  // history stays intact while every reader (sidebar list, message history,
  // resume decision) excludes it in SQL. The provider's own transcript on disk is
  // untouched; slay didn't write it. Refuses the CURRENT session: a live agent is
  // running on it, so hiding it would leave the terminal bound to a session the
  // UI says is gone. Returns the refreshed task.
  deleteConversation: publicProcedure
    .input(z.object({ id: z.string(), mode: z.string(), conversationId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ops().getTaskOp(ctx.db, input.id)
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      const outcome = await asOffline(() =>
        deleteSession(ctx.db, input.id, input.mode, input.conversationId)
      )
      if (outcome === 'not-honored')
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a session of this task' })
      if (outcome === 'current')
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Switch to another session before deleting the current one'
        })
      getTaskOnMutation()?.()
      const r = await ops().getTaskOp(ctx.db, input.id)
      if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      return r
    }),

  updateMany: publicProcedure
    .input(z.unknown())
    .mutation(({ ctx, input }) =>
      asBadRequest(() =>
        ops().updateOrCompleteManyTasksOp(
          ctx.db,
          input as never,
          { ...deps(), ...getTaskCompletionDeps() },
          { force: true }
        )
      )
    ),

  // Move tasks to another project on this hub: subtasks, tags, detaching, status
  // re-homing — one transaction (ops/move-to-project.ts). `update` / `updateMany`
  // with a `projectId` take the same path.
  moveToProject: publicProcedure
    .input(moveTasksToProjectInputSchema)
    .mutation(async ({ ctx, input }) => {
      const result = await asBadRequest(() =>
        ops().moveTasksToProjectRequestOp(ctx.db, input, deps())
      )
      return result
    }),

  // What a move would do (the move dialog's summary). Writes nothing.
  movePreview: publicProcedure
    .input(movePreviewInputSchema)
    .query(({ ctx, input }) => asBadRequest(() => ops().previewMoveToProjectOp(ctx.db, input))),

  // A fresh follow-up of a task, in a project of this hub (ops/duplicate.ts).
  duplicate: publicProcedure.input(duplicateTaskInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await ops().duplicateTaskOp(ctx.db, input, deps())
    } catch (e) {
      // Matched by `code` (ops/duplicate.ts, ops/create.ts): this router stays free
      // of those electron-coupled imports.
      const code = (e as { code?: string })?.code
      if (code === 'TASK_NOT_FOUND' || code === 'PROJECT_NOT_FOUND')
        throw new TRPCError({ code: 'NOT_FOUND', message: (e as Error).message })
      throw e
    }
  }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => ops().deleteTaskOp(ctx.db, input.id, deps())),

  deleteMany: publicProcedure
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(({ ctx, input }) => ops().deleteManyTasksOp(ctx.db, input.ids, deps())),

  restore: publicProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const r = await ops().restoreTaskOp(ctx.db, input.id, deps())
    if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
    if (me(ctx)) return (await overlayWorkspace(ctx.db, r, me(ctx))) ?? r
    return r
  }),

  // Archiving closes the tasks' tabs (`archiveTasksOp`).
  archive: publicProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const r = await ops().archiveTaskOp(ctx.db, input.id, {
      ...deps(),
      closeTaskTab: getTaskCompletionDeps().closeTaskTab
    })
    if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
    if (me(ctx)) return (await overlayWorkspace(ctx.db, r, me(ctx))) ?? r
    return r
  }),

  archiveMany: publicProcedure
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(({ ctx, input }) =>
      ops().archiveManyTasksOp(ctx.db, input.ids, {
        ...deps(),
        closeTaskTab: getTaskCompletionDeps().closeTaskTab
      })
    ),

  unarchive: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const r = await ops().unarchiveTaskOp(ctx.db, input.id, deps())
      if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      return r
    }),

  // Order and blocker writes name the rows they moved / (un)blocked, so every other
  // client patches them live (`notify.onTasksChanged`).
  reorder: publicProcedure
    .input(z.object({ taskIds: z.array(z.string()) }))
    .mutation(({ ctx, input }) => ops().reorderTasksOp(ctx.db, input.taskIds, deps())),

  reorderPinned: publicProcedure
    .input(z.object({ taskIds: z.array(z.string()) }))
    .mutation(({ ctx, input }) => ops().reorderPinnedTasksOp(ctx.db, input.taskIds, deps())),

  setBrowserTabLocked: publicProcedure
    .input(z.object({ taskId: z.string(), tabId: z.string(), locked: z.boolean() }))
    .mutation(({ ctx, input }) =>
      ops().setBrowserTabLockedOp(ctx.db, input.taskId, input.tabId, input.locked, deps())
    ),

  // Start the task's main agent on the hub: spawn props, cwd (repo discovery on the
  // task's computer), resume conversation and execution context resolved from what
  // the hub stores, the same way the desktop resolves them. Starts only when no
  // session is live; a concurrent call joins the start in flight. See ./main-agent.ts.
  startMainAgent: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        cols: z.number().int().positive().optional(),
        rows: z.number().int().positive().optional()
      })
    )
    .mutation(({ ctx, input }) =>
      startMainAgent(ctx.db, input, (id) => ops().getTaskOp(ctx.db, id))
    ),

  promoteMainAgent: publicProcedure
    .input(z.object({ taskId: z.string(), tabId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await promoteMainAgent(ctx.db, input.taskId, input.tabId)
      getTaskOnMutation()?.({ taskIds: [input.taskId] })
      return overlayWorkspace(ctx.db, await ops().getTaskOp(ctx.db, input.taskId), me(ctx))
    }),

  // Switch the main agent's mode: stop it, store the mode with conversations
  // cleared. One implementation for desktop, mobile and the CLI — see ./main-agent.ts.
  switchMode: publicProcedure
    .input(z.object({ taskId: z.string(), mode: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      switchMainAgentMode(ctx.db, input, {
        getTask: (id) => ops().getTaskOp(ctx.db, id),
        update: (u) => asBadRequest(() => ops().updateTaskOp(ctx.db, u, deps()))
      })
    ),

  // --- Dependencies ---
  getBlockers: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => ops().getBlockersOp(ctx.db, input.taskId)),

  getAllBlockedTaskIds: publicProcedure.query(({ ctx }) => ops().getAllBlockedTaskIdsOp(ctx.db)),

  getBlocking: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => ops().getBlockingOp(ctx.db, input.taskId)),

  // A link waits for its blocker to reach `state` (default done) and clears itself
  // then (`blocker-wait.ts`); `state` is new — an older hub ignores it (`blocker-waits`).
  addBlocker: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        blockerTaskId: z.string(),
        state: snoozeWatchStateSchema.optional()
      })
    )
    .mutation(({ ctx, input }) =>
      asBadRequest(() =>
        ops().addBlockerOp(ctx.db, input.taskId, input.blockerTaskId, deps(), input.state)
      )
    ),

  /** Each of the task's links: its blocker, what it waits for, whether it got there. */
  getBlockerWaits: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => ops().getBlockerWaitsOp(ctx.db, input.taskId)),

  /** What one link waits for: changed, and re-armed (met again only if already so). */
  setBlockerState: publicProcedure
    .input(
      z.object({ taskId: z.string(), blockerTaskId: z.string(), state: snoozeWatchStateSchema })
    )
    .mutation(({ ctx, input }) =>
      asBadRequest(() =>
        ops().setBlockerStateOp(ctx.db, input.taskId, input.blockerTaskId, input.state, deps())
      )
    ),

  /**
   * The Blocked popover: the task's links still blocking become exactly these (met ones
   * stay); `refuseMet` refuses tasks all there already. Behind 'blocked-until'.
   */
  setBlockerWaits: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        blockers: z
          .array(z.object({ blockerTaskId: z.string(), state: snoozeWatchStateSchema }))
          .max(SNOOZE_WATCH_LIMIT),
        refuseMet: z.boolean().optional(),
        /** Unblocked once all got there, or the first one (hub feature 'blocker-match'). */
        match: z.enum(['all', 'any']).optional()
      })
    )
    .mutation(({ ctx, input }) =>
      asBadRequest(() =>
        ops().setBlockerWaitsOp(ctx.db, input.taskId, input.blockers, deps(), {
          refuseMet: input.refuseMet,
          match: input.match
        })
      )
    ),

  removeBlocker: publicProcedure
    .input(z.object({ taskId: z.string(), blockerTaskId: z.string() }))
    .mutation(({ ctx, input }) =>
      ops().removeBlockerOp(ctx.db, input.taskId, input.blockerTaskId, deps())
    ),

  setBlockers: publicProcedure
    .input(z.object({ taskId: z.string(), blockerTaskIds: z.array(z.string()) }))
    .mutation(({ ctx, input }) =>
      asBadRequest(() => ops().setBlockersOp(ctx.db, input.taskId, input.blockerTaskIds, deps()))
    ),

  // --- Board ---
  // `rows: 'card'`: card rows (no page-only fields, `TASK_CARD_OMITTED_FIELDS`), a
  // fraction of the bytes; absent (older clients): full rows.
  // `encoding: 'columns'`: the rows as `taskColumns` (each key once), `tasks` empty.
  // `epoch` + `revision` (`board-revisions`): the board revision it is up to, read
  // before the rows — what `loadBoardChanges` takes after a dropped socket.
  loadBoardData: publicProcedure.input(boardRowsInput).query(async ({ ctx, input }) => {
    const journal = getBoardJournal()
    const at = journal ? { epoch: journal.epoch, revision: journal.revision } : {}
    const loaded = { ...(await ops().loadBoardDataOp(ctx.db, input ?? {})), ...at }
    const board = me(ctx)
      ? { ...loaded, tasks: await overlayWorkspaces(ctx.db, loaded.tasks, me(ctx)) }
      : loaded
    return input?.encoding === 'columns' ? boardAsColumns(board) : board
  }),
  // What changed on the board since a revision the caller holds — the catch-up after a
  // dropped socket — or `full: true` when a whole board is due (another epoch, too far
  // behind, a change of unknown scope or an access change since). `board-revisions`.
  loadBoardChanges: publicProcedure
    .input(
      z.object({
        epoch: z.string().max(100),
        sinceRevision: z.number().int(),
        rows: z.enum(['full', 'card']).optional(),
        archived: z.enum(['include', 'exclude']).optional()
      })
    )
    .query(async ({ ctx, input }) => {
      const changes = await ops().loadBoardChangesOp(ctx.db, getBoardJournal(), input, me(ctx))
      return 'full' in changes || !me(ctx)
        ? changes
        : { ...changes, tasks: await overlayWorkspaces(ctx.db, changes.tasks, me(ctx)) }
    }),
  // A few rows of the board — what the renderer patches in when a
  // `notify.onTasksChanged` event names the changed tasks. Capped: an event
  // naming more rows than this is cheaper as a full board reload.
  loadBoardRows: publicProcedure
    .input(
      z.object({
        ids: z.array(z.string()).max(500),
        rows: z.enum(['full', 'card']).optional(),
        archived: z.enum(['include', 'exclude']).optional()
      })
    )
    .query(async ({ ctx, input }) => {
      const rows = await ops().loadBoardRowsOp(ctx.db, input.ids, {
        rows: input.rows,
        archived: input.archived
      })
      return me(ctx)
        ? { ...rows, tasks: await overlayWorkspaces(ctx.db, rows.tasks, me(ctx)) }
        : rows
    }),
  // A project's archived tasks — what a board loaded with `archived: 'exclude'` leaves
  // out, for the views that show them ("Show archived", the project's pull requests).
  loadArchivedRows: publicProcedure
    .input(z.object({ projectId: z.string(), rows: z.enum(['full', 'card']).optional() }))
    .query(async ({ ctx, input }) => {
      const rows = await ops().loadArchivedRowsOp(ctx.db, input.projectId, { rows: input.rows })
      return me(ctx)
        ? { ...rows, tasks: await overlayWorkspaces(ctx.db, rows.tasks, me(ctx)) }
        : rows
    }),

  // Title + description search on the hub, archived tasks included (a client's board
  // may not hold them). Card rows, best match first; scoped to the caller's projects.
  search: publicProcedure
    .input(
      z.object({
        query: z.string().max(500),
        projectId: z.string().optional(),
        limit: z.number().int().min(1).max(SEARCH_TASKS_MAX_LIMIT).optional()
      })
    )
    .query(async ({ ctx, input }) => {
      const result = await ops().searchTasksOp(ctx.db, input, await getTaskSearchScope()(ctx))
      return me(ctx)
        ? { ...result, tasks: await overlayWorkspaces(ctx.db, result.tasks, me(ctx)) }
        : result
    }),

  // Backlinks: other tasks whose description or reports mention this one (`mentions.ts`),
  // within the caller's projects.
  mentions: publicProcedure
    .input(z.object({ taskId: z.string().min(6) }))
    .query(async ({ ctx, input }) =>
      findTaskMentions(ctx.db, input.taskId, await getTaskSearchScope()(ctx))
    ),

  // --- Subscription ---
  // Fires on any task mutation. Replaces the renderer's `tasks:changed` polling once
  // it cuts over (slice 5). Subscribers refetch. Emits the changed task's ids (it
  // emitted nothing before; no client reads the value) so the owner gate can send
  // each user only their own projects' changes (T-17).
  onChanged: publicProcedure.subscription(() =>
    observable<{ taskId: string; projectId: string }>((emit) => {
      const handler = (e: { taskId: string; projectId: string }): void =>
        emit.next({ taskId: e.taskId, projectId: e.projectId })
      // Row changes (each names its project); not `task:paths-changed` (onPathsChanged),
      // `task:layout-changed` (onLayoutChanged; its write emits `task:updated`) nor
      // `task:access-changed` (the owner gate's, emitted along with a row change).
      const events: Exclude<
        keyof TaskEventMap,
        'task:paths-changed' | 'task:layout-changed' | 'task:access-changed'
      >[] = [
        'task:created',
        'task:archived',
        'task:unarchived',
        'task:updated',
        'task:deleted',
        'task:restored',
        'task:tag-changed'
      ]
      for (const e of events) taskEvents.on(e, handler)
      return () => {
        for (const e of events) taskEvents.off(e, handler)
      }
    })
  ),

  // A task's worktree path / base dir changed (`task:paths-changed`): clients drop
  // their copy of its paths and read them again (`task.paths`). Their reads are not
  // keyed on the row's version, so a status or title change never re-reads them.
  onPathsChanged: publicProcedure.subscription(() =>
    observable<{ taskId: string }>((emit) => {
      const handler = (e: { taskId: string }): void => emit.next({ taskId: e.taskId })
      taskEvents.on('task:paths-changed', handler)
      return () => {
        taskEvents.off('task:paths-changed', handler)
      }
    })
  ),

  // A layout change made outside the task view (`slay panels layout …`, REST). The
  // layout itself arrives with the row; open views offer Undo on an agent's change
  // and release removed panels' state.
  onLayoutChanged: publicProcedure.subscription(() =>
    observable<TaskLayoutChangedEvent>((emit) => {
      const handler = (e: TaskLayoutChangedEvent): void => emit.next(e)
      taskEvents.on('task:layout-changed', handler)
      return () => {
        taskEvents.off('task:layout-changed', handler)
      }
    })
  )
})
