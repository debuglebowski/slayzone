import { describe, expect, it } from 'vitest'
import { routeLab, visibleSections } from './settings-sections'

const testIds = (labs: Parameters<typeof visibleSections>[0]) =>
  visibleSections(labs).flatMap((s) => s.pages.map((p) => p.testId))

describe('labs pages in the Settings nav', () => {
  it('lists SuperSlay and Rest only while its labs flag is on', () => {
    expect(testIds({ superSlay: true })).toContain('settings-nav-superslay')
    expect(testIds({ superSlay: true })).toContain('settings-nav-rest')
    expect(testIds({ superSlay: false })).not.toContain('settings-nav-rest')
    expect(testIds({ superSlay: false })).not.toContain('settings-nav-superslay')
    // Flags not read yet: hidden.
    expect(testIds(null)).not.toContain('settings-nav-superslay')
  })

  it('keeps every other page whatever the flags', () => {
    const on = testIds({ superSlay: true }).filter(
      (id) => id !== 'settings-nav-superslay' && id !== 'settings-nav-rest'
    )
    expect(testIds({})).toEqual(on)
  })

  it('names the flag a route needs', () => {
    expect(routeLab({ kind: 'prefs', page: 'superslay' })).toBe('superSlay')
    expect(routeLab({ kind: 'prefs', page: 'rest' })).toBe('superSlay')
    expect(routeLab({ kind: 'prefs', page: 'views' })).toBeUndefined()
    expect(routeLab({ kind: 'app', page: 'labs' })).toBeUndefined()
  })
})
