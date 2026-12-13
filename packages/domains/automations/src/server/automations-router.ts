import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import { TRPCError } from '@trpc/server'
import {
  listAutomationsByProject,
  getAutomation,
  resolveAutomationRef,
  createAutomation,
  updateAutomation,
  deleteAutomation,
  toggleAutomation,
  reorderAutomations,
  listAutomationRuns,
  clearAutomationRuns
} from './automations-store'
import type { CreateAutomationInput, UpdateAutomationInput } from '@slayzone/automations/shared'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { getAutomationsEvents } from './automations-events'
import { AutomationConfigError } from './validate-automation'
// Adds `automationEngine` to the tRPC context type (read by `runManual`).
import './automation-engine-context'

// The Create/Update shapes carry nested trigger/condition/action configs; mirror
// the diagnostics router and pass them through unchecked (the still-live IPC
// path validated by TypeScript only). Renderer cutover is a later slice.
const config = z.object({
  type: z.string(),
  params: z.record(z.string(), z.unknown())
})
const editable = z.object({
  task_id: z.string().min(1).nullable().optional(),
  name: z.string().trim().min(1),
  description: z.string().optional(),
  trigger_config: config,
  conditions: z.array(config).optional(),
  actions: z.array(config).min(1),
  catchup_on_start: z.boolean().optional()
})
const createInput = editable.extend({
  project_id: z.string().min(1)
}) as z.ZodType<CreateAutomationInput>
const updateInput = editable.partial().extend({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  sort_order: z.number().int().optional()
}) as z.ZodType<UpdateAutomationInput>

async function save<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation
  } catch (error) {
    if (error instanceof AutomationConfigError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: error.message, cause: error })
    }
    throw error
  }
}

// Mirrors the 10 `db:automations:*` IPC handlers (automations/src/main/handlers.ts).
// Both call the same electron-free store (@slayzone/automations/server), so the
// still-registered IPC handlers and these procedures share one implementation
// while IPC + tRPC coexist. `runManual` drives the AutomationEngine, threaded in
// via ctx (TrpcContext.automationEngine) since it isn't a pure DB op.
export const automationsRouter = router({
  getByProject: publicProcedure
    .input(z.object({ projectId: z.string() }))
    .query(({ ctx, input }) => listAutomationsByProject(ctx.db, input.projectId)),

  get: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => getAutomation(ctx.db, input.id)),

  /** A reference's automation: by whole id or short prefix (one row names it). */
  resolveRef: publicProcedure
    .input(z.object({ ref: z.string().regex(/^[0-9a-fA-F][0-9a-fA-F-]{5,35}$/) }))
    .query(({ ctx, input }) => resolveAutomationRef(ctx.db, input.ref.toLowerCase())),

  create: publicProcedure
    .input(createInput)
    .mutation(({ ctx, input }) => save(createAutomation(ctx.db, input))),

  update: publicProcedure
    .input(updateInput)
    .mutation(({ ctx, input }) => save(updateAutomation(ctx.db, input))),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => deleteAutomation(ctx.db, input.id)),

  toggle: publicProcedure
    .input(z.object({ id: z.string(), enabled: z.boolean() }))
    .mutation(({ ctx, input }) => toggleAutomation(ctx.db, input.id, input.enabled)),

  reorder: publicProcedure
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(({ ctx, input }) => reorderAutomations(ctx.db, input.ids)),

  getRuns: publicProcedure
    // nonnegative (not positive): limit=0 is a valid "return none" the store
    // supports via SQL LIMIT 0 — the legacy IPC path accepted it.
    .input(z.object({ automationId: z.string(), limit: z.number().int().nonnegative().optional() }))
    .query(({ ctx, input }) => listAutomationRuns(ctx.db, input.automationId, input.limit)),

  runManual: publicProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    if (!ctx.automationEngine) {
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'Automation engine not available in this server context'
      })
    }
    return ctx.automationEngine.executeManual(input.id)
  }),

  clearRuns: publicProcedure
    .input(z.object({ automationId: z.string() }))
    .mutation(({ ctx, input }) => clearAutomationRuns(ctx.db, input.automationId)),

  // Fires when the AutomationEngine mutates automations. Mirrors the legacy
  // `automations:changed` send; renderer translates into cache invalidation.
  onChanged: publicProcedure.subscription(() =>
    observable<void>((emit) => {
      const handler = (): void => emit.next()
      const ev = getAutomationsEvents()
      ev.on('changed', handler)
      return () => ev.off('changed', handler)
    })
  )
})

export type AutomationsRouter = typeof automationsRouter

/** Where `@slayzone/api` mounts this router; it asserts the slice in its `router.ts`. */
export type AutomationsMounts = { automations: AutomationsRouter }
