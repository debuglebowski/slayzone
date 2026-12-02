// @vitest-environment jsdom
// Pins useViewLayout (docs/plans/spaces-and-views.md, phase 2): a view's layout starts
// from its stored layout or its preset; every op edits it like a task's layout; each
// committed edit bumps the rev once and is handed to `save`, a live drag only re-renders.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import {
  addInstance,
  findTab,
  viewPresetLayout,
  type LayoutSlot,
  type TaskLayout
} from '@slayzone/task-contracts'
import { useViewLayout } from './useViewLayout'

function setup(stored: TaskLayout | null = null, preset = 'overview') {
  const save = vi.fn<(layout: TaskLayout) => void>()
  const hook = renderHook(() => useViewLayout(stored, preset, save))
  return { ...hook, save }
}

/** Run an op, then let its queued save (a microtask) run. */
async function run(fn: () => void): Promise<void> {
  await act(async () => {
    fn()
    await new Promise((r) => setTimeout(r, 0))
  })
}

const slotOf = (layout: TaskLayout, instanceId: string): LayoutSlot => {
  const loc = findTab(layout, instanceId)
  if (!loc) throw new Error(`no tab ${instanceId}`)
  return layout.columns[loc.columnIndex].slots[loc.slotIndex]
}

const TASKS = 'tasks:00000001'
const INBOX = 'inbox:00000001'
const ACTIVITY = 'activity:00000001'

/** Inbox and Activity as two tabs of one group (Activity shown). */
const twoTabs = (): TaskLayout =>
  addInstance(
    viewPresetLayout('inbox'),
    'activity',
    { type: 'tab', slotId: INBOX },
    { id: ACTIVITY }
  ).layout

afterEach(() => cleanup())

describe('useViewLayout: the starting layout', () => {
  it('seeds the preset when the view has no stored layout, without saving', async () => {
    const { result, save } = setup(null, 'overview')
    await run(() => {})
    expect(result.current.layout).toEqual(viewPresetLayout('overview'))
    expect(
      result.current.layout.columns.map((c) => c.slots.map((s) => s.activeInstanceId))
    ).toEqual([[TASKS], [INBOX, ACTIVITY]])
    expect(save).not.toHaveBeenCalled()
  })

  it('an unknown preset starts blank', () => {
    const { result } = setup(null, 'nope')
    expect(result.current.layout).toMatchObject({ layoutId: 'view:blank', columns: [] })
  })

  it('a stored layout wins over the preset', () => {
    const stored = twoTabs()
    const { result } = setup(stored, 'overview')
    expect(result.current.layout).toEqual(stored)
  })
})

describe('useViewLayout: committed edits', () => {
  it('activateTab shows a tab, bumps the rev once and saves', async () => {
    const stored = twoTabs()
    const { result, save } = setup(stored)
    expect(slotOf(result.current.layout, INBOX).activeInstanceId).toBe(ACTIVITY)
    await run(() => result.current.activateTab(INBOX))
    expect(slotOf(result.current.layout, INBOX).activeInstanceId).toBe(INBOX)
    expect(result.current.layout.rev).toBe(stored.rev + 1)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('closeTab removes the panel', async () => {
    const { result, save } = setup()
    await run(() => result.current.closeTab(ACTIVITY))
    expect(result.current.layout.instances[ACTIVITY]).toBeUndefined()
    expect(findTab(result.current.layout, ACTIVITY)).toBeNull()
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('hideTab hides it and keeps the panel', async () => {
    const { result, save } = setup(twoTabs())
    await run(() => result.current.hideTab(ACTIVITY))
    const slot = slotOf(result.current.layout, ACTIVITY)
    expect(slot.tabs.find((t) => t.instanceId === ACTIVITY)?.hidden).toBe(true)
    expect(slot.activeInstanceId).toBe(INBOX)
    expect(result.current.layout.instances[ACTIVITY]).toBeDefined()
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('renameTab names the panel', async () => {
    const { result, save } = setup()
    await run(() => result.current.renameTab(INBOX, 'Questions'))
    expect(result.current.layout.instances[INBOX].name).toBe('Questions')
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('splitTab moves a tab of a group into its own column', async () => {
    const { result, save } = setup(twoTabs())
    await run(() => result.current.splitTab(ACTIVITY, 'right'))
    const layout = result.current.layout
    expect(layout.columns).toHaveLength(2)
    expect(findTab(layout, ACTIVITY)?.columnIndex).toBe(1)
    expect(slotOf(layout, INBOX).tabs.map((t) => t.instanceId)).toEqual([INBOX])
    expect(save).toHaveBeenLastCalledWith(layout)
  })

  it('resetAllSizes clears every column size', async () => {
    const { result, save } = setup()
    await run(() => result.current.resizeColumnsLive({ [TASKS]: { unit: 'px', value: 320 } }))
    await run(() => result.current.resetAllSizes())
    expect(result.current.layout.columns.every((c) => c.sizeOverride === undefined)).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('dropPanel moves a tab into another group', async () => {
    const { result, save } = setup()
    await run(() =>
      result.current.dropPanel(
        { type: 'tab', instanceId: ACTIVITY },
        { type: 'strip', slotId: TASKS, index: 1 }
      )
    )
    expect(slotOf(result.current.layout, TASKS).tabs.map((t) => t.instanceId)).toEqual([
      TASKS,
      ACTIVITY
    ])
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('addInstance adds a panel with its settings and returns its id', async () => {
    const { result, save } = setup()
    let id = ''
    await run(() => {
      id = result.current.addInstance('web', { type: 'column' }, { url: 'file:///page.html' })
    })
    expect(id).toMatch(/^web:/)
    expect(result.current.layout.instances[id]).toMatchObject({
      kind: 'web',
      settings: { url: 'file:///page.html' }
    })
    expect(findTab(result.current.layout, id)?.columnIndex).toBe(2)
    expect(slotOf(result.current.layout, id).activeInstanceId).toBe(id)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('updateInstanceSettings patches one panel', async () => {
    const { result, save } = setup()
    let id = ''
    await run(() => {
      id = result.current.addInstance('web', { type: 'tab', slotId: TASKS })
    })
    await run(() => result.current.updateInstanceSettings(id, { url: 'https://example.test/' }))
    expect(result.current.layout.instances[id].settings).toEqual({ url: 'https://example.test/' })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('each committed edit bumps the rev by one', async () => {
    const { result, save } = setup()
    await run(() => result.current.renameTab(INBOX, 'A'))
    await run(() => result.current.renameTab(INBOX, 'B'))
    await run(() => result.current.closeTab(ACTIVITY))
    expect(save.mock.calls.map(([l]) => l.rev)).toEqual([1, 2, 3])
    expect(result.current.layout.rev).toBe(3)
  })
})

describe('useViewLayout: live drags', () => {
  it('resizeColumnsLive re-renders without saving; commitSizes saves the result once', async () => {
    const { result, save } = setup()
    await run(() => result.current.resizeColumnsLive({ [TASKS]: { unit: 'px', value: 300 } }))
    await run(() => result.current.resizeColumnsLive({ [TASKS]: { unit: 'px', value: 340 } }))
    expect(result.current.layout.columns[0].sizeOverride).toEqual({ unit: 'px', value: 340 })
    expect(save).not.toHaveBeenCalled()

    await run(() => result.current.commitSizes())
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0].columns[0].sizeOverride).toEqual({ unit: 'px', value: 340 })
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })

  it('resizeSlots saves only when the drag ends (persist)', async () => {
    const { result, save } = setup()
    await run(() => result.current.resizeSlots(INBOX, { [INBOX]: 2, [ACTIVITY]: 1 }, false))
    expect(slotOf(result.current.layout, INBOX).weight).toBe(2)
    expect(save).not.toHaveBeenCalled()

    await run(() => result.current.resizeSlots(INBOX, { [INBOX]: 3, [ACTIVITY]: 1 }, true))
    expect(slotOf(result.current.layout, INBOX).weight).toBe(3)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenLastCalledWith(result.current.layout)
  })
})

describe('useViewLayout: no-ops leave the layout and save alone', () => {
  it.each<[string, (api: ReturnType<typeof useViewLayout>) => void]>([
    ['activateTab of an unknown panel', (api) => api.activateTab('nope')],
    ['closeTab of an unknown panel', (api) => api.closeTab('nope')],
    ['hideTab of an unknown panel', (api) => api.hideTab('nope')],
    ['renameTab of an unknown panel', (api) => api.renameTab('nope', 'X')],
    ['splitTab of the only tab of its group', (api) => api.splitTab(TASKS, 'right')],
    ['splitTab of an unknown panel', (api) => api.splitTab('nope', 'right')],
    ['updateInstanceSettings of an unknown panel', (api) => api.updateInstanceSettings('nope', {})],
    [
      'dropPanel of a group onto itself',
      (api) =>
        api.dropPanel({ type: 'group', slotId: TASKS }, { type: 'strip', slotId: TASKS, index: 0 })
    ]
  ])('%s', async (_, op) => {
    const { result, save } = setup()
    const before = result.current.layout
    await run(() => op(result.current))
    expect(result.current.layout).toBe(before)
    expect(save).not.toHaveBeenCalled()
  })
})
