import { describe, expect, it } from 'vitest'
import { routeLab, visibleSections } from './settings-sections'

const testIds = (labs: Parameters<typeof visibleSections>[0]) =>
  visibleSections(labs).flatMap((s) => s.pages.map((p) => p.testId))

describe('labs pages in the Settings nav', () => {
  it('lists Slay Mode and Rest only while its labs flag is on', () => {
    expect(testIds({ slayMode: true })).toContain('settings-nav-slay-mode')
    expect(testIds({ slayMode: true })).toContain('settings-nav-rest')
    expect(testIds({ slayMode: false })).not.toContain('settings-nav-rest')
    expect(testIds({ slayMode: false })).not.toContain('settings-nav-slay-mode')
    // Flags not read yet: hidden.
    expect(testIds(null)).not.toContain('settings-nav-slay-mode')
  })

  it('keeps every other page whatever the flags', () => {
    const on = testIds({ slayMode: true }).filter(
      (id) => id !== 'settings-nav-slay-mode' && id !== 'settings-nav-rest'
    )
    expect(testIds({})).toEqual(on)
  })

  it('lists Needs you under Workflow whatever the flags', () => {
    for (const labs of [null, {}, { slayMode: true }]) {
      const workflow = visibleSections(labs).find((s) => s.title === 'Workflow')
      expect(workflow?.pages.map((p) => p.testId)).toContain('settings-nav-needs-you')
    }
    expect(routeLab({ kind: 'prefs', page: 'needs-you' })).toBeUndefined()
  })

  it('names the flag a route needs', () => {
    expect(routeLab({ kind: 'prefs', page: 'slay-mode' })).toBe('slayMode')
    expect(routeLab({ kind: 'prefs', page: 'rest' })).toBe('slayMode')
    expect(routeLab({ kind: 'prefs', page: 'views' })).toBeUndefined()
    expect(routeLab({ kind: 'app', page: 'labs' })).toBeUndefined()
  })
})
