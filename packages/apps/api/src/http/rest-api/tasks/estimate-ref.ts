import type { SlayzoneDb } from '@slayzone/platform'
import { parseEstimateInput, parseEstimateScale } from '@slayzone/projects-contracts'
import { renameLegacyTaskInputKeys } from '@slayzone/task-contracts'
import type { ResolveFailure } from '../resolve'

/**
 * `taskSizeEstimate` in a task create / update body (the CLI's `--task-size-estimate`):
 * a number or a t-shirt size by name, checked against the scale of `projectId` (the
 * task's project, or the one it moves to). `null` clears. The body's
 * `taskSizeEstimate` is then the points. Legacy keys (`estimate`, `progress`, …,
 * `LEGACY_TASK_INPUT_KEYS`) are moved to their names now first.
 *
 * Mutates `body`. Answers a failure to send back as is, or null.
 */
export async function applyTaskSizeEstimateRef(
  db: SlayzoneDb,
  body: Record<string, unknown>,
  projectId: string
): Promise<ResolveFailure | null> {
  renameLegacyTaskInputKeys(body)
  if (body.taskSizeEstimate === undefined) return null
  const row = await db.get<{ estimate_scale: string | null }>(
    'SELECT estimate_scale FROM projects WHERE id = ? LIMIT 1',
    [projectId]
  )
  const parsed = parseEstimateInput(parseEstimateScale(row?.estimate_scale), body.taskSizeEstimate)
  if (!parsed.ok) return { status: 400, error: parsed.error }
  body.taskSizeEstimate = parsed.value
  return null
}
