import { describe, expect, test } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { placeArrivals, placeSectionArrivals, trackArrivals } from './section-arrivals'
import type { TaskSection } from './task-lists'

const task = (id: string): Task => ({ id }) as Task
const section = (key: string, ...ids: string[]): TaskSection => ({
  key,
  kind: 'agent',
  label: key,
  tasks: ids.map(task)
})
const ids = (ts: readonly Task[]) => ts.map((t) => t.id)

describe('trackArrivals', () => {
  test('first sight of a block: everything already there, nothing arrived', () => {
    const r = trackArrivals(undefined, [section('running', 'a', 'b')], 100)
    expect(r.next).toEqual({ running: { a: 0, b: 0 } })
    expect(r.arrived).toEqual([])
    expect(r.changed).toBe(true)
  })

  test('a task new to a section arrives now; one that left is forgotten', () => {
    const prev = { running: { a: 0, b: 0 }, idle: { c: 0 } }
    const r = trackArrivals(prev, [section('running', 'a', 'c'), section('idle', 'd')], 100)
    expect(r.next).toEqual({ running: { a: 0, c: 100 }, idle: { d: 100 } })
    expect(r.arrived).toEqual([
      { sectionKey: 'running', taskId: 'c' },
      { sectionKey: 'idle', taskId: 'd' }
    ])
  })

  test('an arrival keeps its time while it stays', () => {
    const prev = { running: { a: 0, c: 50 } }
    const r = trackArrivals(prev, [section('running', 'c', 'a')], 100)
    expect(r.next).toEqual(prev)
    expect(r.arrived).toEqual([])
    expect(r.changed).toBe(false)
  })

  test('a section emptied is dropped', () => {
    const r = trackArrivals({ running: { a: 0 } }, [], 100)
    expect(r.next).toEqual({})
    expect(r.changed).toBe(true)
  })
})

describe('placeArrivals', () => {
  const tasks = [task('x'), task('new1'), task('y'), task('new2')]
  const stamps = { x: 0, y: 0, new1: 10, new2: 20 }

  test('top: arrivals newest first, above the manual order', () => {
    expect(ids(placeArrivals(tasks, stamps, 'top'))).toEqual(['new2', 'new1', 'x', 'y'])
  })

  test('bottom: arrivals below the manual order, newest last', () => {
    expect(ids(placeArrivals(tasks, stamps, 'bottom'))).toEqual(['x', 'y', 'new1', 'new2'])
  })

  test('in place: the manual order as it is', () => {
    expect(ids(placeArrivals(tasks, stamps, 'in-place'))).toEqual(['x', 'new1', 'y', 'new2'])
  })

  test('not yet tracked in a tracked block: just arrived (newest)', () => {
    expect(ids(placeArrivals(tasks, { x: 0, y: 0, new1: 10 }, 'top'))).toEqual([
      'new2',
      'new1',
      'x',
      'y'
    ])
  })

  test('an untracked block: everything in the manual order', () => {
    expect(ids(placeArrivals(tasks, undefined, 'top'))).toEqual(['x', 'new1', 'y', 'new2'])
  })
})

describe('placeSectionArrivals', () => {
  test('places every section but the waiting ones and pinned (ordered elsewhere)', () => {
    const sections = [
      section('__pinned__', 'p1', 'p2'),
      section('needs-you', 'n1', 'n2'),
      section('running', 'r1', 'r2')
    ]
    const arrivals = {
      __pinned__: { p1: 0, p2: 5 },
      'needs-you': { n1: 0, n2: 5 },
      running: { r1: 0, r2: 5 }
    }
    expect(
      placeSectionArrivals(sections, arrivals, 'top').map((s) => [s.key, ids(s.tasks)])
    ).toEqual([
      ['__pinned__', ['p1', 'p2']],
      ['needs-you', ['n1', 'n2']],
      ['running', ['r2', 'r1']]
    ])
  })
})
