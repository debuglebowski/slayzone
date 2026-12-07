import type { SlayzoneDb } from '@slayzone/platform'
import { parseEstimateInput, parseEstimateScale } from '@slayzone/projects-contracts'
import type { ResolveFailure } from '../resolve'

/**
 * `estimate` in a task create / update body (the CLI's `--estimate`): a number or a
 * t-shirt size by name, checked against the scale of `projectId` (the task's project,
 * or the one it moves to). `null` clears. The body's `estimate` is then the points.
 *
 * Mutates `body`. Answers a failure to send back as is, or null.
 */
export async function applyEstimateRef(
  db: SlayzoneDb,
  body: Record<string, unknown>,
  projectId: string
): Promise<ResolveFailure | null> {
  if (!('estimate' in body) || body.estimate === undefined) return null
  const row = await db.get<{ estimate_scale: string | null }>(
    'SELECT estimate_scale FROM projects WHERE id = ? LIMIT 1',
    [projectId]
  )
  const parsed = parseEstimateInput(parseEstimateScale(row?.estimate_scale), body.estimate)
  if (!parsed.ok) return { status: 400, error: parsed.error }
  body.estimate = parsed.value
  return null
}
