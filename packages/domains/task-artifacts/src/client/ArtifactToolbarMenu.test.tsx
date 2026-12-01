// @vitest-environment jsdom
/**
 * The artifact panel's ⋯ is its actions menu (pins, "Set as default for …") with the
 * panel's own items at the bottom: Split beside ▸, New tab ▸, Rename panel, Hide
 * panel, Close panel — from the panel frame's PanelMenuContext.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Eye, Globe } from 'lucide-react'
import { PanelMenuContext, TooltipProvider, type PanelMenuModel } from '@slayzone/ui'
import { ArtifactToolbarMenu, type ArtifactToolbarAction } from './ArtifactToolbarMenu'

afterEach(cleanup)

const actions: ArtifactToolbarAction[] = [
  { id: 'fill', label: 'Fill', icon: Eye, control: null, run: () => {} }
]

function model(): PanelMenuModel {
  const browser = { key: 'browser', label: 'Browser', icon: Globe }
  return {
    sections: [{ label: 'Content', choices: [browser] }],
    splitBeside: vi.fn(),
    addTab: vi.fn(),
    rename: vi.fn(),
    hide: vi.fn(),
    close: vi.fn()
  }
}

function open(m: PanelMenuModel | null) {
  render(
    <TooltipProvider>
      <PanelMenuContext value={m}>
        <ArtifactToolbarMenu
          actions={actions}
          artifactId="a1"
          mode="html-preview"
          format="HTML Preview"
        />
      </PanelMenuContext>
    </TooltipProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'More artifact actions' }))
}

describe('ArtifactToolbarMenu: the panel items', () => {
  it('lists the panel items after the actions, Set as default as a row', () => {
    const m = model()
    open(m)
    const labels = screen
      .getAllByRole('button')
      .map((b) => b.textContent?.trim())
      .filter(Boolean)
    expect(labels).toEqual(
      expect.arrayContaining([
        'Fill',
        'Set as default for HTML Preview',
        'Split beside',
        'New tab',
        'Rename panel',
        'Hide panel',
        'Close panel'
      ])
    )
    expect(labels.indexOf('Set as default for HTML Preview')).toBeGreaterThan(
      labels.indexOf('Fill')
    )
    expect(labels.indexOf('Split beside')).toBeGreaterThan(
      labels.indexOf('Set as default for HTML Preview')
    )
    expect(labels.indexOf('Close panel')).toBe(labels.length - 1)
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }))
    expect(m.close).toHaveBeenCalledTimes(1)
  })

  it('Split beside opens the picker; a pick splits it in', () => {
    const m = model()
    open(m)
    fireEvent.click(screen.getByRole('button', { name: 'Split beside' }))
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }))
    expect(m.splitBeside).toHaveBeenCalledWith(expect.objectContaining({ key: 'browser' }))
  })

  it('outside a task panel: no panel items', () => {
    open(null)
    expect(screen.queryByRole('button', { name: 'Close panel' })).toBeNull()
  })
})
