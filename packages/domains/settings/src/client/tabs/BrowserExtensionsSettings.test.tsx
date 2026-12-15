// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ShortcutsDialog } from '@slayzone/sidebar/shortcuts'
import { KeyRecorder, TooltipProvider, useShortcutStore } from '@slayzone/ui'
import { DEFAULT_PANEL_CONFIG } from '@slayzone/task-contracts'
import { BrowserExtensionsSettings } from './BrowserExtensionsSettings'
import { BrowserPanelSettings } from './panels-settings/BrowserPanelSettings'
import type { PanelSettingsState } from './panels-settings/usePanelSettings'
import { FIXED_SECTIONS } from '../view/settings-sections'

const run = vi.fn()
const password = { key: '1password', name: '1Password', version: '8.12', managed: true }
const entries = [
  password,
  { key: 'superhuman', name: 'Superhuman Mail', version: null, managed: false }
]
vi.mock('@slayzone/task-browser/client', () => ({
  extensionPin: (key: string) => 'extension:' + key,
  useBrowserExtensionCatalog: () => ({
    entries,
    run
  })
}))
afterEach(() => {
  cleanup()
  useShortcutStore.setState({ overrides: {} })
  run.mockClear()
})

it('finds both extensions through Browser without a separate navigation item', () => {
  const pages = FIXED_SECTIONS.flatMap((s) => s.pages)
  expect(pages.find((p) => p.label === 'Browser')?.keywords).toMatch(
    /extensions.*1password.*superhuman/
  )
  expect(pages.some((p) => p.label === 'Browser Extensions')).toBe(false)
})

it('manages both extensions inline with the other browser settings', async () => {
  const device = { enabled: true, width: '393', height: '852' }
  const state = {
    panelConfig: DEFAULT_PANEL_CONFIG,
    browserDevices: { desktop: device, tablet: device, mobile: device },
    browserDefaultUrl: '',
    browserDefaultZoom: '100'
  } as PanelSettingsState
  render(
    <TooltipProvider>
      <BrowserPanelSettings state={state} />
    </TooltipProvider>
  )
  expect(screen.getByText('General')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Extensions' })).toBeTruthy()
  expect(screen.getByText('Layout')).toBeTruthy()
  expect(screen.getByRole('switch', { name: 'Pin 1Password to toolbar' })).toBeTruthy()
  expect(screen.queryByText('Remove')).toBeNull()
  expect(screen.getByText('Preview')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Install 1Password' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Install Superhuman Mail' }))
  expect(run).toHaveBeenCalledWith('superhuman', 'install')
  await openMenu()
  expect(screen.getByText('Version 8.12')).toBeTruthy()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Check for updates' }))
  expect(run).toHaveBeenCalledWith('1password', 'update')
  await openMenu()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
  expect(run).toHaveBeenCalledWith('1password', 'remove')
})

async function openMenu() {
  const button = screen.getByRole('button', { name: 'Manage 1Password' })
  fireEvent.keyDown(button, { key: 'Enter' })
  await screen.findByRole('menu')
}

it('keeps removal available for external installs without offering managed updates', async () => {
  password.managed = false
  try {
    render(<BrowserExtensionsSettings />)
    await openMenu()
    expect(screen.queryByText('Check for updates')).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeTruthy()
  } finally {
    password.managed = true
  }
})

it('edits only extension shortcuts and keeps global resets out of the dialog', () => {
  render(
    <TooltipProvider>
      <BrowserExtensionsSettings />
    </TooltipProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Shortcuts' }))
  expect(screen.getByRole('dialog', { name: 'Extension shortcuts' })).toBeTruthy()
  expect(screen.getByText('Open 1Password')).toBeTruthy()
  expect(screen.getByText('Open Superhuman Mail')).toBeTruthy()
  expect(screen.queryByText('Find in Page')).toBeNull()
  expect(screen.queryByText('Reset to Defaults')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Set shortcut for Open 1Password' }))
  fireEvent.keyDown(window, { key: 'f', metaKey: true })
  expect(screen.getByText('Find in Page')).toBeTruthy()
  expect(useShortcutStore.getState().getKeys('browser-open-1password')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(useShortcutStore.getState().getKeys('browser-find')).toBe('mod+f')
  fireEvent.click(screen.getByRole('button', { name: 'Set shortcut for Open 1Password' }))
  fireEvent.keyDown(window, { key: 'j', metaKey: true, shiftKey: true })
  expect(useShortcutStore.getState().getKeys('browser-open-1password')).toBe('mod+shift+j')
  expect(useShortcutStore.getState().getKeys('browser-open-superhuman')).toBeNull()
  expect(useShortcutStore.getState().isRecording).toBe(false)
})

it('keeps the full shortcut editor grouped with its global reset', () => {
  render(
    <TooltipProvider>
      <ShortcutsDialog open onOpenChange={vi.fn()} keyRecorder={KeyRecorder} />
    </TooltipProvider>
  )
  const browser = screen.getByRole('button', { name: 'Browser' })
  if (browser.getAttribute('aria-expanded') === 'false') fireEvent.click(browser)
  expect(screen.getByText('Find in Page')).toBeTruthy()
  expect(screen.getByText('Open 1Password')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Reset to Defaults' })).toBeTruthy()
})
