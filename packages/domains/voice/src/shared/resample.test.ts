import { describe, expect, it } from 'vitest'
import { resample } from './resample'

function tone(hz: number, rate: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds))
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((2 * Math.PI * hz * i) / rate)
  return out
}

/** Upward zero crossings per second, away from the edges. */
function frequency(pcm: Float32Array, rate: number): number {
  const from = Math.floor(pcm.length * 0.1)
  const to = Math.floor(pcm.length * 0.9)
  let crossings = 0
  for (let i = from + 1; i < to; i++) if (pcm[i - 1] < 0 && pcm[i] >= 0) crossings++
  return crossings / ((to - from) / rate)
}

function rms(pcm: Float32Array): number {
  const from = Math.floor(pcm.length * 0.1)
  const to = Math.floor(pcm.length * 0.9)
  let sum = 0
  for (let i = from; i < to; i++) sum += pcm[i] * pcm[i]
  return Math.sqrt(sum / (to - from))
}

describe('resample', () => {
  it('copies the input when the rates match', () => {
    const pcm = tone(440, 24000, 0.1)
    const out = resample(pcm, 24000, 24000)
    expect(out).not.toBe(pcm)
    expect(out).toEqual(pcm)
  })

  it('keeps duration: the length scales with the rate', () => {
    expect(resample(tone(440, 24000, 1), 24000, 48000).length).toBe(48000)
    expect(resample(tone(440, 24000, 1), 24000, 44100).length).toBe(44100)
    expect(resample(tone(440, 48000, 1), 48000, 16000).length).toBe(16000)
  })

  it.each([
    [24000, 48000],
    [24000, 44100],
    [22050, 48000],
    [44100, 16000]
  ])('keeps pitch and level from %i Hz to %i Hz', (from, to) => {
    const out = resample(tone(1000, from, 1), from, to)
    expect(frequency(out, to)).toBeCloseTo(1000, -1)
    expect(rms(out)).toBeCloseTo(Math.SQRT1_2, 2)
  })

  it('filters what the lower rate cannot carry instead of folding it back', () => {
    // 10 kHz is above 16 kHz's Nyquist: kept, it would alias to 6 kHz.
    const out = resample(tone(10000, 48000, 1), 48000, 16000)
    expect(rms(out)).toBeLessThan(0.02)
  })
})
