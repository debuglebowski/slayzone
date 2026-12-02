import { beforeEach, describe, expect, it } from 'vitest'
import {
  __resetTaskPaneEventsForTest,
  HELD_EVENT_TTL_MS,
  holdTaskPaneEvent,
  isTaskPaneLive,
  markTaskPaneLive,
  opensArtifactPanel,
  receiveTaskPaneEvents,
  sendTaskPaneEvent,
  takeTaskPaneEvents,
  type TaskPaneEvent
} from './taskPaneEvents'

describe('task pane held events', () => {
  beforeEach(() => __resetTaskPaneEventsForTest())

  it('liveness is ref-counted and the unmark is idempotent', () => {
    const a = markTaskPaneLive('t')
    const b = markTaskPaneLive('t')
    a()
    a()
    expect(isTaskPaneLive('t')).toBe(true)
    b()
    expect(isTaskPaneLive('t')).toBe(false)
  })

  it('takes held events of the asked kinds in arrival order, keeps the rest', () => {
    holdTaskPaneEvent({ kind: 'browser-ensure-panel-open', payload: { taskId: 't' } }, 0)
    holdTaskPaneEvent({ kind: 'respawn-suggested', payload: { taskId: 't' } }, 1)
    holdTaskPaneEvent({ kind: 'browser-create-tab', payload: { taskId: 't', tabId: 'x' } }, 2)
    holdTaskPaneEvent({ kind: 'open-artifact', payload: { taskId: 'u', artifactId: 'a' } }, 3)

    const page = takeTaskPaneEvents('t', ['browser-ensure-panel-open', 'browser-create-tab'], 10)
    expect(page.map((e) => e.kind)).toEqual(['browser-ensure-panel-open', 'browser-create-tab'])
    expect(takeTaskPaneEvents('t', ['browser-create-tab'], 10)).toEqual([])
    expect(takeTaskPaneEvents('t', ['respawn-suggested'], 10).map((e) => e.kind)).toEqual([
      'respawn-suggested'
    ])
    expect(takeTaskPaneEvents('u', ['open-artifact'], 10)).toHaveLength(1)
  })

  it('drops expired events (their tab never mounted)', () => {
    holdTaskPaneEvent({ kind: 'open-artifact', payload: { taskId: 't', artifactId: 'a' } }, 0)
    expect(takeTaskPaneEvents('t', ['open-artifact'], HELD_EVENT_TTL_MS + 1)).toEqual([])
  })

  it('an event sent in this window reaches the live page, else waits for it', () => {
    const open: TaskPaneEvent = {
      kind: 'open-file',
      payload: { taskId: 't', filePath: '/repo/a.ts', options: { position: { line: 3 } } }
    }
    // Nobody receives yet (the tab is opening): held for its page.
    sendTaskPaneEvent(open, 0)
    expect(takeTaskPaneEvents('t', ['open-file'], 1)).toEqual([open])

    const got: TaskPaneEvent[] = []
    const stop = receiveTaskPaneEvents('t', (e) => got.push(e))
    const url: TaskPaneEvent = { kind: 'open-url', payload: { taskId: 't', url: 'https://x.dev' } }
    sendTaskPaneEvent(url, 2)
    sendTaskPaneEvent({ kind: 'open-url', payload: { taskId: 'u', url: 'https://y.dev' } }, 2)
    expect(got).toEqual([url])
    expect(takeTaskPaneEvents('t', ['open-url'], 3)).toEqual([])
    stop()
    sendTaskPaneEvent(url, 4)
    expect(got).toHaveLength(1)
    expect(takeTaskPaneEvents('t', ['open-url'], 5)).toEqual([url])
  })
})

describe('opensArtifactPanel', () => {
  it("opens anything but a chat agent's default open; that one per the user's setting", () => {
    const plain = { taskId: 't', artifactId: 'a' }
    const chat = { ...plain, fromChatAgent: true }
    expect(opensArtifactPanel(plain, false)).toBe(true)
    expect(opensArtifactPanel(plain, true)).toBe(true)
    expect(opensArtifactPanel(chat, false)).toBe(false)
    expect(opensArtifactPanel(chat, true)).toBe(true)
  })
})
