import { describe, expect, it } from 'vitest'
import { DEFAULT_SIDEBAR_FOOTER_PINS, footerPinsWithNewDefaults } from './footer-pins'

describe('footerPinsWithNewDefaults', () => {
  it('nothing saved: the defaults, all offered', () => {
    expect(footerPinsWithNewDefaults(undefined, undefined)).toEqual({
      pins: [...DEFAULT_SIDEBAR_FOOTER_PINS],
      offered: [...DEFAULT_SIDEBAR_FOOTER_PINS]
    })
  })

  it('Slay Mode is pinned by default, right after New', () => {
    expect(DEFAULT_SIDEBAR_FOOTER_PINS.slice(0, 2)).toEqual(['new', 'slay-mode'])
  })

  it('pins saved before Slay Mode: it is added once, after New', () => {
    const out = footerPinsWithNewDefaults(['search', 'new', 'layout'], undefined)
    expect(out.pins).toEqual(['search', 'new', 'slay-mode', 'layout'])
    expect(out.offered).toContain('slay-mode')
  })

  it('New not pinned: it goes first', () => {
    expect(footerPinsWithNewDefaults(['search'], undefined).pins).toEqual(['slay-mode', 'search'])
  })

  it('a default the user unpinned after it was offered stays unpinned', () => {
    const offered = [...DEFAULT_SIDEBAR_FOOTER_PINS]
    expect(footerPinsWithNewDefaults(['search'], offered).pins).toEqual(['search'])
  })

  it('a default already pinned is not added twice', () => {
    expect(footerPinsWithNewDefaults(['slay-mode', 'new'], undefined).pins).toEqual([
      'slay-mode',
      'new'
    ])
  })
})
