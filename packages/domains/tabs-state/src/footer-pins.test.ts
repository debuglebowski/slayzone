import { describe, expect, it } from 'vitest'
import { DEFAULT_SIDEBAR_FOOTER_PINS, footerPinsWithNewDefaults } from './footer-pins'

describe('footerPinsWithNewDefaults', () => {
  it('nothing saved: the defaults, all offered', () => {
    expect(footerPinsWithNewDefaults(undefined, undefined)).toEqual({
      pins: [...DEFAULT_SIDEBAR_FOOTER_PINS],
      offered: [...DEFAULT_SIDEBAR_FOOTER_PINS]
    })
  })

  it('SuperSlay is pinned by default, right after New', () => {
    expect(DEFAULT_SIDEBAR_FOOTER_PINS.slice(0, 2)).toEqual(['new', 'superslay'])
  })

  it('pins saved before SuperSlay: it is added once, after New', () => {
    const out = footerPinsWithNewDefaults(['search', 'new', 'layout'], undefined)
    expect(out.pins).toEqual(['search', 'new', 'superslay', 'layout'])
    expect(out.offered).toContain('superslay')
  })

  it('New not pinned: it goes first', () => {
    expect(footerPinsWithNewDefaults(['search'], undefined).pins).toEqual(['superslay', 'search'])
  })

  it('a default the user unpinned after it was offered stays unpinned', () => {
    const offered = [...DEFAULT_SIDEBAR_FOOTER_PINS]
    expect(footerPinsWithNewDefaults(['search'], offered).pins).toEqual(['search'])
  })

  it('a default already pinned is not added twice', () => {
    expect(footerPinsWithNewDefaults(['superslay', 'new'], undefined).pins).toEqual([
      'superslay',
      'new'
    ])
  })
})
