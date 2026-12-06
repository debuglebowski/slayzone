/**
 * Step 12 kinds (docs/plans/panel-model.md): web page settings and URLs, Artifact
 * panels, one-per-task kinds — their settings parse and how adding finds an
 * existing instance.
 */
import { describe, expect, test } from 'vitest'
import { switchLayout } from './definitions.js'
import {
  artifactIdOf,
  existingInstanceFor,
  gitTabsOf,
  settingsCardsOf,
  isPrPanelInstance,
  isWebPageInstance,
  normalizeWebPageUrl,
  prPanelOf,
  prPanelSettings,
  webPageLabel,
  webPageSettings,
  webPageUrlOf
} from './kinds.js'
import { addInstance, hideTab, setSlotHidden } from './ops.js'
import { parseInstanceSettings, parseTaskLayout } from './settings.js'
import type { LayoutDefinition, PanelInstance, TaskLayout } from './types.js'

const ids = (): (() => string) => {
  let n = 0
  return () => `${++n}`.padStart(8, '0')
}

function base(): TaskLayout {
  return {
    v: 1,
    rev: 0,
    layoutId: 'classic',
    instances: { terminal: { id: 'terminal', kind: 'agent', settings: {} } },
    columns: [
      {
        id: 'terminal',
        size: { unit: 'fr', value: 1 },
        slots: [
          {
            id: 'terminal',
            weight: 1,
            activeInstanceId: 'terminal',
            tabs: [{ instanceId: 'terminal' }]
          }
        ]
      }
    ]
  }
}

describe('settings parse', () => {
  test('web page: url kept (empty = not set up); a bad url type is dropped', () => {
    expect(parseInstanceSettings('web', { url: 'https://a.dev/' })).toEqual({
      url: 'https://a.dev/'
    })
    expect(parseInstanceSettings('web', { url: '' })).toEqual({ url: '' })
    expect(parseInstanceSettings('web', { url: 42, extra: 1 })).toEqual({ extra: 1 })
  })

  test('artifact: artifactId kept, junk dropped, unknown keys kept', () => {
    expect(parseInstanceSettings('artifact', { artifactId: 'a1', x: true })).toEqual({
      artifactId: 'a1',
      x: true
    })
    expect(parseInstanceSettings('artifact', { artifactId: ['a1'] })).toEqual({})
  })

  test('git: the tabs a panel shows, known ids once each, never an empty list', () => {
    expect(parseInstanceSettings('git', { gitTabs: ['changes', 'pr'] })).toEqual({
      gitTabs: ['changes', 'pr']
    })
    // Unknown ids and repeats go; a list left empty goes as a whole (= every tab).
    expect(parseInstanceSettings('git', { gitTabs: ['pr', 'branches', 'pr'] })).toEqual({
      gitTabs: ['pr']
    })
    expect(parseInstanceSettings('git', { gitTabs: ['branches'], keep: 1 })).toEqual({ keep: 1 })
    expect(parseInstanceSettings('git', { gitTabs: [] })).toEqual({})
    expect(parseInstanceSettings('git', { gitTabs: 'pr' })).toEqual({})
  })

  test("gitTabsOf: a git panel's own tabs, or null (every tab)", () => {
    const git = (settings: Record<string, unknown>): PanelInstance => ({
      id: 'g',
      kind: 'git',
      settings
    })
    expect(gitTabsOf(git({ gitTabs: ['changes'] }))).toEqual(['changes'])
    expect(gitTabsOf(git({}))).toBeNull()
    expect(gitTabsOf(git({ gitTabs: ['nope'] }))).toBeNull()
    expect(gitTabsOf({ id: 'a', kind: 'artifact', settings: { gitTabs: ['pr'] } })).toBeNull()
    expect(gitTabsOf(undefined)).toBeNull()
  })

  test('settings: the cards a panel shows, known ids once each, never an empty list', () => {
    expect(
      parseInstanceSettings('settings', { settingsCards: ['description', 'artifacts'] })
    ).toEqual({ settingsCards: ['description', 'artifacts'] })
    expect(
      parseInstanceSettings('settings', { settingsCards: ['details', 'nope', 'details'] })
    ).toEqual({ settingsCards: ['details'] })
    expect(parseInstanceSettings('settings', { settingsCards: [], later: 1 })).toEqual({ later: 1 })
  })

  test("settingsCardsOf: a Settings panel's own cards, or null (all of Settings)", () => {
    const settings = (s: Record<string, unknown>): PanelInstance => ({
      id: 's',
      kind: 'settings',
      settings: s
    })
    expect(settingsCardsOf(settings({ settingsCards: ['subtasks'] }))).toEqual(['subtasks'])
    expect(settingsCardsOf(settings({}))).toBeNull()
    expect(
      settingsCardsOf({ id: 'g', kind: 'git', settings: { settingsCards: ['subtasks'] } })
    ).toBeNull()
  })

  test('the Description / Subtasks / Details panels of an older app: Settings panels of that card', () => {
    const stored = {
      v: 1,
      rev: 3,
      layoutId: 'split-settings',
      instances: {
        terminal: { id: 'terminal', kind: 'agent', settings: {} },
        'description:00000001': { id: 'description:00000001', kind: 'description', settings: {} },
        'details:00000001': { id: 'details:00000001', kind: 'details', settings: { keep: 1 } }
      },
      columns: [
        {
          id: 'terminal',
          size: { unit: 'fr', value: 1 },
          slots: [{ id: 'terminal', weight: 1, tabs: [{ instanceId: 'terminal' }] }]
        },
        {
          id: 'description:00000001',
          size: { unit: 'fr', value: 1 },
          slots: [
            { id: 'd', weight: 1, tabs: [{ instanceId: 'description:00000001' }] },
            { id: 'x', weight: 1, tabs: [{ instanceId: 'details:00000001' }] }
          ]
        }
      ]
    }
    const parsed = parseTaskLayout(JSON.stringify(stored))
    // Same ids (their place and sizes stay); the kind and the card are what changed.
    expect(parsed?.instances['description:00000001']).toEqual({
      id: 'description:00000001',
      kind: 'settings',
      settings: { settingsCards: ['description'] }
    })
    expect(parsed?.instances['details:00000001']).toEqual({
      id: 'details:00000001',
      kind: 'settings',
      settings: { keep: 1, settingsCards: ['details'] }
    })
  })

  test('a stored layout with the new kinds survives the parser', () => {
    const layout = addInstance(
      base(),
      'artifact',
      { type: 'column' },
      {
        settings: { artifactId: 'a1' },
        newId: ids()
      }
    ).layout
    const withPage = addInstance(
      layout,
      'web',
      { type: 'column' },
      {
        settings: webPageSettings('https://grafana.example.com/d/hub'),
        newId: ids()
      }
    ).layout
    const parsed = parseTaskLayout(JSON.stringify(withPage))
    expect(parsed?.instances['artifact:00000001']).toEqual({
      id: 'artifact:00000001',
      kind: 'artifact',
      settings: { artifactId: 'a1' }
    })
    expect(webPageUrlOf(parsed?.instances['web:00000001'])).toBe(
      'https://grafana.example.com/d/hub'
    )
  })
})

describe('web pages', () => {
  const page = (settings: Record<string, unknown>): PanelInstance => ({
    id: 'web:1',
    kind: 'web',
    settings
  })

  test('a web page has url; a configured web panel has panelId', () => {
    expect(isWebPageInstance(page({ url: '' }))).toBe(true)
    expect(isWebPageInstance(page({ panelId: 'web:figma' }))).toBe(false)
    expect(isWebPageInstance({ id: 'browser', kind: 'browser', settings: { url: 'x' } })).toBe(
      false
    )
    expect(webPageUrlOf(page({ url: '' }))).toBeNull()
    expect(webPageUrlOf(page({ url: 'https://a.dev/' }))).toBe('https://a.dev/')
  })

  test('a new web page is created through addInstance with a <kind>:<uuid8> id, never a web panel id', () => {
    const { layout, instanceId } = addInstance(
      base(),
      'web',
      { type: 'column' },
      {
        settings: webPageSettings(),
        newId: ids()
      }
    )
    expect(instanceId).toBe('web:00000001')
    expect(layout.instances[instanceId].settings).toEqual({ url: '' })
  })

  test('normalizeWebPageUrl', () => {
    expect(normalizeWebPageUrl('example.com/x')).toBe('https://example.com/x')
    expect(normalizeWebPageUrl('  https://a.dev ')).toBe('https://a.dev/')
    expect(normalizeWebPageUrl('localhost:3000')).toBe('http://localhost:3000/')
    expect(normalizeWebPageUrl('127.0.0.1:8080/app')).toBe('http://127.0.0.1:8080/app')
    expect(normalizeWebPageUrl('intranet:8080')).toBe('https://intranet:8080/')
    expect(normalizeWebPageUrl('http://grafana/d')).toBe('http://grafana/d')
    expect(normalizeWebPageUrl('file:///tmp/report.html')).toBe('file:///tmp/report.html')
    for (const bad of ['', '   ', 'hello', 'two words.com', 'javascript:alert(1)', 'mailto:a@b.c'])
      expect(normalizeWebPageUrl(bad)).toBeNull()
  })

  test('webPageLabel is the host', () => {
    expect(webPageLabel('https://grafana.example.com/d/hub')).toBe('grafana.example.com')
    expect(webPageLabel('http://localhost:3000/')).toBe('localhost:3000')
    expect(webPageLabel('file:///tmp/report.html')).toBe('report.html')
  })
})

describe('adding finds an existing instance', () => {
  test('settings: one panel per pick of cards', () => {
    const { layout, instanceId } = addInstance(
      base(),
      'settings',
      { type: 'column' },
      { settings: { settingsCards: ['description'] }, newId: ids() }
    )
    expect(existingInstanceFor(layout, 'settings', { settingsCards: ['description'] })).toBe(
      instanceId
    )
    expect(existingInstanceFor(layout, 'settings', { settingsCards: ['subtasks'] })).toBeNull()
    // The whole of Settings is another pick.
    expect(existingInstanceFor(layout, 'settings')).toBeNull()
    expect(existingInstanceFor(base(), 'settings')).toBeNull()
  })

  test('pull request: one per task (a Git panel of just the PR tab)', () => {
    expect(existingInstanceFor(base(), 'git', prPanelSettings())).toBeNull()
    expect(prPanelOf(base())).toBeNull()
    const { layout, instanceId } = addInstance(
      base(),
      'git',
      { type: 'column' },
      { settings: prPanelSettings(), newId: ids() }
    )
    expect(prPanelOf(layout)).toBe(instanceId)
    expect(existingInstanceFor(layout, 'git', prPanelSettings())).toBe(instanceId)
    // Another pick (PR beside the diff, or every tab) is not the PR panel.
    expect(existingInstanceFor(layout, 'git', { gitTabs: ['changes', 'pr'] })).toBeNull()
    expect(existingInstanceFor(layout, 'git')).toBeNull()
  })

  test('isPrPanelInstance: a git panel of just the PR tab', () => {
    const git = (settings: Record<string, unknown>): PanelInstance => ({
      id: 'g',
      kind: 'git',
      settings
    })
    expect(isPrPanelInstance(git({ gitTabs: ['pr'] }))).toBe(true)
    expect(isPrPanelInstance(git({ gitTabs: ['pr', 'changes'] }))).toBe(false)
    expect(isPrPanelInstance(git({}))).toBe(false)
    expect(isPrPanelInstance({ id: 'a', kind: 'artifact', settings: { gitTabs: ['pr'] } })).toBe(
      false
    )
    expect(isPrPanelInstance(undefined)).toBe(false)
  })

  test('artifact: the panel showing the same artifact only', () => {
    const { layout, instanceId } = addInstance(
      base(),
      'artifact',
      { type: 'column' },
      {
        settings: { artifactId: 'a1' },
        newId: ids()
      }
    )
    expect(artifactIdOf(layout.instances[instanceId])).toBe('a1')
    expect(existingInstanceFor(layout, 'artifact', { artifactId: 'a1' })).toBe(instanceId)
    expect(existingInstanceFor(layout, 'artifact', { artifactId: 'a2' })).toBeNull()
    expect(existingInstanceFor(layout, 'artifact', {})).toBeNull()
  })

  test('multi-instance kinds add while their primary is visible', () => {
    expect(existingInstanceFor(base(), 'agent')).toBeNull()
    expect(existingInstanceFor(base(), 'web', webPageSettings('https://a.dev/'))).toBeNull()
  })

  test('Classic: a hidden primary is shown instead of adding', () => {
    const hidden = setSlotHidden(base(), 'terminal', true)
    expect(existingInstanceFor(hidden, 'agent')).toBe('terminal')
    const hiddenTab = structuredClone(base())
    hiddenTab.columns[0].slots[0].tabs[0] = { instanceId: 'terminal', hidden: true }
    expect(existingInstanceFor(hiddenTab, 'agent')).toBe('terminal')
    // Asked with settings the primary lacks (another provider): a new panel.
    expect(existingInstanceFor(hidden, 'agent', { provider: 'codex' })).toBeNull()
    // Other layouts always add.
    expect(existingInstanceFor({ ...hidden, layoutId: 'focus' }, 'agent')).toBeNull()
  })

  test('Classic: a hidden web panel preset is its own primary', () => {
    const withWeb = addInstance(
      base(),
      'web',
      { type: 'column' },
      { settings: { panelId: 'web:docs' }, newId: ids() }
    )
    expect(withWeb.instanceId).toBe('web:docs')
    expect(existingInstanceFor(withWeb.layout, 'web', { panelId: 'web:docs' })).toBeNull()
    const hidden = hideTab(withWeb.layout, 'web:docs')
    expect(existingInstanceFor(hidden, 'web', { panelId: 'web:docs' })).toBe('web:docs')
    expect(existingInstanceFor(hidden, 'web', { panelId: 'web:other' })).toBeNull()
  })
})

describe('layout switch', () => {
  test('Artifact panels match by artifact, not just by kind', () => {
    let current = addInstance(
      base(),
      'artifact',
      { type: 'column' },
      {
        settings: { artifactId: 'a1' },
        newId: ids()
      }
    ).layout
    current = addInstance(
      current,
      'artifact',
      { type: 'column' },
      {
        settings: { artifactId: 'a2' },
        newId: () => 'bbbbbbbb'
      }
    ).layout
    const def: LayoutDefinition = {
      id: 'mine',
      name: 'Mine',
      builtin: false,
      enabled: true,
      instances: {
        terminal: { id: 'terminal', kind: 'agent', settings: {} },
        'artifact:x': { id: 'artifact:x', kind: 'artifact', settings: { artifactId: 'a2' } }
      },
      columns: base().columns.concat({
        id: 'artifact:x',
        size: { unit: 'fr', value: 1 },
        slots: [
          {
            id: 'artifact:x',
            weight: 1,
            activeInstanceId: 'artifact:x',
            tabs: [{ instanceId: 'artifact:x' }]
          }
        ]
      })
    }
    const result = switchLayout(current, def, { hasLiveState: () => false })
    expect(Object.keys(result.layout.instances).sort()).toEqual(['artifact:bbbbbbbb', 'terminal'])
    expect(result.dropped.map((i) => i.id)).toEqual(['artifact:00000001'])
  })
})
