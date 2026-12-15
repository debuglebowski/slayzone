// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { BrowserExtensionsSettings } from './BrowserExtensionsSettings'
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

it('finds both extensions in a dedicated settings page and targets each action by key', () => {
  const page = FIXED_SECTIONS.flatMap((s) => s.pages).find((p) => p.label === 'Browser Extensions')
  expect(page?.route).toEqual({ kind: 'prefs', page: 'panels/browser-extensions' })
  expect(page?.keywords).toMatch(/1password.*superhuman/)
  render(
    <TooltipProvider>
      <BrowserExtensionsSettings />
    </TooltipProvider>
  )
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
