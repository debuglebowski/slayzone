import type { SuperSlayShowVia } from '@slayzone/history/shared'
import type { SuperSlaySlideStyle } from '@slayzone/tabs-state'

/**
 * The slide between two task pages as SuperSlay moves on: the old page goes out one
 * side as the new one comes in from the other, the way the queue runs (forward: up,
 * the new from below; sideways: left, the new from the right; the setting's `slide`). Short, so it never holds up slaying: the new page takes clicks
 * and keys at once; the old one is inert while it goes. None under reduced motion.
 */
export type SuperSlaySlide = 'forward' | 'back'

export const SUPERSLAY_SLIDE_MS = 180
const EASING = 'cubic-bezier(0.2, 0, 0, 1)'

/**
 * Which way a move from `fromId` to `toId` slides. Entering (no `via`) and a move from
 * or to nothing (all slain) do not slide. J and moving on go forward, K back; a pick or
 * an undo follows the two tasks' places in the queue (forward when either is outside it).
 */
export function superSlaySlideOf({
  queueIds,
  fromId,
  toId,
  via
}: {
  queueIds: readonly string[]
  fromId: string | null
  toId: string | null
  via?: SuperSlayShowVia
}): SuperSlaySlide | null {
  if (!via || !fromId || !toId || fromId === toId) return null
  if (via === 'prev') return 'back'
  if (via === 'next' || via === 'auto') return 'forward'
  const from = queueIds.indexOf(fromId)
  const to = queueIds.indexOf(toId)
  return from !== -1 && to !== -1 && to < from ? 'back' : 'forward'
}

/** The keyframes of both pages: `out` the old one's, `in` the new one's. */
export function superSlaySlideFrames(
  slide: SuperSlaySlide,
  style: Exclude<SuperSlaySlideStyle, 'off'>
): {
  out: Keyframe[]
  in: Keyframe[]
} {
  const side = slide === 'forward' ? 1 : -1
  const axis = style === 'vertical' ? 'Y' : 'X'
  return {
    out: [{ transform: 'none' }, { transform: `translate${axis}(${-side * 100}%)` }],
    in: [{ transform: `translate${axis}(${side * 100}%)` }, { transform: 'none' }]
  }
}

/**
 * Plays the slide on the two pages; `done` once it ended or was cancelled (a next move
 * mid-slide cancels it: `cancel`). Nothing plays under reduced motion: `done` at once.
 */
export function playSuperSlaySlide(
  slide: SuperSlaySlide,
  style: Exclude<SuperSlaySlideStyle, 'off'>,
  outgoing: HTMLElement | null,
  incoming: HTMLElement | null,
  done: () => void
): () => void {
  if (prefersReducedMotion() || (!outgoing && !incoming)) {
    done()
    return () => undefined
  }
  const frames = superSlaySlideFrames(slide, style)
  const options: KeyframeAnimationOptions = { duration: SUPERSLAY_SLIDE_MS, easing: EASING }
  const played = [
    outgoing?.animate(frames.out, { ...options, fill: 'forwards' }),
    incoming?.animate(frames.in, options)
  ].filter((a): a is Animation => !!a)
  let ended = false
  const end = (): void => {
    if (ended) return
    ended = true
    done()
  }
  void Promise.all(played.map((a) => a.finished)).then(end, end)
  return () => {
    for (const a of played) a.cancel()
  }
}

/** The OS asks for reduced motion: nothing slides. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}
