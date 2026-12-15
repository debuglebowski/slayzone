import { describe, expect, it, vi } from 'vitest'
import {
  traceTaskDetails,
  reportTaskOpenAfterPaint,
  CHAT_OPEN_TIMING_EVENT,
  createChatOpenTimer,
  reportChatOpenTiming
} from './chat-open-timing'

describe('click to main agent paint', () => {
  it('only reports the current main session once, including the header and details legs', async () => {
    vi.useFakeTimers()
    try {
      const mutate = vi.fn().mockResolvedValue(undefined)
      const client = { diagnostics: { recordClientEvent: { mutate } } }
      const measure = vi.spyOn(performance, 'measure')
      const timing = { taskId: 't', source: 'remote:board', start: 0, visible: 15, details: 80 }
      await vi.advanceTimersByTimeAsync(100)
      const cancel = traceTaskDetails('t:a', timing)
      reportTaskOpenAfterPaint(client, 't:b', 'chat')
      reportTaskOpenAfterPaint(client, 't:a', 'chat')
      traceTaskDetails('t:a', timing)
      cancel()
      reportTaskOpenAfterPaint(client, 't:a', 'terminal')
      await vi.advanceTimersByTimeAsync(16)
      expect(mutate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          event: 'renderer.task.open_timing',
          taskId: 't',
          payload: {
            remote: true,
            cold: false,
            chat: false,
            visibleMs: 15,
            detailsMs: 80,
            usableMs: 116
          }
        })
      )
      expect(measure).toHaveBeenCalledExactlyOnceWith('sz:taskOpen:remote:board:terminal', {
        start: 0,
        end: 116
      })
      reportTaskOpenAfterPaint(client, 't:a', 'chat')
      await vi.advanceTimersByTimeAsync(20)
      expect(mutate).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores a hidden, closed, or stale task', async () => {
    vi.useFakeTimers()
    try {
      const mutate = vi.fn()
      const client = { diagnostics: { recordClientEvent: { mutate } } }
      const timing = { taskId: 't', source: 'local:cold', start: 0, visible: 0, details: 0 }
      const cancel = traceTaskDetails('t:a', timing)
      reportTaskOpenAfterPaint(client, 't:a', 'chat')
      cancel()
      await vi.advanceTimersByTimeAsync(60_001)
      traceTaskDetails('t:a', timing)
      reportTaskOpenAfterPaint(client, 't:a', 'terminal')
      await vi.advanceTimersByTimeAsync(20)
      expect(mutate).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('createChatOpenTimer', () => {
  it('marks whole ms since it started; the first mark of a name wins', () => {
    let now = 100
    const timer = createChatOpenTimer(() => now)
    now = 112.4
    timer.mark('hydrateMs')
    now = 150
    timer.mark('hydrateMs')
    timer.mark('openMs')
    expect(timer.payload()).toEqual({ hydrateMs: 12, openMs: 50 })
  })

  it('carries counts and flags; drops values that are not finite', () => {
    const timer = createChatOpenTimer(() => 0)
    timer.set('paged', true)
    timer.set('stateChars', 4_500_000)
    timer.set('bad', Number.NaN)
    expect(timer.payload()).toEqual({ paged: true, stateChars: 4_500_000 })
  })

  it('times one step on its own', () => {
    let now = 0
    const timer = createChatOpenTimer(() => now)
    const out = timer.time('decodeMs', () => {
      now = 7.6
      return 'x'
    })
    expect(out).toBe('x')
    expect(timer.payload()).toEqual({ decodeMs: 8 })
  })
})

describe('reportChatOpenTiming', () => {
  it('records numbers only, under the open-timing event', async () => {
    const mutate = vi.fn().mockResolvedValue(undefined)
    const timer = createChatOpenTimer(() => 0)
    timer.set('paged', false)
    reportChatOpenTiming(
      { diagnostics: { recordClientEvent: { mutate } } },
      { taskId: 't1', tabId: 'tab1', mode: 'claude-chat', client: 'desktop' },
      timer
    )
    await vi.waitFor(() => expect(mutate).toHaveBeenCalled())
    expect(mutate).toHaveBeenCalledWith({
      event: CHAT_OPEN_TIMING_EVENT,
      level: 'info',
      message: 'chat open timing',
      taskId: 't1',
      payload: { tabId: 'tab1', mode: 'claude-chat', mobile: false, paged: false }
    })
  })

  it('never throws: a failed or missing diagnostics call is dropped', async () => {
    const timer = createChatOpenTimer(() => 0)
    const mutate = vi.fn().mockRejectedValue(new Error('offline'))
    expect(() =>
      reportChatOpenTiming(
        { diagnostics: { recordClientEvent: { mutate } } },
        { taskId: 't', tabId: 'x', mode: 'm', client: 'mobile' },
        timer
      )
    ).not.toThrow()
    await Promise.resolve()
    expect(() =>
      reportChatOpenTiming(
        {} as never,
        { taskId: 't', tabId: 'x', mode: 'm', client: 'mobile' },
        timer
      )
    ).not.toThrow()
  })
})
