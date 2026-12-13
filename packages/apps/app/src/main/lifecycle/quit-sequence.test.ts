/**
 * The quit sequence's drain gate and step trace.
 *
 * Packaged 2026-11-29..12-13: every AppKit-started quit (Cmd+Q, Dock Quit) with
 * nothing to drain hung until the 15 s watchdog — drain complete, will-quit never
 * reached. Electron's `Browser::Quit()` runs `is_quitting_ = HandleBeforeQuit()`, and
 * when the quit comes from AppKit the before-quit emit drains Node's microtasks
 * before HandleBeforeQuit returns. A drain with nothing to do resolved inside that
 * checkpoint, so the re-quit ran nested: it set is_quitting_ and started closing the
 * windows, then the outer call stored its own `false` (before-quit #1 was held). The
 * windows closed into `window-all-closed` instead of `will-quit`.
 *
 * FakeBrowser models exactly that part of electron/shell/browser/browser.cc (v45).
 */
import { describe, expect, test } from 'vitest'
import { createQuitDrainGate, createQuitTrace } from './quit-sequence'

/** Next macrotask: after every microtask queued so far, and after a native call returns. */
const macrotask = (): Promise<void> => new Promise((r) => setImmediate(r))

class FakeBrowser {
  quitting = false
  windows = 1
  readonly events: string[] = []
  beforeQuit: (event: { preventDefault: () => void }) => void = () => {}

  /** `Browser::Quit()` entered from AppKit (`terminate:`): no JS on the stack. */
  async terminateFromAppKit(): Promise<void> {
    if (this.quitting) return
    const prevented = this.emitBeforeQuit()
    // The emit's callback scope drains every microtask before HandleBeforeQuit returns.
    await macrotask()
    this.storeQuitResult(!prevented)
  }

  /** `Browser::Quit()` entered from JS (`app.quit()`): microtasks wait for the stack. */
  quit(): void {
    if (this.quitting) return
    this.storeQuitResult(!this.emitBeforeQuit())
  }

  private emitBeforeQuit(): boolean {
    this.events.push('before-quit')
    let prevented = false
    this.beforeQuit({ preventDefault: () => (prevented = true) })
    return prevented
  }

  private storeQuitResult(quitting: boolean): void {
    this.quitting = quitting
    if (!quitting) return
    if (this.windows === 0) this.events.push('will-quit')
    else this.closeAllWindows()
  }

  /** Each window closes asynchronously (beforeunload round trip), then OnWindowAllClosed. */
  private closeAllWindows(): void {
    void macrotask().then(() => {
      this.windows = 0
      this.events.push(this.quitting ? 'will-quit' : 'window-all-closed')
    })
  }
}

function wire(browser: FakeBrowser, drain: () => Promise<void>) {
  const trace = createQuitTrace(() => 0)
  const gate = createQuitDrainGate({
    drain,
    requit: () => browser.quit(),
    trace
  })
  browser.beforeQuit = (event) => {
    if (gate.onBeforeQuit() === 'hold') event.preventDefault()
  }
  return { gate, trace }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await macrotask()
}

describe('createQuitDrainGate', () => {
  test('an AppKit quit with nothing to drain reaches will-quit', async () => {
    const browser = new FakeBrowser()
    wire(browser, async () => {})
    await browser.terminateFromAppKit()
    await settle()
    expect(browser.events).toEqual(['before-quit', 'before-quit', 'will-quit'])
  })

  test('an AppKit quit whose drain takes a while reaches will-quit', async () => {
    const browser = new FakeBrowser()
    wire(browser, () => new Promise((r) => setTimeout(r, 20)))
    await browser.terminateFromAppKit()
    await new Promise((r) => setTimeout(r, 50))
    await settle()
    expect(browser.events).toEqual(['before-quit', 'before-quit', 'will-quit'])
  })

  test('an app.quit() from JS reaches will-quit', async () => {
    const browser = new FakeBrowser()
    wire(browser, async () => {})
    browser.quit()
    await settle()
    expect(browser.events).toEqual(['before-quit', 'before-quit', 'will-quit'])
  })

  test('the re-quit never runs in the microtasks of the drain', async () => {
    let requits = 0
    const gate = createQuitDrainGate({
      drain: async () => {},
      requit: () => requits++,
      trace: createQuitTrace(() => 0)
    })
    expect(gate.onBeforeQuit()).toBe('hold')
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(requits).toBe(0)
    await macrotask()
    expect(requits).toBe(1)
    expect(gate.isDrainComplete()).toBe(true)
    expect(gate.onBeforeQuit()).toBe('proceed')
  })

  test('drains once, however often before-quit fires during the drain', async () => {
    let drains = 0
    let requits = 0
    const gate = createQuitDrainGate({
      drain: async () => {
        drains++
      },
      requit: () => requits++,
      trace: createQuitTrace(() => 0)
    })
    expect(gate.onBeforeQuit()).toBe('hold')
    expect(gate.onBeforeQuit()).toBe('hold')
    await settle()
    expect(drains).toBe(1)
    expect(requits).toBe(1)
  })

  test('a failed drain still re-quits', async () => {
    let requits = 0
    const gate = createQuitDrainGate({
      drain: () => Promise.reject(new Error('boom')),
      requit: () => requits++,
      trace: createQuitTrace(() => 0)
    })
    gate.onBeforeQuit()
    await settle()
    expect(requits).toBe(1)
  })

  test('records each step', async () => {
    let t = 100
    const trace = createQuitTrace(() => t)
    const gate = createQuitDrainGate({
      drain: async () => {
        t = 130
      },
      requit: () => {
        t = 150
      },
      trace
    })
    gate.onBeforeQuit()
    await settle()
    gate.onBeforeQuit()
    expect(trace.snapshot()).toEqual({
      lastStep: 'before-quit.proceed',
      steps: [
        { step: 'before-quit.hold', atMs: 0 },
        { step: 'drain.done', atMs: 30 },
        { step: 'requit', atMs: 30 },
        { step: 'before-quit.proceed', atMs: 50 }
      ]
    })
  })
})

describe('createQuitTrace', () => {
  test('times steps from the first one and keeps their detail', () => {
    let t = 1_000
    const trace = createQuitTrace(() => t)
    expect(trace.snapshot()).toEqual({ lastStep: null, steps: [] })
    trace.step('before-quit.hold')
    t = 1_250
    trace.step('window.close', { windowId: 2 })
    expect(trace.snapshot()).toEqual({
      lastStep: 'window.close',
      steps: [
        { step: 'before-quit.hold', atMs: 0 },
        { step: 'window.close', atMs: 250, detail: { windowId: 2 } }
      ]
    })
  })

  test('keeps the first steps and the latest ones past its bound', () => {
    let t = 0
    const trace = createQuitTrace(() => t, 4)
    for (let i = 0; i < 10; i++) {
      t = i
      trace.step(`s${i}`)
    }
    const { steps, lastStep, dropped } = trace.snapshot()
    expect(lastStep).toBe('s9')
    expect(dropped).toBe(6)
    expect(steps.map((s) => s.step)).toEqual(['s0', 's1', 's8', 's9'])
  })
})
