/**
 * SuperSlay's Smart sort rule: one rule that orders the queue by a weighted blend of
 * four inputs, each 0–1 per task:
 * - Importance: priority, and a due date coming up (or passed)
 * - Quick: how little of your time it takes (the wait reason × the task's size)
 * - Unblocks: how long its agent works alone once you answer (the agent's next turn
 *   time estimate, else a guess: a question or a new task, on an L / XL task)
 * - Waited: how long it has waited on you, so nothing stays at the bottom for good
 * On top, the context: a meeting close by puts the tasks that fit before it first, and a
 * tired rest meter lifts quick ones and sinks big reviews.
 *
 * Pure. The app feeds in the clock, the next meeting, the rest meter and each wait's
 * next turn time estimate (`SmartContext`).
 */
import { formatEstimate } from '@slayzone/projects-contracts'
import type { SuperSlayReason, SuperSlayTask, WaitingTask } from './superslay'

export const SMART_INPUTS = ['importance', 'quick', 'unblocks', 'waited'] as const
export type SmartInput = (typeof SMART_INPUTS)[number]

export const SMART_INPUT_LABELS: Record<SmartInput, string> = {
  importance: 'Importance',
  quick: 'Quick',
  unblocks: 'Unblocks',
  waited: 'Waited'
}

/** How much each input counts, 0–5 each. */
export type SmartWeights = Record<SmartInput, number>

export const SMART_WEIGHT_MAX = 5

export type SmartPreset = 'balanced' | 'busy' | 'deadlines' | 'clear'

export const SMART_PRESETS: ReadonlyArray<{
  key: SmartPreset
  label: string
  weights: SmartWeights
}> = [
  {
    key: 'balanced',
    label: 'Balanced',
    weights: { importance: 3, quick: 3, unblocks: 3, waited: 1 }
  },
  {
    key: 'busy',
    label: 'Keep agents busy',
    weights: { importance: 1, quick: 3, unblocks: 5, waited: 1 }
  },
  {
    key: 'deadlines',
    label: 'Deadlines',
    weights: { importance: 5, quick: 1, unblocks: 1, waited: 1 }
  },
  {
    key: 'clear',
    label: 'Clear the queue',
    weights: { importance: 1, quick: 5, unblocks: 1, waited: 2 }
  }
]

export const DEFAULT_SMART_WEIGHTS: SmartWeights = SMART_PRESETS[0]!.weights

/** The preset `weights` are; null: custom. */
export function smartPresetOf(weights: SmartWeights): SmartPreset | null {
  return (
    SMART_PRESETS.find((p) => SMART_INPUTS.every((k) => p.weights[k] === weights[k]))?.key ?? null
  )
}

/** Stored weights, each a whole number clamped to 0–5; anything missing or junk: its default. */
export function parseSmartWeights(raw: unknown): SmartWeights {
  const out = { ...DEFAULT_SMART_WEIGHTS }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  const value = raw as Record<string, unknown>
  for (const k of SMART_INPUTS) {
    const v = value[k]
    if (typeof v === 'number' && Number.isFinite(v))
      out[k] = Math.min(SMART_WEIGHT_MAX, Math.max(0, Math.round(v)))
  }
  return out
}

// ── Size and your time ──────────────────────────────────────────────────────────

export type SmartSize = 'XS' | 'S' | 'M' | 'L' | 'XL'

/** Minutes a review of a finished task takes you, by its size. */
export const REVIEW_MINUTES: Record<SmartSize, number> = { XS: 2, S: 5, M: 15, L: 30, XL: 60 }

/** Minutes a question, a permission or a crash takes you, whatever the size. */
export const QUICK_HANDLE_MINUTES = 1
/** Minutes starting a new task takes you (read it, kick its agent off), whatever the size. */
export const NEW_HANDLE_MINUTES = 5

/** A task's size estimate points as a T-shirt size (the nearest); no estimate: M. */
export function smartSize(points: number | null | undefined): SmartSize {
  return points == null ? 'M' : (formatEstimate('tshirt', points) as SmartSize)
}

/** About how many minutes of your time the wait takes. */
export function handleMinutes(reason: SuperSlayReason, points: number | null | undefined): number {
  if (reason === 'finished' || reason === 'background') return REVIEW_MINUTES[smartSize(points)]
  return reason === 'new' ? NEW_HANDLE_MINUTES : QUICK_HANDLE_MINUTES
}

// ── Context ─────────────────────────────────────────────────────────────────────

/** What Smart reads besides the task. */
export interface SmartContext {
  /** Epoch ms. */
  now: number
  /** Minutes until the next meeting; null: none coming. */
  meetingInMinutes: number | null
  /** The rest meter, 0 (fresh) – 1 (full); null: no meter. */
  restMeter: number | null
  /** The task's next turn time estimate (minutes its agent works alone after your answer); null: unsaid. */
  nextTurnTimeEstimateOf: (taskId: string) => number | null
}

/** A meeting further off than this doesn't change the order. */
export const SMART_MEETING_HORIZON_MINUTES = 30
/** From this full on, the rest meter reads tired. */
export const SMART_TIRED_METER = 0.8
/** Tired: Quick counts this much more… */
const TIRED_QUICK_BOOST = 3
/** …and a review this long or longer counts half. */
const TIRED_BIG_MINUTES = 30

/**
 * The minutes its agent works alone once you answer: stated, or guessed — a question (a
 * plan to approve) or a new task to start, on an L / XL task, runs about as long as its
 * review takes; null: none known.
 */
export function nextTurnMinutes(
  w: WaitingTask,
  ctx: Pick<SmartContext, 'nextTurnTimeEstimateOf'>
): { minutes: number; stated: boolean } | null {
  const stated = ctx.nextTurnTimeEstimateOf(w.task.id)
  if (stated != null && stated > 0) return { minutes: stated, stated: true }
  const size = smartSize(w.task.task_size_estimate)
  if ((w.reason === 'asks' || w.reason === 'new') && (size === 'L' || size === 'XL'))
    return { minutes: REVIEW_MINUTES[size], stated: false }
  return null
}

/** What Smart reads from the rest state (`@slayzone/rest` `RestState`). */
export interface SmartRestInput {
  /** The rest meter (Smart rhythm); else null. */
  level: number | null
  /** The calendar event going on now, and the next one. */
  now: { kind: string } | null
  next: { kind: string; start: number } | null
}

/**
 * The meeting and the rest meter Smart weighs, from where the user's rest stands
 * (null: not known yet). In a meeting now, none is close by to fit work before.
 */
export function smartContextFromRest(
  rest: SmartRestInput | null,
  now: number
): Pick<SmartContext, 'meetingInMinutes' | 'restMeter'> {
  if (!rest) return { meetingInMinutes: null, restMeter: null }
  const inMeeting = rest.now?.kind === 'meeting'
  const next = !inMeeting && rest.next?.kind === 'meeting' ? rest.next : null
  return {
    meetingInMinutes: next ? Math.max(0, Math.round((next.start - now) / 60_000)) : null,
    restMeter: rest.level
  }
}

/** Whether the wait fits before a meeting close by. */
export function fitsBeforeMeeting(w: WaitingTask, ctx: SmartContext): boolean {
  const m = ctx.meetingInMinutes
  if (m == null || m <= 0 || m > SMART_MEETING_HORIZON_MINUTES) return false
  return handleMinutes(w.reason, w.task.task_size_estimate) <= m
}

const isTired = (ctx: SmartContext): boolean =>
  ctx.restMeter != null && ctx.restMeter >= SMART_TIRED_METER

// ── Score ───────────────────────────────────────────────────────────────────────

const DAY = 86_400_000
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** 1 overdue or due today, 0.6 tomorrow, 0.3 within a week, else 0. */
function dueness(task: Pick<SuperSlayTask, 'due_date'>, now: number): number {
  const due = task.due_date
  if (!due) return 0
  if (due <= dayOf(now)) return 1
  if (due <= dayOf(now + DAY)) return 0.6
  if (due <= dayOf(now + 7 * DAY)) return 0.3
  return 0
}

const logShare = (minutes: number, cap: number): number =>
  Math.log(1 + Math.min(Math.max(minutes, 0), cap)) / Math.log(1 + cap)

/** Each input for the wait, 0–1. */
export function smartInputs(w: WaitingTask, ctx: SmartContext): Record<SmartInput, number> {
  const t = w.task
  const prio = Math.min(5, Math.max(1, t.priority || 3))
  const run = nextTurnMinutes(w, ctx)
  return {
    importance: 0.6 * ((5 - prio) / 4) + 0.4 * dueness(t, ctx.now),
    quick: 1 - logShare(handleMinutes(w.reason, t.task_size_estimate), 60),
    unblocks: run ? logShare(run.minutes, 120) : 0,
    waited: w.since == null ? 0 : Math.min(Math.max(ctx.now - w.since, 0) / 3_600_000, 1)
  }
}

export interface SmartScore {
  score: number
  /** Each input's weighted part of the score (before a tired halving). */
  parts: Record<SmartInput, number>
  fits: boolean
  tired: boolean
}

export function smartScore(weights: SmartWeights, w: WaitingTask, ctx: SmartContext): SmartScore {
  const inputs = smartInputs(w, ctx)
  const tired = isTired(ctx)
  const parts = {} as Record<SmartInput, number>
  let score = 0
  for (const k of SMART_INPUTS) {
    const weight = weights[k] + (tired && k === 'quick' ? TIRED_QUICK_BOOST : 0)
    parts[k] = weight * inputs[k]
    score += parts[k]
  }
  if (tired && handleMinutes(w.reason, w.task.task_size_estimate) >= TIRED_BIG_MINUTES) score *= 0.5
  return { score, parts, fits: fitsBeforeMeeting(w, ctx), tired }
}

/** The Smart rule's order: fitting before a close meeting first, then the higher score. */
export function smartCompare(
  weights: SmartWeights,
  a: WaitingTask,
  b: WaitingTask,
  ctx: SmartContext
): number {
  const x = smartScore(weights, a, ctx)
  const y = smartScore(weights, b, ctx)
  if (x.fits !== y.fits) return x.fits ? -1 : 1
  return y.score - x.score
}

// ── Why here ────────────────────────────────────────────────────────────────────

export type SmartWhyKey = SmartInput | 'fits'

export interface SmartWhy {
  /** The top reason, as the queue's chip shows it. */
  key: SmartWhyKey
  label: string
  /** Each input's share of the score (sums to 1; all 0 for a zero score). */
  shares: Array<{ input: SmartInput; share: number }>
  tired: boolean
}

function importanceLabel(task: SuperSlayTask, now: number): string {
  const due = task.due_date
  if (due && due < dayOf(now)) return 'overdue'
  if (due && due === dayOf(now)) return 'due today'
  if (due && due === dayOf(now + DAY)) return 'due tomorrow'
  if (task.priority === 1) return 'urgent'
  if (task.priority === 2) return 'high priority'
  return due ? `due ${due}` : 'priority'
}

/** Why Smart put the wait where it is: its top reason and the full breakdown. */
export function smartWhy(weights: SmartWeights, w: WaitingTask, ctx: SmartContext): SmartWhy {
  const s = smartScore(weights, w, ctx)
  const total = SMART_INPUTS.reduce((sum, k) => sum + s.parts[k], 0)
  const shares = SMART_INPUTS.map((input) => ({
    input,
    share: total > 0 ? s.parts[input] / total : 0
  }))
  const minutes = handleMinutes(w.reason, w.task.task_size_estimate)
  const base = { shares, tired: s.tired }
  if (s.fits) return { ...base, key: 'fits', label: `fits · ~${minutes} min` }
  let best: SmartInput = 'importance'
  for (const k of SMART_INPUTS) if (s.parts[k] > s.parts[best]) best = k
  switch (best) {
    case 'quick':
      return { ...base, key: best, label: `quick · ~${minutes} min` }
    case 'unblocks':
      return { ...base, key: best, label: `unblocks ~${nextTurnMinutes(w, ctx)?.minutes ?? 0} min` }
    case 'waited': {
      const min = w.since == null ? 0 : Math.round((ctx.now - w.since) / 60_000)
      return { ...base, key: best, label: `waited ${min} min` }
    }
    default:
      return { ...base, key: best, label: importanceLabel(w.task, ctx.now) }
  }
}
