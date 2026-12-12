import { afterEach, describe, expect, test } from 'vitest'
import {
  getDateLocale,
  normalizeSystemLocale,
  pickSystemLocale,
  resolveDateLocale,
  setDateLocale,
  subscribeDateLocale,
  DATE_FORMAT_CHOICES,
  DATE_FORMAT_SYSTEM
} from './locale'

afterEach(() => setDateLocale(undefined))

describe('normalizeSystemLocale', () => {
  test.each([
    ['en_SE', 'en-SE'],
    ['en-SE', 'en-SE'],
    ['sv_SE.UTF-8', 'sv-SE'],
    ['en_GB.ISO8859-1', 'en-GB'],
    // macOS "Region" set apart from the language: the region decides formats.
    ['en_US@rg=sezzzz', 'en-SE'],
    ['en_US@calendar=gregorian', 'en-US'],
    ['zh_Hans_CN', 'zh-Hans-CN'],
    ['C', null],
    ['POSIX', null],
    ['', null],
    [null, null],
    [undefined, null],
    ['not a locale!!', null]
  ])('%s → %s', (raw, expected) => {
    expect(normalizeSystemLocale(raw)).toBe(expected)
  })
})

describe('resolveDateLocale', () => {
  test('unset or "system" follows the system region', () => {
    expect(resolveDateLocale(undefined, 'en-SE')).toBe('en-SE')
    expect(resolveDateLocale(null, 'en-SE')).toBe('en-SE')
    expect(resolveDateLocale('', 'en-SE')).toBe('en-SE')
    expect(resolveDateLocale(DATE_FORMAT_SYSTEM, 'en-SE')).toBe('en-SE')
  })
  test('an explicit choice overrides the system', () => {
    expect(resolveDateLocale('en-US', 'en-SE')).toBe('en-US')
    expect(resolveDateLocale('en-GB', null)).toBe('en-GB')
  })
  test('no system region and no choice: the runtime default (undefined)', () => {
    expect(resolveDateLocale(undefined, null)).toBeUndefined()
  })
  test('a garbage stored value falls back to the system', () => {
    expect(resolveDateLocale('###', 'en-SE')).toBe('en-SE')
  })
})

describe('the app-wide locale', () => {
  test('set, get, and listeners hear changes only', () => {
    const heard: (string | undefined)[] = []
    const off = subscribeDateLocale(() => heard.push(getDateLocale()))
    setDateLocale('en-SE')
    setDateLocale('en-SE')
    setDateLocale('en-US')
    off()
    setDateLocale('en-GB')
    expect(heard).toEqual(['en-SE', 'en-US'])
    expect(getDateLocale()).toBe('en-GB')
  })
  test('an invalid locale is refused (runtime default)', () => {
    setDateLocale('###')
    expect(getDateLocale()).toBeUndefined()
  })
})

test('every explicit choice is a valid locale; System comes first', () => {
  expect(DATE_FORMAT_CHOICES[0].value).toBe(DATE_FORMAT_SYSTEM)
  for (const c of DATE_FORMAT_CHOICES.slice(1)) {
    expect(Intl.getCanonicalLocales(c.value)).toEqual([c.value])
  }
})

describe('pickSystemLocale', () => {
  test('the first usable candidate, normalized', () => {
    // macOS AppleLocale first, then Electron getSystemLocale, then preferred languages.
    expect(pickSystemLocale(['en_SE', 'en-US', 'en-US'])).toBe('en-SE')
    expect(pickSystemLocale([null, '', 'C', 'en-GB'])).toBe('en-GB')
    expect(pickSystemLocale([undefined, 'en_US@rg=sezzzz'])).toBe('en-SE')
    expect(pickSystemLocale([])).toBeNull()
  })
})
