/**
 * The app quit's before-quit drain, and a trace of the quit's steps.
 *
 * The first before-quit is held while subprocesses drain; the drain's end quits
 * again. That re-quit must run in a later macrotask, never in the drain's own
 * microtasks. Electron's `Browser::Quit()` (shell/browser/browser.cc) runs
 * `is_quitting_ = HandleBeforeQuit()`, and when AppKit starts the quit (Cmd+Q, the
 * Dock's Quit, AppleScript `quit` → `terminate:`) no JS is on the stack: the
 * before-quit emit drains Node's microtasks before HandleBeforeQuit returns. A drain
 * with nothing to do resolved inside that checkpoint, so the re-quit ran nested — it
 * set is_quitting_ and began closing the windows — and then the outer call stored
 * the held before-quit's `false` over it. The windows closed into
 * `window-all-closed`, `will-quit` never fired, and the watchdog force-exited every
 * such quit (packaged 2026-11-29..12-13). `app.quit()` from JS never hit it: there
 * the microtasks wait for the stack, after Browser::Quit has returned.
 */

/** One quit step, timed from the quit's first step. */
export type QuitStep = { step: string; atMs: number; detail?: Record<string, unknown> }

export type QuitTraceSnapshot = {
  /** The last step reached: where a stalled quit stopped. */
  lastStep: string | null
  steps: QuitStep[]
  /** Steps left out between the first and the latest ones (bound reached). */
  dropped?: number
}

export type QuitTrace = {
  step: (step: string, detail?: Record<string, unknown>) => void
  snapshot: () => QuitTraceSnapshot
}

/**
 * The quit's steps in order, so a quit that stalls (the watchdog fires) names the
 * step it stopped after. Bounded: past `maxSteps` it keeps the first half and the
 * latest steps.
 */
export function createQuitTrace(now: () => number, maxSteps = 64): QuitTrace {
  const head: QuitStep[] = []
  const tail: QuitStep[] = []
  const headSize = Math.ceil(maxSteps / 2)
  const tailSize = maxSteps - headSize
  let start: number | null = null
  let dropped = 0
  let lastStep: string | null = null
  return {
    step(step, detail) {
      const t = now()
      start ??= t
      const entry: QuitStep = { step, atMs: t - start, ...(detail ? { detail } : {}) }
      lastStep = step
      if (head.length < headSize) {
        head.push(entry)
        return
      }
      tail.push(entry)
      if (tail.length > tailSize) {
        tail.shift()
        dropped++
      }
    },
    snapshot() {
      return { lastStep, steps: [...head, ...tail], ...(dropped ? { dropped } : {}) }
    }
  }
}

/**
 * Holds before-quit until `drain` has run once, then re-quits from a later macrotask
 * (see the module doc). Call `onBeforeQuit` from before-quit past the quit guard;
 * 'hold' means prevent the event.
 */
export function createQuitDrainGate(deps: {
  drain: () => Promise<void>
  /** `app.quit()`. */
  requit: () => void
  trace: QuitTrace
  /** Runs `fn` in a later macrotask. Default `setImmediate`. */
  defer?: (fn: () => void) => void
}): { onBeforeQuit: () => 'hold' | 'proceed'; isDrainComplete: () => boolean } {
  const defer = deps.defer ?? ((fn: () => void) => void setImmediate(fn))
  let drainComplete = false
  let draining = false
  return {
    onBeforeQuit() {
      if (drainComplete) {
        deps.trace.step('before-quit.proceed')
        return 'proceed'
      }
      deps.trace.step('before-quit.hold')
      if (!draining) {
        draining = true
        void deps
          .drain()
          .catch((err: unknown) => {
            deps.trace.step('drain.failed', {
              error: err instanceof Error ? err.message : String(err)
            })
          })
          .finally(() => {
            drainComplete = true
            deps.trace.step('drain.done')
            defer(() => {
              deps.trace.step('requit')
              deps.requit()
            })
          })
      }
      return 'hold'
    },
    isDrainComplete: () => drainComplete
  }
}
