import { describe, expect, it } from 'vitest'
import type { ComputerHealth } from '@slayzone/computer-transport/shared'
import { createWarmPoolReports } from './warm-pool-reports'

const health = (over: Partial<ComputerHealth> = {}): ComputerHealth => ({
  sampledAt: 1,
  memoryTotal: 100,
  memoryAvailable: 50,
  memoryPressure: null,
  cpuPercent: null,
  pressure: false,
  live: 0,
  hibernated: 0,
  queued: 0,
  warm: 0,
  cap: 4,
  oomIsolation: false,
  ...over
})

describe('warm pool reports', () => {
  it('gives the reported pool, and announces a change of size, use or warm count only', () => {
    const changed: string[] = []
    const reports = createWarmPoolReports({ onChange: (id) => changed.push(id) })
    expect(reports.capacity('c1')).toBeUndefined()
    reports.record('c1', health({ warmPoolSize: 1, warmPoolUsed: 0 }))
    expect(reports.capacity('c1')).toEqual({ size: 1, used: 0 })
    reports.record('c1', health({ warmPoolSize: 1, warmPoolUsed: 0, live: 3 }))
    expect(changed).toEqual(['c1'])
    reports.record('c1', health({ warmPoolSize: 1, warmPoolUsed: 1, warm: 1 }))
    expect(changed).toEqual(['c1', 'c1'])
    expect(reports.capacity('c1')).toEqual({ size: 1, used: 1 })
  })

  it('an unmanaged computer reports no bound', () => {
    const reports = createWarmPoolReports({ onChange: () => {} })
    reports.record('c1', health({ warmPoolSize: null, warmPoolUsed: 2 }))
    expect(reports.capacity('c1')).toEqual({ size: null, used: 2 })
  })

  it('a computer from before the report has no known bound, but its warm count still counts as a change', () => {
    const changed: string[] = []
    const reports = createWarmPoolReports({ onChange: (id) => changed.push(id) })
    reports.record('old', health({ warm: 1 }))
    expect(reports.capacity('old')).toBeUndefined()
    reports.record('old', health({ warm: 0 }))
    expect(changed).toEqual(['old', 'old'])
  })

  it('seeds from saved reports without announcing them', () => {
    const changed: string[] = []
    const reports = createWarmPoolReports({ onChange: (id) => changed.push(id) })
    reports.seed('c1', health({ warmPoolSize: 2, warmPoolUsed: 1 }))
    expect(reports.capacity('c1')).toEqual({ size: 2, used: 1 })
    expect(changed).toEqual([])
    // A live report wins over the seed.
    reports.record('c1', health({ warmPoolSize: 2, warmPoolUsed: 1 }))
    expect(changed).toEqual([])
    reports.seed('c1', health({ warmPoolSize: 5, warmPoolUsed: 0 }))
    expect(reports.capacity('c1')).toEqual({ size: 2, used: 1 })
  })
})
