// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { DEFAULT_PANEL_CONFIG } from '@slayzone/task-contracts'
import { BrowserPanelSettings } from './panels-settings/BrowserPanelSettings'
import type { PanelSettingsState } from './panels-settings/usePanelSettings'
import { FIXED_SECTIONS } from '../view/settings-sections'

const run = vi.fn()
vi.mock('@slayzone/task-browser/client', () => ({
  extensionPin: (key: string) => 'extension:' + key,
  useBrowserExtensionCatalog: () => ({
    entries: [
      { key: '1password', name: '1Password', version: '8.12', managed: true },
      { key: 'superhuman', name: 'Superhuman Mail', version: null, managed: false }
    ],
    run
  })
}))
afterEach(cleanup)

it('finds both extensions through Browser without a separate navigation item', () => {
  const pages = FIXED_SECTIONS.flatMap((s) => s.pages)
  expect(pages.find((p) => p.label === 'Browser')?.keywords).toMatch(
    /extensions.*1password.*superhuman/
  )
  expect(pages.some((p) => p.label === 'Browser Extensions')).toBe(false)
})

it('manages both extensions inline with the other browser settings', () => {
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
  expect(screen.getByText('8.12')).toBeTruthy()
  expect(screen.getByText('Preview')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Install 1Password' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Install Superhuman Mail' }))
  expect(run).toHaveBeenCalledWith('superhuman', 'install')
  fireEvent.click(screen.getByRole('button', { name: 'Check for 1Password updates' }))
  expect(run).toHaveBeenCalledWith('1password', 'update')
  fireEvent.click(screen.getByRole('button', { name: 'Remove 1Password' }))
  expect(run).toHaveBeenCalledWith('1password', 'remove')
})
