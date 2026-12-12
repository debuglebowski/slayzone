import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import {
  listTabsForTask,
  createTabRow,
  splitTabRow,
  moveTabToGroup,
  updateTabRow,
  deleteTab,
  ensureMainTab
} from './tabs-store'
import { listHibernatedSessionIds, listAutoRestoreTaskIds } from './tab-flags'
import { tabsEvents, type TabsChangedPayload } from './events'
import type { CreateTerminalTabInput, UpdateTerminalTabInput } from '../shared/types'
import { router, publicProcedure } from '@slayzone/trpc-server'

// Mirrors the 7 `tabs:*` IPC handlers (task-terminals/src/main/handlers.ts) plus
// the `tabs:changed` broadcast. Both the still-registered IPC handlers and these
// procedures call the same electron-free store (@slayzone/task-terminals/server),
// so IPC + tRPC coexist over one implementation. Renderer cutover + handler
// deletion are a later slice.
//
// create/update pass their shapes through unchecked (mirror the diagnostics /
// test-panel routers — the still-live IPC path validates by TypeScript only).
const createInput = z.unknown() as unknown as z.ZodType<CreateTerminalTabInput>
const updateInput = z.unknown() as unknown as z.ZodType<UpdateTerminalTabInput>

export const taskTerminalsRouter = router({
  list: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => listTabsForTask(ctx.db, input.taskId)),

  /** Main-tab session ids flagged hibernated — seeds the renderer's 💤 dots at boot. */
  listHibernatedSessions: publicProcedure.query(({ ctx }) => listHibernatedSessionIds(ctx.db)),

  /** Task ids whose main session was alive at last shutdown and isn't
   *  hibernated — the boot-restore set (see `listAutoRestoreTaskIds`). */
  listAutoRestoreTasks: publicProcedure.query(({ ctx }) => listAutoRestoreTaskIds(ctx.db)),

  create: publicProcedure.input(createInput).mutation(async ({ ctx, input }) => {
    const tab = await createTabRow(ctx.db, input)
    tabsEvents.emit('tabs:changed', { taskId: input.taskId })
    return tab
  }),

  /** A new pane beside the tab: a terminal, or `mode` (an agent). */
  split: publicProcedure
    .input(z.object({ tabId: z.string(), mode: z.string().min(1).optional() }))
    .mutation(({ ctx, input }) => splitTabRow(ctx.db, input.tabId, input.mode)),

  moveToGroup: publicProcedure
    .input(z.object({ tabId: z.string(), targetGroupId: z.string().nullable() }))
    .mutation(({ ctx, input }) => moveTabToGroup(ctx.db, input.tabId, input.targetGroupId)),

  update: publicProcedure.input(updateInput).mutation(async ({ ctx, input }) => {
    const tab = await updateTabRow(ctx.db, input)
    // A mode change restarts the tab's agent in every window showing it (an agent
    // panel's provider): they re-read the tabs, and the pane remounts in the new mode.
    if (tab && (input.mode !== undefined || input.label !== undefined))
      tabsEvents.emit('tabs:changed', { taskId: tab.taskId })
    return tab
  }),

  delete: publicProcedure
    .input(z.object({ tabId: z.string() }))
    .mutation(({ ctx, input }) => deleteTab(ctx.db, input.tabId)),

  ensureMain: publicProcedure
    .input(z.object({ taskId: z.string(), mode: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const tab = await ensureMainTab(ctx.db, input.taskId, input.mode)
      tabsEvents.emit('tabs:changed', { taskId: input.taskId })
      return tab
    }),

  /**
   * Emits whenever any task's tabs change (create/split/rename/cold-start).
   * Renderer subscribers filter by taskId. Replaces the `tabs:changed` IPC
   * broadcast once the renderer cuts over (slice 5).
   */
  onChanged: publicProcedure.subscription(() =>
    observable<TabsChangedPayload>((emit) => {
      const handler = (payload: TabsChangedPayload): void => {
        emit.next(payload)
      }
      tabsEvents.on('tabs:changed', handler)
      return () => {
        tabsEvents.off('tabs:changed', handler)
      }
    })
  )
})

export type TaskTerminalsRouter = typeof taskTerminalsRouter

/**
 * Where this router sits in the app router. `@slayzone/api` mounts `taskTerminalsRouter` at
 * `taskTerminals` and asserts the slice in its `router.ts`.
 */
export type TaskTerminalsMounts = { taskTerminals: TaskTerminalsRouter }
