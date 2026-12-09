import { describe, expect, it } from 'vitest'
import {
  APP_BADGE_KEYS,
  appBadgeProjectKey,
  computeAppBadge,
  parseAppBadgeSettings,
  type AppBadgeSettings,
  type AppBadgeTask
} from './app-badge'

const t = (taskId: string, projectKey = 'h1:p1'): AppBadgeTask => ({ taskId, projectKey })

const settings = (over: Partial<AppBadgeSettings> = {}): AppBadgeSettings => ({
  sources: ['needs-you', 'idle'],
  style: 'count',
  scope: 'all',
  projects: [],
  openTabsOnly: false,
  ...over
})

describe('parseAppBadgeSettings', () => {
  it('defaults to off when nothing is saved', () => {
    expect(parseAppBadgeSettings({})).toEqual({
      sources: [],
      style: 'count',
      scope: 'all',
      projects: [],
      openTabsOnly: false
    })
  })

  it('reads saved values and drops unknown ones', () => {
    expect(
      parseAppBadgeSettings({
        [APP_BADGE_KEYS.sources]: JSON.stringify(['idle', 'bogus', 'needs-you', 'idle']),
        [APP_BADGE_KEYS.style]: 'separate',
        [APP_BADGE_KEYS.scope]: 'selected',
        [APP_BADGE_KEYS.projects]: JSON.stringify(['h1:p1', 42]),
        [APP_BADGE_KEYS.openTabsOnly]: 'true'
      })
    ).toEqual({
      sources: ['needs-you', 'idle'],
      style: 'separate',
      scope: 'selected',
      projects: ['h1:p1'],
      openTabsOnly: true
    })
  })

  it("reads a saved 'unread' (from before the Needs-you badge) as Needs you", () => {
    expect(
      parseAppBadgeSettings({ [APP_BADGE_KEYS.sources]: JSON.stringify(['unread']) }).sources
    ).toEqual(['needs-you'])
  })

  it('survives malformed JSON and unknown enums', () => {
    expect(
      parseAppBadgeSettings({
        [APP_BADGE_KEYS.sources]: '{nope',
        [APP_BADGE_KEYS.style]: 'huge',
        [APP_BADGE_KEYS.scope]: 'weird',
        [APP_BADGE_KEYS.projects]: '"str"'
      })
    ).toEqual({
      sources: [],
      style: 'count',
      scope: 'all',
      projects: [],
      openTabsOnly: false
    })
  })
})

describe('appBadgeProjectKey', () => {
  it('joins hub and project id', () => {
    expect(appBadgeProjectKey('hub-a', 'proj-1')).toBe('hub-a:proj-1')
  })
})

describe('computeAppBadge', () => {
  it('is empty when no source is enabled', () => {
    expect(
      computeAppBadge(settings({ sources: [] }), { 'needs-you': [t('a')], idle: [t('b')] })
    ).toEqual({ text: '', count: 0 })
  })

  it('is empty when nothing matches', () => {
    expect(computeAppBadge(settings(), { 'needs-you': [], idle: [] })).toEqual({
      text: '',
      count: 0
    })
  })

  it('count style counts each task once across sources', () => {
    expect(
      computeAppBadge(settings(), { 'needs-you': [t('a'), t('b')], idle: [t('b'), t('c')] })
    ).toEqual({ text: '3', count: 3 })
  })

  it('only counts enabled sources', () => {
    expect(
      computeAppBadge(settings({ sources: ['idle'] }), {
        'needs-you': [t('a'), t('b')],
        idle: [t('c')]
      })
    ).toEqual({ text: '1', count: 1 })
  })

  it('caps the text at 99+', () => {
    const many = Array.from({ length: 120 }, (_, i) => t(`t${i}`))
    expect(computeAppBadge(settings(), { 'needs-you': many, idle: [] })).toEqual({
      text: '99+',
      count: 120
    })
  })

  it('separate style shows one number per enabled source, Needs you first', () => {
    expect(
      computeAppBadge(settings({ style: 'separate', sources: ['idle', 'needs-you'] }), {
        'needs-you': [t('a'), t('b')],
        idle: [t('b'), t('c'), t('d')]
      })
    ).toEqual({ text: '2·3', count: 4 })
  })

  it('separate style keeps a zero so positions stay stable', () => {
    expect(
      computeAppBadge(settings({ style: 'separate' }), { 'needs-you': [], idle: [t('c')] })
    ).toEqual({ text: '0·1', count: 1 })
  })

  it('separate style with one source is just that number', () => {
    expect(
      computeAppBadge(settings({ style: 'separate', sources: ['needs-you'] }), {
        'needs-you': [t('a')],
        idle: [t('c')]
      })
    ).toEqual({ text: '1', count: 1 })
  })

  it('dot style shows a dot, no number', () => {
    expect(
      computeAppBadge(settings({ style: 'dot' }), { 'needs-you': [t('a')], idle: [t('b')] })
    ).toEqual({ text: '•', count: 2 })
  })

  it('selected scope only counts chosen projects', () => {
    expect(
      computeAppBadge(settings({ scope: 'selected', projects: ['h1:p2'] }), {
        'needs-you': [t('a', 'h1:p1'), t('b', 'h1:p2')],
        idle: [t('c', 'h2:p2')]
      })
    ).toEqual({ text: '1', count: 1 })
  })

  it('selected scope with no projects chosen shows nothing', () => {
    expect(
      computeAppBadge(settings({ scope: 'selected', projects: [] }), {
        'needs-you': [t('a')],
        idle: [t('b')]
      })
    ).toEqual({ text: '', count: 0 })
  })

  it('open-tabs-only counts just the tasks open as tabs', () => {
    expect(
      computeAppBadge(
        settings({ openTabsOnly: true }),
        { 'needs-you': [t('a'), t('b')], idle: [t('c')] },
        new Set(['b', 'c'])
      )
    ).toEqual({ text: '2', count: 2 })
  })

  it('open-tabs-only off ignores the open set', () => {
    expect(
      computeAppBadge(settings(), { 'needs-you': [t('a'), t('b')], idle: [] }, new Set(['b']))
    ).toEqual({ text: '2', count: 2 })
  })
})
