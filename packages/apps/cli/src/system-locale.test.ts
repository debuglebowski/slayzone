import { describe, expect, it } from 'vitest'
import { systemDateLocale } from './system-locale'

const none = () => null

describe('systemDateLocale', () => {
  it('LC_ALL wins, then LC_TIME', () => {
    expect(systemDateLocale({ LC_ALL: 'sv_SE.UTF-8', LC_TIME: 'en_GB.UTF-8' }, 'linux', none)).toBe(
      'sv-SE'
    )
    expect(systemDateLocale({ LC_TIME: 'en_GB.UTF-8', LANG: 'en_US.UTF-8' }, 'linux', none)).toBe(
      'en-GB'
    )
  })

  it('macOS: the region (AppleLocale) over LANG, which Terminal sets to en_US', () => {
    expect(systemDateLocale({ LANG: 'en_US.UTF-8' }, 'darwin', () => 'en_SE')).toBe('en-SE')
    expect(systemDateLocale({ LANG: 'en_US.UTF-8' }, 'darwin', () => 'en_US@rg=sezzzz')).toBe(
      'en-SE'
    )
  })

  it('LANG when nothing else names one', () => {
    expect(systemDateLocale({ LANG: 'de_DE.UTF-8' }, 'linux', none)).toBe('de-DE')
    expect(systemDateLocale({ LANG: 'de_DE.UTF-8' }, 'darwin', none)).toBe('de-DE')
  })

  it('C / POSIX / nothing → undefined (the runtime default)', () => {
    expect(systemDateLocale({ LC_ALL: 'C', LANG: 'POSIX' }, 'linux', none)).toBeUndefined()
    expect(systemDateLocale({}, 'linux', none)).toBeUndefined()
  })
})
