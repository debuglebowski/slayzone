// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { rememberSiteZoom, siteZoom } from './site-zoom'

beforeEach(() => localStorage.clear())

describe('site zoom', () => {
  it('a site never zoomed gets the default', () => {
    expect(siteZoom('https://example.com/a', 90)).toBe(90)
  })

  it('remembers per origin, across paths', () => {
    rememberSiteZoom('https://example.com/a', 125, 100)
    expect(siteZoom('https://example.com/b?x=1', 100)).toBe(125)
    expect(siteZoom('https://other.com/', 100)).toBe(100)
  })

  it('zooming back to the default forgets the site', () => {
    rememberSiteZoom('https://example.com/', 125, 100)
    rememberSiteZoom('https://example.com/', 100, 100)
    expect(
      localStorage.length === 0 ||
        !localStorage.getItem('slayzone:browser-site-zoom')?.includes('example')
    ).toBe(true)
  })

  it('ignores pages without an origin and corrupt storage', () => {
    rememberSiteZoom('about:blank', 150, 100)
    expect(siteZoom('about:blank', 100)).toBe(100)
    localStorage.setItem('slayzone:browser-site-zoom', '{not json')
    expect(siteZoom('https://example.com/', 100)).toBe(100)
  })
})
