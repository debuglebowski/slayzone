/** SuperSlay's panels as a layout: switched on and off, checked when read. */
import { describe, expect, it } from 'vitest'
import { findTab, joinTab, mergeInto, type TaskLayout } from '@slayzone/task-contracts'
import {
  DEFAULT_SUPERSLAY_LAYOUT,
  hideSuperSlayPanel,
  parseSuperSlayLayout,
  superSlayInstanceId,
  superSlayPanelsOnScreen,
  toggleSuperSlayPanel
} from './superslay-layout'
import { panelColumns } from './superslay-layout.testing'

const id = superSlayInstanceId

/** The default layout with the queue stacked as a tab in the task's group, shown. */
function queueOverTask(): TaskLayout {
  const taskSlot = DEFAULT_SUPERSLAY_LAYOUT.columns.find((c) => c.id === id('task'))!.slots[0].id
  return mergeInto(DEFAULT_SUPERSLAY_LAYOUT, id('queue'), taskSlot)
}

describe('SuperSlay layout', () => {
  it('starts with the queue, the task and the agent; the task takes the room left', () => {
    expect(superSlayPanelsOnScreen(DEFAULT_SUPERSLAY_LAYOUT)).toEqual(['queue', 'task', 'agent'])
    const sizes = Object.fromEntries(DEFAULT_SUPERSLAY_LAYOUT.columns.map((c) => [c.id, c.size]))
    expect(sizes[id('task')]).toMatchObject({ unit: 'fr', value: 1 })
    expect(sizes[id('queue')]).toMatchObject({ unit: 'px', value: 300 })
    expect(sizes[id('agent')]).toMatchObject({ unit: 'px', value: 480 })
    expect(sizes[id('timeline')]).toMatchObject({ unit: 'px', value: 420 })
  })

  it('switches a panel off and on in place, never the last one shown off', () => {
    const noQueue = toggleSuperSlayPanel(DEFAULT_SUPERSLAY_LAYOUT, 'queue')
    expect(superSlayPanelsOnScreen(noQueue)).toEqual(['task', 'agent'])
    const back = toggleSuperSlayPanel(noQueue, 'queue')
    expect(superSlayPanelsOnScreen(back)).toEqual(['queue', 'task', 'agent'])
    expect(panelColumns(back).map(([p]) => p)).toEqual([
      'queue',
      'task',
      'agent',
      'timeline',
      'history'
    ])

    const alone = toggleSuperSlayPanel(toggleSuperSlayPanel(back, 'queue'), 'agent')
    expect(superSlayPanelsOnScreen(alone)).toEqual(['task'])
    expect(toggleSuperSlayPanel(alone, 'task')).toBe(alone)
    expect(hideSuperSlayPanel(alone, 'task')).toBe(alone)
  })

  it('a panel stacked behind another comes to the front, then goes off', () => {
    const stacked = queueOverTask()
    // Merged in: the queue is its group's shown tab, the task behind it.
    expect(superSlayPanelsOnScreen(stacked)).toEqual(['queue', 'agent'])
    const front = toggleSuperSlayPanel(stacked, 'task')
    expect(superSlayPanelsOnScreen(front)).toEqual(['task', 'agent'])
    const off = toggleSuperSlayPanel(front, 'task')
    // Hidden in its group: the queue shows again, the task stays where it was.
    expect(superSlayPanelsOnScreen(off)).toEqual(['queue', 'agent'])
    expect(findTab(off, id('task'))).toEqual(findTab(front, id('task')))
  })

  it('a split shows both its panels', () => {
    const split = joinTab(queueOverTask(), id('task'), id('queue'))
    expect(superSlayPanelsOnScreen(split)).toEqual(['queue', 'task', 'agent'])
  })

  it('read back as stored, dragged sizes and tabs kept', () => {
    const stored = JSON.parse(JSON.stringify(queueOverTask())) as unknown
    expect(parseSuperSlayLayout(stored)).toEqual(queueOverTask())
    expect(parseSuperSlayLayout('not a layout')).toBeNull()
  })

  it('read back: anything else out, a missing panel back hidden, never none shown', () => {
    const { instances, columns, ...rest } = DEFAULT_SUPERSLAY_LAYOUT
    const { [id('agent')]: _agent, ...others } = instances
    const raw = {
      ...rest,
      instances: {
        ...others,
        'web:1': { id: 'web:1', kind: 'web', settings: {} },
        // A SuperSlay id holding another kind is not that panel.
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
    const layout = parseSuperSlayLayout(raw)!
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

    const noneShown = parseSuperSlayLayout({
      ...rest,
      instances,
      columns: columns.map((c) => ({ ...c, slots: c.slots.map((s) => ({ ...s, hidden: true })) }))
    })!
    expect(superSlayPanelsOnScreen(noneShown)).toEqual(['task'])
  })
})
