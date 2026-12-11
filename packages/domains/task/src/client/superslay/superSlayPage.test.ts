import { describe, expect, it, vi } from 'vitest'
import { createSuperSlayPageBridge } from './superSlayPage'

describe('createSuperSlayPageBridge', () => {
  it('runs a registered action; nothing registered: false', async () => {
    const page = createSuperSlayPageBridge()
    const ack = vi.fn()
    expect(page.run('acknowledge')).toBe(false)
    page.bridge.register('acknowledge', ack)
    expect(await page.run('acknowledge')).toBeNull()
    expect(ack).toHaveBeenCalledOnce()
  })

  it('hands back what the action changed, once it landed', async () => {
    const page = createSuperSlayPageBridge()
    const change = {
      kind: 'acknowledge' as const,
      taskId: 't',
      before: { acknowledged: false },
      after: { acknowledged: true }
    }
    page.bridge.register('acknowledge', async () => change)
    expect(await page.run('acknowledge')).toBe(change)
  })

  it('tells the header which actions the page offers, as they come and go', () => {
    const page = createSuperSlayPageBridge()
    const listener = vi.fn()
    page.subscribe(listener)
    expect(page.available().size).toBe(0)

    const undo = page.bridge.register('snooze', () => undefined)
    expect(listener).toHaveBeenCalledTimes(1)
    expect([...page.available()]).toEqual(['snooze'])

    undo()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(page.available().size).toBe(0)
  })

  it('keeps the same snapshot while nothing changes', () => {
    const page = createSuperSlayPageBridge()
    page.bridge.register('acknowledge', () => undefined)
    expect(page.available()).toBe(page.available())
  })

  it("a stale undo leaves the newer registration's action in place", () => {
    const page = createSuperSlayPageBridge()
    const older = page.bridge.register('acknowledge', () => undefined)
    const newer = vi.fn()
    page.bridge.register('acknowledge', newer)
    older()
    expect(page.available().has('acknowledge')).toBe(true)
    page.run('acknowledge')
    expect(newer).toHaveBeenCalledOnce()
  })

  it('tells SuperSlay the width the page reads best at; none told: null', () => {
    const page = createSuperSlayPageBridge()
    const listener = vi.fn()
    page.subscribe(listener)
    expect(page.width()).toBeNull()

    const older = page.bridge.showWidth(1336)
    expect(page.width()).toBe(1336)
    expect(listener).toHaveBeenCalledTimes(1)
    const newer = page.bridge.showWidth(880)
    // A stale undo leaves the newer width.
    older()
    expect(page.width()).toBe(880)
    newer()
    expect(page.width()).toBeNull()
  })
})
