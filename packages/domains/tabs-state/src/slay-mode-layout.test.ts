/** Slay Mode's panels as a layout: switched on and off, checked when read. */
import { describe, expect, it } from 'vitest'
import {
  findTab,
  joinTab,
  mergeInto,
  resizeColumns,
  type TaskLayout
} from '@slayzone/task-contracts'
import {
  DEFAULT_SLAY_MODE_LAYOUT,
  hideSlayModePanel,
  parseSlayModeLayout,
  showSlayModePanel,
  slayModeInstanceId,
  slayModePanelsOnScreen,
  slayModeSpotlightLayout,
  toggleSlayModePanel
} from './slay-mode-layout'
import { panelColumns } from './slay-mode-layout.testing'

const id = slayModeInstanceId

/** The default layout with the queue stacked as a tab in the task's group, shown. */
function queueOverTask(): TaskLayout {
  const taskSlot = DEFAULT_SLAY_MODE_LAYOUT.columns.find((c) => c.id === id('task'))!.slots[0].id
  return mergeInto(DEFAULT_SLAY_MODE_LAYOUT, id('queue'), taskSlot)
}

describe('Slay Mode layout', () => {
  it('starts with the queue, the task and the agent; the task takes the room left', () => {
    expect(slayModePanelsOnScreen(DEFAULT_SLAY_MODE_LAYOUT)).toEqual(['queue', 'task', 'agent'])
    const sizes = Object.fromEntries(DEFAULT_SLAY_MODE_LAYOUT.columns.map((c) => [c.id, c.size]))
    expect(sizes[id('task')]).toMatchObject({ unit: 'fr', value: 1 })
    expect(sizes[id('queue')]).toMatchObject({ unit: 'px', value: 300 })
    expect(sizes[id('agent')]).toMatchObject({ unit: 'px', value: 480 })
    expect(sizes[id('timeline')]).toMatchObject({ unit: 'px', value: 420 })
  })

  it('switches a panel off and on in place, never the last one shown off', () => {
    const noQueue = toggleSlayModePanel(DEFAULT_SLAY_MODE_LAYOUT, 'queue')
    expect(slayModePanelsOnScreen(noQueue)).toEqual(['task', 'agent'])
    const back = toggleSlayModePanel(noQueue, 'queue')
    expect(slayModePanelsOnScreen(back)).toEqual(['queue', 'task', 'agent'])
    expect(panelColumns(back).map(([p]) => p)).toEqual([
      'queue',
      'task',
      'agent',
      'timeline',
      'history'
    ])

    const alone = toggleSlayModePanel(toggleSlayModePanel(back, 'queue'), 'agent')
    expect(slayModePanelsOnScreen(alone)).toEqual(['task'])
    expect(toggleSlayModePanel(alone, 'task')).toBe(alone)
    expect(hideSlayModePanel(alone, 'task')).toBe(alone)
  })

  it('a panel switched off and on again keeps its dragged width', () => {
    const dragged = resizeColumns(DEFAULT_SLAY_MODE_LAYOUT, {
      [id('agent')]: { unit: 'px', value: 560 }
    })
    const width = (l: TaskLayout) => l.columns.find((c) => c.id === id('agent'))!.sizeOverride
    const off = toggleSlayModePanel(dragged, 'agent')
    expect(width(off)).toEqual({ unit: 'px', value: 560 })
    expect(width(toggleSlayModePanel(off, 'agent'))).toEqual({ unit: 'px', value: 560 })
    expect(width(showSlayModePanel(off, 'agent'))).toEqual({ unit: 'px', value: 560 })
    expect(width(parseSlayModeLayout(JSON.parse(JSON.stringify(off)))!)).toEqual({
      unit: 'px',
      value: 560
    })
  })

  it('a panel stacked behind another comes to the front, then goes off', () => {
    const stacked = queueOverTask()
    // Merged in: the queue is its group's shown tab, the task behind it.
    expect(slayModePanelsOnScreen(stacked)).toEqual(['queue', 'agent'])
    const front = toggleSlayModePanel(stacked, 'task')
    expect(slayModePanelsOnScreen(front)).toEqual(['task', 'agent'])
    const off = toggleSlayModePanel(front, 'task')
    // Hidden in its group: the queue shows again, the task stays where it was.
    expect(slayModePanelsOnScreen(off)).toEqual(['queue', 'agent'])
    expect(findTab(off, id('task'))).toEqual(findTab(front, id('task')))
  })

  it('shows a panel, the same layout back when it is on screen', () => {
    expect(showSlayModePanel(DEFAULT_SLAY_MODE_LAYOUT, 'queue')).toBe(DEFAULT_SLAY_MODE_LAYOUT)
    const shown = showSlayModePanel(DEFAULT_SLAY_MODE_LAYOUT, 'timeline')
    expect(slayModePanelsOnScreen(shown)).toEqual(['queue', 'task', 'agent', 'timeline'])
    expect(slayModePanelsOnScreen(showSlayModePanel(queueOverTask(), 'task'))).toEqual([
      'task',
      'agent'
    ])
  })

  it('a split shows both its panels', () => {
    const split = joinTab(queueOverTask(), id('task'), id('queue'))
    expect(slayModePanelsOnScreen(split)).toEqual(['queue', 'task', 'agent'])
  })

  it('spotlight: the task alone, filling the row; the stored layout untouched', () => {
    const before = structuredClone(DEFAULT_SLAY_MODE_LAYOUT)
    const lit = slayModeSpotlightLayout(DEFAULT_SLAY_MODE_LAYOUT)
    expect(DEFAULT_SLAY_MODE_LAYOUT).toEqual(before)
    expect(slayModePanelsOnScreen(lit)).toEqual(['task'])
    // Every panel still in it, hidden in place: none unmounts.
    expect(panelColumns(lit).map(([p]) => p)).toEqual(panelColumns(before).map(([p]) => p))
    const column = lit.columns.find((c) => c.id === id('task'))!
    expect(column.size).toMatchObject({ unit: 'fr', value: 1 })
  })

  it('spotlight: the task out of a stack, a split, a hidden group and a dragged width', () => {
    const stacked = queueOverTask()
    expect(slayModePanelsOnScreen(slayModeSpotlightLayout(stacked))).toEqual(['task'])
    const split = joinTab(stacked, id('task'), id('queue'))
    expect(slayModePanelsOnScreen(slayModeSpotlightLayout(split))).toEqual(['task'])
    // The task switched off (T): the spotlight shows it anyway.
    const off = toggleSlayModePanel(DEFAULT_SLAY_MODE_LAYOUT, 'task')
    expect(slayModePanelsOnScreen(slayModeSpotlightLayout(off))).toEqual(['task'])
    // Stacked into the queue's fixed-width column, dragged: it still fills the row.
    const dragged: TaskLayout = {
      ...stacked,
      columns: stacked.columns.map((c) =>
        findTab({ ...stacked, columns: [c] }, id('task'))
          ? { ...c, size: { unit: 'px', value: 300 }, sizeOverride: { unit: 'px', value: 260 } }
          : c
      )
    }
    const column = slayModeSpotlightLayout(dragged).columns.find((c) =>
      c.slots.some((s) => s.tabs.some((t) => t.instanceId === id('task')))
    )!
    expect(column.size).toMatchObject({ unit: 'fr', value: 1 })
    expect(column.sizeOverride).toBeUndefined()
  })

  it('read back as stored, dragged sizes and tabs kept', () => {
    const stored = JSON.parse(JSON.stringify(queueOverTask())) as unknown
    expect(parseSlayModeLayout(stored)).toEqual(queueOverTask())
    expect(parseSlayModeLayout('not a layout')).toBeNull()
  })

  it('read back: anything else out, a missing panel back hidden, never none shown', () => {
    const { instances, columns, ...rest } = DEFAULT_SLAY_MODE_LAYOUT
    const { [id('agent')]: _agent, ...others } = instances
    const raw = {
      ...rest,
      instances: {
        ...others,
        'web:1': { id: 'web:1', kind: 'web', settings: {} },
        // A Slay Mode id holding another kind is not that panel.
        [id('queue')]: { id: id('queue'), kind: 'inbox', settings: {} }
      },
      columns: [
        ...columns.filter((c) => c.id !== id('agent') && c.id !== id('queue')),
        {
          id: 'web',
          size: { unit: 'fr', value: 1 },
          slots: [
            { id: 'web', weight: 1, activeInstanceId: 'web:1', tabs: [{ instanceId: 'web:1' }] }
          ]
        }
      ]
    }
    const layout = parseSlayModeLayout(raw)!
    expect(Object.keys(layout.instances).sort()).toEqual(
      [id('agent'), id('history'), id('queue'), id('task'), id('timeline')].sort()
    )
    expect(panelColumns(layout)).toEqual([
      ['task', 'shown'],
      ['timeline', 'hidden'],
      ['history', 'hidden'],
      ['queue', 'hidden'],
      ['agent', 'hidden']
    ])

    const noneShown = parseSlayModeLayout({
      ...rest,
      instances,
      columns: columns.map((c) => ({ ...c, slots: c.slots.map((s) => ({ ...s, hidden: true })) }))
    })!
    expect(slayModePanelsOnScreen(noneShown)).toEqual(['task'])
  })
})
