/**
 * The Tasks panel's Map: dot states, the radial tree around You, where questions travel,
 * and one zone per group.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/tasks/src/client/view-board/mapLayout.test.ts
 */
import { describe, expect, it } from 'vitest'
import { layoutRadial, layoutZones, mapLabel, mapNodeState, questionFlows, YOU } from './mapLayout'

describe('mapNodeState', () => {
  it('a question first, then a working agent, then the task', () => {
    const base = { openAsks: 0, running: false, done: false, blocked: false }
    expect(mapNodeState({ ...base, openAsks: 2, running: true })).toBe('waiting')
    expect(mapNodeState({ ...base, running: true, done: true })).toBe('running')
    expect(mapNodeState({ ...base, done: true, blocked: true })).toBe('done')
    expect(mapNodeState({ ...base, blocked: true })).toBe('blocked')
    expect(mapNodeState(base)).toBe('idle')
  })

  it('labels are cut with an ellipsis', () => {
    expect(mapLabel('Short', 10)).toBe('Short')
    expect(mapLabel('A rather long title', 8)).toBe('A rathe…')
  })
})

describe('layoutRadial', () => {
  // o1 controls a and o2; o2 controls b; d is free.
  const controllerOf = new Map([
    ['a', 'o1'],
    ['o2', 'o1'],
    ['b', 'o2']
  ])
  const isOrch = (id: string): boolean => id === 'o1' || id === 'o2'

  it('links every task to whoever controls it, the rest to You', () => {
    const layout = layoutRadial(['d', 'a', 'b', 'o1', 'o2'], controllerOf, isOrch)
    const at = new Map(layout.nodes.map((n) => [n.id, n]))
    expect(at.get('o1')).toMatchObject({ parent: YOU, depth: 1 })
    expect(at.get('d')).toMatchObject({ parent: YOU, depth: 1 })
    expect(at.get('a')).toMatchObject({ parent: 'o1', depth: 2 })
    expect(at.get('o2')).toMatchObject({ parent: 'o1', depth: 2 })
    expect(at.get('b')).toMatchObject({ parent: 'o2', depth: 3 })
    expect(layout.you).toEqual({ x: 0, y: 0 })
    // Deeper is further out.
    const dist = (id: string): number => Math.hypot(at.get(id)!.x / 1.38, at.get(id)!.y)
    expect(dist('a')).toBeGreaterThan(dist('o1'))
    expect(dist('b')).toBeGreaterThan(dist('a'))
    // The box holds every dot.
    for (const n of layout.nodes) {
      expect(n.x).toBeGreaterThan(layout.box.x)
      expect(n.x).toBeLessThan(layout.box.x + layout.box.width)
      expect(n.y).toBeGreaterThan(layout.box.y)
      expect(n.y).toBeLessThan(layout.box.y + layout.box.height)
    }
  })

  it('a small map keeps a panel-sized frame around You', () => {
    const { box } = layoutRadial(['d'], controllerOf, isOrch)
    expect(box.width).toBeGreaterThanOrEqual(1000)
    expect(box.height).toBeGreaterThanOrEqual(700)
    expect(box.x).toBeLessThan(0)
    expect(box.x + box.width).toBeGreaterThan(0)
  })

  it('places the controllers of a shown task even when they are not shown', () => {
    const layout = layoutRadial(['b'], controllerOf, isOrch)
    expect(layout.nodes.map((n) => [n.id, n.parent]).sort()).toEqual([
      ['b', 'o2'],
      ['o1', YOU],
      ['o2', 'o1']
    ])
  })

  it('orchestrators come first among siblings; dots never overlap on a crowded ring', () => {
    const many = Array.from({ length: 60 }, (_, i) => `t${i}`)
    const layout = layoutRadial([...many, 'o1', 'a'], controllerOf, isOrch)
    const ring = layout.nodes.filter((n) => n.depth === 1)
    expect(ring[0].id).toBe('o1')
    for (let i = 0; i < ring.length; i++)
      for (let j = i + 1; j < ring.length; j++)
        expect(Math.hypot(ring[i].x - ring[j].x, ring[i].y - ring[j].y)).toBeGreaterThan(30)
  })
})

describe('questionFlows', () => {
  const controllerOf = new Map([
    ['b', 'o2'],
    ['o2', 'o1']
  ])
  const layout = layoutRadial(['b', 'o1', 'o2', 'h'], controllerOf, (id) => id.startsWith('o'))

  it('a question for you travels up the chain to You', () => {
    expect(questionFlows(layout, [{ taskId: 'b', holderId: null }])).toEqual([
      { taskId: 'b', path: ['b', 'o2', 'o1', YOU], held: false }
    ])
  })

  it('a held question goes to its holder, or to the controller when the holder is not on the map', () => {
    expect(questionFlows(layout, [{ taskId: 'b', holderId: 'h' }])).toEqual([
      { taskId: 'b', path: ['b', 'h'], held: true }
    ])
    expect(questionFlows(layout, [{ taskId: 'b', holderId: 'elsewhere' }])).toEqual([
      { taskId: 'b', path: ['b', 'o2'], held: true }
    ])
  })

  it('a question of a task not on the map travels nowhere', () => {
    expect(questionFlows(layout, [{ taskId: 'x', holderId: null }])).toEqual([])
  })
})

describe('layoutZones', () => {
  const groups = [
    { id: 'p1', title: 'One', color: '#111111', taskIds: ['a', 'b', 'c'] },
    { id: 'p2', title: 'Two', taskIds: [] },
    { id: 'p3', title: 'Three', taskIds: Array.from({ length: 30 }, (_, i) => `t${i}`) }
  ]

  it('one zone per group; empty ones only when asked', () => {
    expect(layoutZones(groups, false).zones.map((z) => z.id)).toEqual(['p1', 'p3'])
    const { zones, box } = layoutZones(groups, true)
    expect(zones.map((z) => [z.id, z.count])).toEqual([
      ['p1', 3],
      ['p2', 0],
      ['p3', 30]
    ])
    expect(zones[0].color).toBe('#111111')
    for (const z of zones) {
      expect(z.x + z.width).toBeLessThanOrEqual(box.width)
      expect(z.y + z.height).toBeLessThanOrEqual(box.height)
      for (const n of z.nodes) {
        expect(n.x).toBeGreaterThan(z.x)
        expect(n.x).toBeLessThan(z.x + z.width)
        expect(n.y).toBeGreaterThan(z.y)
        expect(n.y).toBeLessThan(z.y + z.height)
      }
    }
  })

  it('a zone grows to fit its dots', () => {
    const { zones } = layoutZones(groups, true)
    const small = zones.find((z) => z.id === 'p1')!
    const big = zones.find((z) => z.id === 'p3')!
    expect(big.height).toBeGreaterThanOrEqual(small.height)
    const ys = new Set(big.nodes.map((n) => n.y))
    expect(ys.size).toBeGreaterThan(1)
  })

  it('nothing to show: no zones', () => {
    expect(layoutZones([], true).zones).toEqual([])
  })
})
