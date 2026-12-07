/**
 * "Move a task with its pull request" — the PR phases, the per-project mapping from a
 * phase to where the task goes, and the task row's `pr_state` the board shows. The
 * hub's watcher (`@slayzone/worktrees` `pr-merge-done-*`, `pr-status-sync.ts`), the
 * settings UI and the card share it.
 *
 * Master switch: {@link PR_MERGE_MARKS_DONE_SETTING} (its key kept from when merged →
 * done was the only move; off = a PR moves nothing).
 */

/** Where a task's PR is, as the board shows it. */
export const PR_PHASES = [
  'draft',
  'ready',
  'changes_requested',
  'approved',
  'merged',
  'closed'
] as const

export type PrPhase = (typeof PR_PHASES)[number]

export const PR_PHASE_LABEL: Record<PrPhase, string> = {
  draft: 'Draft',
  ready: 'Ready for review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  merged: 'Merged',
  closed: 'Closed unmerged'
}

/**
 * Where a phase moves its task: `stay` (no move), `done` (the project's completed
 * column, whatever it is named), or a column (id, else label — resolved per project).
 */
export type PrStatusTarget = string

export const PR_TARGET_STAY = 'stay'
export const PR_TARGET_DONE = 'done'

export type PrStatusMapping = Record<PrPhase, PrStatusTarget>

/** Hub setting a project may override: JSON of the phases that differ from the defaults. */
export const PR_STATUS_MAPPING_SETTING = 'pr_status_mapping'

export const DEFAULT_PR_STATUS_MAPPING: Readonly<PrStatusMapping> = Object.freeze({
  draft: 'in_progress',
  ready: 'review',
  changes_requested: 'in_progress',
  approved: PR_TARGET_STAY,
  merged: PR_TARGET_DONE,
  closed: PR_TARGET_STAY
})

const isPhase = (value: unknown): value is PrPhase =>
  typeof value === 'string' && (PR_PHASES as readonly string[]).includes(value)

/** The setting's value as a full mapping: each phase it names, else the default. */
export function parsePrStatusMapping(value: string | null | undefined): PrStatusMapping {
  const mapping: PrStatusMapping = { ...DEFAULT_PR_STATUS_MAPPING }
  if (!value) return mapping
  let raw: unknown
  try {
    raw = JSON.parse(value)
  } catch {
    return mapping
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return mapping
  for (const [phase, target] of Object.entries(raw as Record<string, unknown>))
    if (isPhase(phase) && typeof target === 'string' && target.trim())
      mapping[phase] = target.trim()
  return mapping
}

/** The setting's value for `mapping`: only what differs from the defaults; null = none. */
export function serializePrStatusMapping(mapping: PrStatusMapping): string | null {
  const diff: Partial<PrStatusMapping> = {}
  for (const phase of PR_PHASES)
    if (mapping[phase] !== DEFAULT_PR_STATUS_MAPPING[phase]) diff[phase] = mapping[phase]
  return Object.keys(diff).length === 0 ? null : JSON.stringify(diff)
}

/** A task row's `pr_state`: a phase, or null (no PR seen). */
export function parseTaskPrState(value: unknown): PrPhase | null {
  return isPhase(value) ? value : null
}

/** A status change the PR made (the task history's "Moved by PR #N"). */
export interface PrStatusCause {
  kind: 'pr'
  prNumber: number
  prUrl: string
}
