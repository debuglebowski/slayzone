import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetRestoredScrollbackForTest,
  devServerUrlFromRestore,
  lastDevServerUrl,
  noteScrollbackRestored
} from './restored-scrollback'

describe('restored scrollback', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    __resetRestoredScrollbackForTest()
  })
  afterEach(() => vi.useRealTimers())

  it('finds the last dev-server URL, 0.0.0.0 read as localhost', () => {
    expect(lastDevServerUrl('a http://localhost:3000 b http://0.0.0.0:5173\n')).toBe(
      'http://localhost:5173'
    )
    expect(lastDevServerUrl('no url')).toBeNull()
  })

  it("a terminal's restore answers the page, before or after it asks", async () => {
    noteScrollbackRestored('s1', 'ready on http://localhost:3000')
    await expect(devServerUrlFromRestore('s1')).resolves.toEqual({ url: 'http://localhost:3000' })
    const later = devServerUrlFromRestore('s2')
    noteScrollbackRestored('s2', 'nothing')
    await expect(later).resolves.toEqual({ url: null })
  })

  it('no restore within the wait: unknown (the page reads the buffer itself)', async () => {
    const answer = devServerUrlFromRestore('s1', 50)
    vi.advanceTimersByTime(50)
    await expect(answer).resolves.toBeNull()
  })

  it('a restore without text (a cached terminal) is unknown at once', async () => {
    const answer = devServerUrlFromRestore('s1')
    noteScrollbackRestored('s1', null)
    await expect(answer).resolves.toBeNull()
  })

  it('an old restore is not used', async () => {
    noteScrollbackRestored('s1', 'http://localhost:3000')
    vi.advanceTimersByTime(60_000)
    const answer = devServerUrlFromRestore('s1', 50)
    vi.advanceTimersByTime(50)
    await expect(answer).resolves.toBeNull()
  })
})
