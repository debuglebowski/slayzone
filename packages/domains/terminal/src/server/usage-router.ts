// The `app.usage` router: provider usage limits. The provider rows are agents
// (this domain's table) read from ctx.db; only the HTTP call needs the Electron host,
// through the seam in `./usage-router-deps`. `@slayzone/api` mounts it at `app.usage`.
import { z } from 'zod'
import type { SlayzoneDb } from '@slayzone/platform'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { getUsageHost } from './usage-router-deps'

const anyInput = z.unknown()

export async function fetchConfiguredProviderUsage(db: SlayzoneDb, force?: boolean) {
  const customRows = (await db.all(
    'SELECT id, label, usage_config FROM agents WHERE usage_config IS NOT NULL AND enabled = 1'
  )) as { id: string; label: string; usage_config: string }[]
  const builtinRows = (await db.all(
    "SELECT id, enabled FROM agents WHERE id IN ('claude-code', 'codex')"
  )) as { id: string; enabled: number }[]
  const builtinEnabled = Object.fromEntries(builtinRows.map((r) => [r.id, r.enabled === 1]))
  return getUsageHost().usageFetch({ customRows, builtinEnabled }, force)
}

// Usage
export const appUsageRouter = router({
  fetch: publicProcedure
    .input(z.object({ force: z.boolean().optional() }).optional())
    .query(({ ctx, input }) => fetchConfiguredProviderUsage(ctx.db, input?.force)),
  test: publicProcedure
    .input(anyInput)
    .mutation(({ input }) => getUsageHost().usageTest(input as never))
})

export type AppUsageRouter = typeof appUsageRouter
/** Where `@slayzone/api` mounts it: `app.usage`. */
export type AppUsageMounts = { app: { usage: AppUsageRouter } }
