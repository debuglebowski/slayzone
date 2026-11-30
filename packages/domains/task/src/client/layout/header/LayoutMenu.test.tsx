// @vitest-environment jsdom
// Pins the task menu's Layout › (docs/plans/panel-model.md step 10): enabled layouts
// with thumbnails, "· edited" and ⌃⌥N in position order, the "Unsaved changes" card
// (Save / Save as… / Revert) only while dirty, Save offered only with a definition,
// and the menu button's dot while the layout is changed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ResolvedLayoutDefinition } from '@slayzone/task-contracts'
import { TooltipProvider } from '@slayzone/ui'
import { LayoutSubmenu, type LayoutMenuProps } from './LayoutMenu'
import { TaskMenu } from './TaskMenu'

function def(id: string, patch: Partial<ResolvedLayoutDefinition> = {}): ResolvedLayoutDefinition {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    builtin: true,
    enabled: true,
    edited: false,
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
    ],
    instances: { terminal: { id: 'terminal', kind: 'agent', settings: {} } },
    ...patch
  }
}

const layouts = [
  def('classic', { edited: true }),
  def('focus', { enabled: false }),
  def('pair'),
  def('mine', { builtin: false })
]

async function open(props: Partial<LayoutMenuProps> = {}) {
  const handlers = {
    onSelectLayout: vi.fn(),
    onRevert: vi.fn(),
    onSave: vi.fn(),
    onSaveAs: vi.fn(),
    onManage: vi.fn()
  }
  const p = { layouts, current: layouts[0], dirty: false, ...handlers, ...props }
  render(
    <TooltipProvider>
      <TaskMenu layout={<LayoutSubmenu {...p} />} layoutDirty={p.dirty} />
    </TooltipProvider>
  )
  fireEvent.pointerDown(screen.getByTestId('task-menu'), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('task-menu-layout'))
  return handlers
}

afterEach(cleanup)

describe('LayoutMenu', () => {
  it('lists the enabled layouts with edited marks and position shortcuts', async () => {
    const h = await open()
    const menu = await screen.findByTestId('layout-menu-content')
    expect(within(menu).queryByTestId('layout-option-focus')).toBeNull()
    expect(within(menu).getByTestId('layout-option-classic').textContent).toContain('· edited')
    // pair is the second ENABLED layout: ⌃⌥2 (rendered per platform)
    expect(within(menu).getByTestId('layout-option-pair').textContent).toMatch(/2$/)
    expect(within(menu).getByTestId('layout-option-classic').dataset.current).toBe('true')
    expect(within(menu).queryByTestId('layout-unsaved')).toBeNull()
    expect(screen.getByTestId('task-menu').dataset.layoutDirty).toBeUndefined()
    fireEvent.click(within(menu).getByTestId('layout-option-mine'))
    expect(h.onSelectLayout).toHaveBeenCalledWith('mine')
  })

  it('shows the Unsaved changes card (Save / Save as… / Revert) while dirty', async () => {
    const h = await open({ dirty: true })
    const unsaved = await screen.findByTestId('layout-unsaved')
    expect(screen.getByTestId('task-menu').dataset.layoutDirty).toBe('true')
    expect(within(unsaved).getByTestId('layout-save').textContent).toContain('Save to “Classic”')
    fireEvent.click(within(unsaved).getByTestId('layout-save'))
    expect(h.onSave).toHaveBeenCalled()
  })

  it('without a definition: Save as… only, named Custom', async () => {
    await open({ dirty: true, current: null })
    const unsaved = await screen.findByTestId('layout-unsaved')
    expect(within(unsaved).queryByTestId('layout-save')).toBeNull()
    expect(within(unsaved).queryByTestId('layout-revert')).toBeNull()
    expect(within(unsaved).getByTestId('layout-save-as')).toBeTruthy()
    expect(screen.getByTestId('layout-menu-current').textContent).toBe('Custom •')
  })
})
