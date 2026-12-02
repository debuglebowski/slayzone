// @vitest-environment jsdom
// The view's panel registry for its own artifacts (docs/plans/spaces-and-views.md,
// phase 2): an Artifact panel's tab is named after its file, and "another like it" needs
// a file; deleting a view erases what it owns on the hub first and keeps the view when
// that fails.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { PanelInstance } from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import {
  registerViewPanels,
  useDeleteView,
  useViewArtifactFiles,
  VIEW_KIND_DEFS,
  VIEW_PANEL_REGISTRY
} from './viewPanels'

afterEach(() => cleanup())

const instance = (kind: string, settings: Record<string, unknown> = {}): PanelInstance =>
  ({ id: `${kind}:00000001`, kind, settings }) as PanelInstance

describe('view artifact kinds', () => {
  it('Artifacts and Artifact are view panel kinds', () => {
    expect(VIEW_KIND_DEFS.artifacts.label).toBe('Artifacts')
    expect(VIEW_KIND_DEFS.artifact.label).toBe('Artifact')
  })

  it("an Artifact panel's tab is its file's title", () => {
    const names = { webPanels: [], artifacts: [{ id: 'a1', title: 'daily-brief.md' }] }
    expect(
      VIEW_PANEL_REGISTRY.tabMeta(instance('artifact', { artifactId: 'a1' }), names).label
    ).toBe('daily-brief.md')
    // A file this view does not have (yet): the kind's name.
    expect(
      VIEW_PANEL_REGISTRY.tabMeta(instance('artifact', { artifactId: 'x' }), names).label
    ).toBe('Artifact')
    expect(VIEW_PANEL_REGISTRY.tabMeta(instance('artifacts'), names).label).toBe('Artifacts')
  })

  it('"another like it" for Artifacts; none for one file', () => {
    expect(VIEW_PANEL_REGISTRY.newPanelLike?.(instance('artifacts'), { webPanels: [] })).toEqual({
      kind: 'artifacts',
      label: 'Artifacts'
    })
    expect(
      VIEW_PANEL_REGISTRY.newPanelLike?.(instance('artifact', { artifactId: 'a1' }), {
        webPanels: []
      })
    ).toBeNull()
  })
})

describe('injected view artifact hooks', () => {
  const Tasks = () => null

  it('no files and nothing to erase when the app injected no artifact panels', async () => {
    registerViewPanels({ tasks: Tasks })
    const files = renderHook(() => useViewArtifactFiles('view-a'))
    expect(files.result.current).toEqual([])
    const id = useTabStore.getState().createView('Plain')
    const del = renderHook(() => useDeleteView())
    await act(() => del.result.current(id))
    expect(useTabStore.getState().views.some((v) => v.id === id)).toBe(false)
  })

  it('deleting a view erases its artifacts first; when that fails the view stays', async () => {
    const order: string[] = []
    let fail = false
    const erase = vi.fn(async (viewId: string) => {
      order.push(`erase ${viewId}`)
      if (fail) throw new Error('hub unreachable')
    })
    registerViewPanels({
      tasks: Tasks,
      useArtifactFiles: () => [{ id: 'a1', title: 'brief.md' }],
      useEraseView: () => erase
    })
    expect(renderHook(() => useViewArtifactFiles('v')).result.current).toEqual([
      { id: 'a1', title: 'brief.md' }
    ])

    const id = useTabStore.getState().createView('Daily')
    const del = renderHook(() => useDeleteView())
    fail = true
    await act(async () => {
      await expect(del.result.current(id)).rejects.toThrow('hub unreachable')
    })
    expect(useTabStore.getState().views.some((v) => v.id === id)).toBe(true)

    fail = false
    const unsubscribe = useTabStore.subscribe((s) => {
      if (!s.views.some((v) => v.id === id)) order.push('view gone')
    })
    await act(() => del.result.current(id))
    unsubscribe()
    expect(useTabStore.getState().views.some((v) => v.id === id)).toBe(false)
    expect(order).toEqual([`erase ${id}`, `erase ${id}`, 'view gone'])
  })
})
