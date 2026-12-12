import { describe, expect, it } from 'vitest'
import {
  ESTIMATE_SCALES,
  estimateOptions,
  formatEstimate,
  parseEstimateInput,
  parseEstimateScale,
  sumEstimates
} from './estimates'

describe('estimate scales', () => {
  it('offers each scale its five values', () => {
    expect(estimateOptions('exponential').map((o) => o.value)).toEqual([1, 2, 4, 8, 16])
    expect(estimateOptions('fibonacci').map((o) => o.value)).toEqual([1, 2, 3, 5, 8])
    expect(estimateOptions('linear').map((o) => o.value)).toEqual([1, 2, 3, 4, 5])
    expect(estimateOptions('tshirt').map((o) => o.label)).toEqual(['XS', 'S', 'M', 'L', 'XL'])
    expect(estimateOptions(null)).toEqual([])
  })

  it('reads a stored scale; anything else is off', () => {
    for (const s of ESTIMATE_SCALES) expect(parseEstimateScale(s)).toBe(s)
    expect(parseEstimateScale(null)).toBeNull()
    expect(parseEstimateScale('off')).toBeNull()
    expect(parseEstimateScale('weird')).toBeNull()
  })

  it('formats a value on its scale', () => {
    expect(formatEstimate('fibonacci', 5)).toBe('5')
    expect(formatEstimate('tshirt', 3)).toBe('M')
    // A value from another scale (the project switched): the nearest size.
    expect(formatEstimate('tshirt', 16)).toBe('XL')
    expect(formatEstimate('tshirt', 4)).toBe('M')
    expect(formatEstimate('linear', 16)).toBe('16')
    expect(formatEstimate(null, 3)).toBe('')
    expect(formatEstimate('linear', null)).toBe('')
  })

  it('parses a CLI/API estimate against the scale', () => {
    expect(parseEstimateInput('fibonacci', 5)).toEqual({ ok: true, value: 5 })
    expect(parseEstimateInput('fibonacci', '8')).toEqual({ ok: true, value: 8 })
    expect(parseEstimateInput('tshirt', 'm')).toEqual({ ok: true, value: 3 })
    expect(parseEstimateInput('tshirt', 'XL')).toEqual({ ok: true, value: 8 })
    expect(parseEstimateInput('tshirt', 5)).toEqual({ ok: true, value: 5 })
    expect(parseEstimateInput('linear', null)).toEqual({ ok: true, value: null })
    expect(parseEstimateInput(null, null)).toEqual({ ok: true, value: null })
    const off = parseEstimateInput(null, 3)
    expect(off.ok).toBe(false)
    const notOnScale = parseEstimateInput('fibonacci', 4)
    expect(notOnScale.ok).toBe(false)
    if (!notOnScale.ok) expect(notOnScale.error).toContain('1, 2, 3, 5, 8')
    expect(parseEstimateInput('linear', 'M').ok).toBe(false)
  })

  it('sums the estimated tasks', () => {
    expect(
      sumEstimates([
        { task_size_estimate: 3 },
        { task_size_estimate: null },
        {},
        { task_size_estimate: 5 }
      ])
    ).toBe(8)
    expect(sumEstimates([])).toBe(0)
  })
})
