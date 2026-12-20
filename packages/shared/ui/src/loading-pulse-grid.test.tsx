// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { PulseGrid, pulseGridLineAt } from './loading-pulse-grid'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const lineOf = (root: HTMLElement): string => root.querySelector('span')?.textContent ?? ''
const waveDelayOf = (root: HTMLElement): number =>
  Number.parseFloat(
    root.querySelector<HTMLElement>('.pulse-grid-dots--wave')?.style.animationDelay ?? 'NaN'
  )

describe('PulseGrid', () => {
  it('a loader mounted later continues the one before it: same line, same wave phase', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.setSystemTime(0)
    vi.advanceTimersByTime(4_100)
    const first = render(<PulseGrid />)
    const line = lineOf(first.container)
    const delay = waveDelayOf(first.container)
    // The first stage's loader goes, the next stage's comes 700ms later.
    first.unmount()
    act(() => vi.advanceTimersByTime(700))
    const second = render(<PulseGrid />)
    expect(lineOf(second.container)).toBe(line)
    // 700ms further into the same 2s wave.
    expect(waveDelayOf(second.container)).toBe(delay - 700)
  })

  it('every loader on screen shows the same line', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const a = render(<PulseGrid />)
    act(() => vi.advanceTimersByTime(1_234))
    const b = render(<PulseGrid />)
    expect(lineOf(b.container)).toBe(lineOf(a.container))
    act(() => vi.advanceTimersByTime(9_000))
    expect(lineOf(b.container)).toBe(lineOf(a.container))
  })

  it('a line shows for 3s, fading out for the last 300ms', () => {
    expect(pulseGridLineAt(3_000).shown).toBe(true)
    expect(pulseGridLineAt(5_699).shown).toBe(true)
    expect(pulseGridLineAt(5_700).shown).toBe(false)
    expect(pulseGridLineAt(6_000).text).not.toBe(pulseGridLineAt(5_999).text)
  })
})
