/**
 * Panel config merge contract tests
 */
import { expect, test } from 'vitest'
import type { PanelConfig } from './types.js'
import { editWebPanel, mergePanelOrder, mergePredefinedWebPanels } from './panel-config.js'

test('migrates legacy blocked panels to inferred handoff protocol and host scope', () => {
  const config: PanelConfig = {
    viewEnabled: { task: { 'web:legacy': true } },
    webPanels: [
      {
        id: 'web:legacy',
        name: 'Legacy Figma',
        baseUrl: 'https://www.figma.com/file/123',
        blockDesktopHandoff: true
      }
    ]
  }

  const merged = mergePredefinedWebPanels(config)
  const legacyPanel = merged.webPanels.find((panel) => panel.id === 'web:legacy')
  expect(legacyPanel).toBeDefined()
  expect(legacyPanel?.handoffProtocol).toBe('figma')
  expect(legacyPanel?.handoffHostScope).toBe('figma.com')
})

test('does not re-add deleted predefined panels', () => {
  const config: PanelConfig = {
    viewEnabled: {},
    webPanels: [],
    deletedPredefined: ['web:figma']
  }

  const merged = mergePredefinedWebPanels(config)
  const figmaPanel = merged.webPanels.find((panel) => panel.id === 'web:figma')
  expect(figmaPanel).toBe(undefined)
})

test('mergePanelOrder renames legacy "assets" id to "artifacts" preserving position', () => {
  const config: PanelConfig = {
    viewEnabled: { task: { assets: false }, home: {} },
    webPanels: [],
    order: ['terminal', 'browser', 'editor', 'assets', 'git', 'settings', 'processes']
  }
  const merged = mergePanelOrder(config)
  expect(merged.order?.indexOf('artifacts')).toBe(3)
  expect(merged.order?.includes('assets')).toBe(false)
  expect(merged.viewEnabled.task?.artifacts).toBe(false)
  expect(merged.viewEnabled.task?.assets).toBe(undefined)
})

test('mergePanelOrder dedupes when both legacy "assets" and "artifacts" are present', () => {
  const config: PanelConfig = {
    viewEnabled: { task: { assets: false, artifacts: true }, home: {} },
    webPanels: [],
    order: ['terminal', 'assets', 'artifacts', 'git']
  }
  const merged = mergePanelOrder(config)
  // legacy 'assets' renames to 'artifacts' at idx 1, dup 'artifacts' at idx 2 dropped.
  expect(merged.order?.[1]).toBe('artifacts')
  expect(merged.order?.filter((id) => id === 'artifacts').length).toBe(1)
  // existing 'artifacts' viewEnabled wins over legacy 'assets'.
  expect(merged.viewEnabled.task?.artifacts).toBe(true)
})

// ── editWebPanel: a web panel's edit (Settings → Panels, a panel's Settings…) ──

const editBase = (): PanelConfig => ({
  viewEnabled: { task: {} },
  webPanels: [
    { id: 'web:docs', name: 'Docs', baseUrl: 'https://docs.example.com', shortcut: 'y' },
    { id: 'web:mail', name: 'Mail', baseUrl: 'https://mail.example.com', shortcut: 'm' }
  ]
})
const edit = {
  name: 'Docs',
  url: 'https://docs.example.com',
  shortcut: 'y',
  blockDesktopHandoff: false,
  handoffProtocol: ''
}

test('editWebPanel saves name, URL (https:// added) and shortcut (lowercased)', () => {
  const r = editWebPanel(editBase(), 'web:docs', {
    ...edit,
    name: ' Handbook ',
    url: 'handbook.example.com',
    shortcut: 'H'
  })
  expect(r.ok).toBe(true)
  if (!r.ok) return
  expect(r.config.webPanels[0]).toMatchObject({
    id: 'web:docs',
    name: 'Handbook',
    baseUrl: 'https://handbook.example.com',
    shortcut: 'h',
    blockDesktopHandoff: false
  })
  expect(r.config.webPanels[1].name).toBe('Mail')
})

test('editWebPanel refuses a blank name or URL, and a taken or reserved shortcut', () => {
  expect(editWebPanel(editBase(), 'web:docs', { ...edit, name: ' ' })).toMatchObject({
    ok: false,
    field: 'name'
  })
  expect(editWebPanel(editBase(), 'web:docs', { ...edit, url: '' })).toMatchObject({
    ok: false,
    field: 'url'
  })
  expect(editWebPanel(editBase(), 'web:docs', { ...edit, shortcut: 'm' })).toMatchObject({
    ok: false,
    field: 'shortcut',
    error: 'Cmd+M is already used by Mail'
  })
  expect(editWebPanel(editBase(), 'web:docs', { ...edit, shortcut: 'b' })).toMatchObject({
    ok: false,
    field: 'shortcut'
  })
})

test('editWebPanel: blocking handoff infers the protocol and host scope from the URL', () => {
  const r = editWebPanel(editBase(), 'web:docs', {
    ...edit,
    url: 'https://www.figma.com/file/1',
    blockDesktopHandoff: true
  })
  expect(r.ok).toBe(true)
  if (!r.ok) return
  expect(r.config.webPanels[0]).toMatchObject({
    blockDesktopHandoff: true,
    handoffProtocol: 'figma',
    handoffHostScope: 'figma.com'
  })
  // An explicit protocol wins; an invalid one is refused.
  const own = editWebPanel(editBase(), 'web:docs', {
    ...edit,
    blockDesktopHandoff: true,
    handoffProtocol: 'docs-app://'
  })
  expect(own.ok && own.config.webPanels[0].handoffProtocol).toBe('docs-app')
  expect(
    editWebPanel(editBase(), 'web:docs', {
      ...edit,
      url: 'http://127.0.0.1:3000',
      blockDesktopHandoff: true,
      handoffProtocol: '1nvalid'
    })
  ).toMatchObject({ ok: false, field: 'protocol' })
})
