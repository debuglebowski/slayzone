import { describe, expect, it, vi } from 'vitest'
import { createSlayModePageBridge } from './slayModePage'

describe('createSlayModePageBridge', () => {
  it('runs a registered action; nothing registered: false', async () => {
    const page = createSlayModePageBridge()
    const ack = vi.fn()
    expect(page.run('back-to-todo')).toBe(false)
    page.bridge.register('back-to-todo', ack)
    expect(await page.run('back-to-todo')).toBeNull()
    expect(ack).toHaveBeenCalledOnce()
  })

  it('hands back what the action changed, once it landed', async () => {
    const page = createSlayModePageBridge()
    const change = {
      kind: 'back-to-todo' as const,
      taskId: 't',
      before: { status: 'in_progress' },
      after: { status: 'todo' }
    }
    page.bridge.register('back-to-todo', async () => change)
    expect(await page.run('back-to-todo')).toBe(change)
  })

  it('tells the header which actions the page offers, as they come and go', () => {
    const page = createSlayModePageBridge()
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
    const page = createSlayModePageBridge()
    page.bridge.register('back-to-todo', () => undefined)
    expect(page.available()).toBe(page.available())
  })

  it("a stale undo leaves the newer registration's action in place", () => {
    const page = createSlayModePageBridge()
    const older = page.bridge.register('back-to-todo', () => undefined)
    const newer = vi.fn()
    page.bridge.register('back-to-todo', newer)
    older()
    expect(page.available().has('back-to-todo')).toBe(true)
    page.run('back-to-todo')
    expect(newer).toHaveBeenCalledOnce()
  })

  it('tells Slay Mode the width the page reads best at; none told: null', () => {
    const page = createSlayModePageBridge()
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
