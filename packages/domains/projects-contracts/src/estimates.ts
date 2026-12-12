/**
 * Task estimates (Linear-style). A project picks a scale (`projects.estimate_scale`;
 * null = estimates off; a new project starts on `DEFAULT_ESTIMATE_SCALE`); a task stores its estimate as points
 * (`tasks.task_size_estimate`, null = none). Points, not a scale index: sums stay meaningful
 * and a value survives a scale switch (shown on the new scale by its nearest step).
 */

export const ESTIMATE_SCALES = ['exponential', 'fibonacci', 'linear', 'tshirt'] as const
export type EstimateScale = (typeof ESTIMATE_SCALES)[number]

/** The scale a new project starts on: T-shirt sizes, which SuperSlay's Smart rule reads. */
export const DEFAULT_ESTIMATE_SCALE: EstimateScale = 'tshirt'

export interface EstimateOption {
  value: number
  label: string
}

export const ESTIMATE_SCALE_LABELS: Record<EstimateScale, string> = {
  exponential: 'Exponential (1, 2, 4, 8, 16)',
  fibonacci: 'Fibonacci (1, 2, 3, 5, 8)',
  linear: 'Linear (1, 2, 3, 4, 5)',
  tshirt: 'T-shirt (XS, S, M, L, XL)'
}

/** The largest estimate any scale stores (the API's bound). */
export const ESTIMATE_MAX = 16

const SCALE_OPTIONS: Record<EstimateScale, readonly EstimateOption[]> = {
  exponential: [1, 2, 4, 8, 16].map((v) => ({ value: v, label: String(v) })),
  fibonacci: [1, 2, 3, 5, 8].map((v) => ({ value: v, label: String(v) })),
  linear: [1, 2, 3, 4, 5].map((v) => ({ value: v, label: String(v) })),
  // Sizes as points (Linear's mapping), so a board sums them.
  tshirt: [
    { value: 1, label: 'XS' },
    { value: 2, label: 'S' },
    { value: 3, label: 'M' },
    { value: 5, label: 'L' },
    { value: 8, label: 'XL' }
  ]
}

/** A stored or sent scale; anything else (null, 'off', junk) is off. */
export function parseEstimateScale(raw: unknown): EstimateScale | null {
  return typeof raw === 'string' && (ESTIMATE_SCALES as readonly string[]).includes(raw)
    ? (raw as EstimateScale)
    : null
}

/** The values a picker offers on `scale`; none when estimates are off. */
export function estimateOptions(scale: EstimateScale | null | undefined): EstimateOption[] {
  return scale ? [...SCALE_OPTIONS[scale]] : []
}

/**
 * `value` as `scale` shows it: its number, or the nearest size on the t-shirt scale.
 * Empty when either is unset.
 */
export function formatEstimate(
  scale: EstimateScale | null | undefined,
  value: number | null | undefined
): string {
  if (!scale || value === null || value === undefined) return ''
  if (scale !== 'tshirt') return String(value)
  let best = SCALE_OPTIONS.tshirt[0]!
  for (const opt of SCALE_OPTIONS.tshirt) {
    if (Math.abs(opt.value - value) < Math.abs(best.value - value)) best = opt
  }
  return best.label
}

export type EstimateInputResult = { ok: true; value: number | null } | { ok: false; error: string }

/**
 * An estimate a caller sent (`slay tasks --estimate`: a number, or a size on the
 * t-shirt scale), checked against the project's scale. Null clears.
 */
export function parseEstimateInput(
  scale: EstimateScale | null | undefined,
  raw: unknown
): EstimateInputResult {
  if (raw === null) return { ok: true, value: null }
  if (!scale) {
    return {
      ok: false,
      error: 'Estimates are off for this project (Project settings › Tasks › Estimates).'
    }
  }
  const options = SCALE_OPTIONS[scale]
  const allowed = options.map((o) => o.label).join(', ')
  const text = String(raw).trim()
  const byLabel = options.find((o) => o.label.toLowerCase() === text.toLowerCase())
  const n = byLabel ? byLabel.value : /^\d+$/.test(text) ? Number(text) : NaN
  if (!options.some((o) => o.value === n)) {
    return { ok: false, error: `Estimate must be one of ${allowed}.` }
  }
  return { ok: true, value: n }
}

/** Total points of `tasks` (unestimated ones count nothing). */
export function sumEstimates(tasks: readonly { task_size_estimate?: number | null }[]): number {
  let sum = 0
  for (const t of tasks) sum += t.task_size_estimate ?? 0
  return sum
}
