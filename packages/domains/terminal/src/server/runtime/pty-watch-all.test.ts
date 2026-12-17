/**
 * A subscriber watching EVERY session (`pty.onData` without `sessionIds`, apps before
 * v0.39) has every computer stream all its output through the hub. Left on, it is
 * visible: a diagnostic when it starts, and again each minute while it lasts.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'

const events = vi.hoisted(() => [] as Array<{ event: string; payload?: Record<string, unknown> }>)
vi.mock('@slayzone/diagnostics/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/diagnostics/server')>()),
  recordDiagnosticEvent: (e: (typeof events)[number]) => {
    events.push(e)
  }
}))

import { watchPtyOutput, WATCH_ALL_REPORT_MS } from './pty-manager'

const watchAll = () => events.filter((e) => e.event === 'pty.watch_all_active')

afterEach(() => {
  vi.useRealTimers()
  events.length = 0
})

describe('watching every session', () => {
  test('reported when it starts and each minute while it lasts; quiet after', () => {
    vi.useFakeTimers()
    const stop = watchPtyOutput('all')
    const stop2 = watchPtyOutput('all')
    expect(watchAll()).toHaveLength(1)
    expect(watchAll()[0]?.payload).toMatchObject({ watchers: 1 })
    vi.advanceTimersByTime(WATCH_ALL_REPORT_MS)
    expect(watchAll()).toHaveLength(2)
    expect(watchAll()[1]?.payload).toMatchObject({ watchers: 2 })
    stop()
    stop2()
    vi.advanceTimersByTime(WATCH_ALL_REPORT_MS * 3)
    expect(watchAll()).toHaveLength(2)
  })

  test('a filtered watch is not reported', () => {
    const stop = watchPtyOutput(['s1'])
    stop()
    expect(watchAll()).toHaveLength(0)
  })
})
