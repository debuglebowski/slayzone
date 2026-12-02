import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  HTML_PREVIEW_SIZE_MESSAGE_TYPE,
  buildHtmlPreviewSizeReporterScript,
  parseHtmlPreviewSizeMessage
} from './html-preview-size'

type Listener = () => void

/** A sandboxed preview frame's window + document, laid out by hand. */
function makeFrame() {
  const postMessage = vi.fn()
  const listeners: Record<string, Listener[]> = {}
  const observers: Listener[] = []
  const layout = {
    scrollWidth: 600,
    clientWidth: 600,
    scrollHeight: 360,
    clientHeight: 360,
    height: 120
  }
  const documentElement = {
    get scrollWidth() {
      return layout.scrollWidth
    },
    get clientWidth() {
      return layout.clientWidth
    },
    get scrollHeight() {
      return layout.scrollHeight
    },
    get clientHeight() {
      return layout.clientHeight
    },
    getBoundingClientRect: () => ({ height: layout.height })
  }
  const document = { documentElement, body: {}, readyState: 'interactive' }
  const window: Record<string, unknown> = {
    parent: { postMessage },
    addEventListener: (type: string, fn: Listener) => {
      ;(listeners[type] ??= []).push(fn)
    }
  }
  class ResizeObserver {
    constructor(cb: Listener) {
      observers.push(cb)
    }
    observe() {}
  }
  const run = (): unknown =>
    runInNewContext(buildHtmlPreviewSizeReporterScript(), {
      window,
      document,
      ResizeObserver,
      Math
    })
  const resize = () => {
    for (const cb of observers) cb()
  }
  const load = () => {
    document.readyState = 'complete'
    for (const fn of listeners.load ?? []) fn()
  }
  const sent = () => postMessage.mock.calls.map(([data]) => data)
  return { layout, run, resize, load, sent, postMessage }
}

describe('HTML preview size reporter script', () => {
  it('reports the content size (not the viewport) to the embedding page', () => {
    const f = makeFrame()
    expect(f.run()).toBe('installed')
    expect(f.sent()).toEqual([
      {
        type: HTML_PREVIEW_SIZE_MESSAGE_TYPE,
        width: 600,
        height: 120,
        viewportWidth: 600,
        complete: false
      }
    ])
    expect(f.postMessage.mock.calls[0][1]).toBe('*')
  })

  it('reports the scroll height when the content overflows the viewport', () => {
    const f = makeFrame()
    f.layout.scrollHeight = 900
    f.layout.height = 360
    f.run()
    expect(f.sent()[0]).toMatchObject({ height: 900 })
  })

  it('reports again on resize and on load, never the same size twice', () => {
    const f = makeFrame()
    f.run()
    f.resize()
    expect(f.sent()).toHaveLength(1)
    f.layout.height = 200
    f.resize()
    expect(f.sent()[1]).toMatchObject({ height: 200, complete: false })
    f.load()
    expect(f.sent()[2]).toMatchObject({ height: 200, complete: true })
    f.resize()
    expect(f.sent()).toHaveLength(3)
  })

  it('is idempotent', () => {
    const f = makeFrame()
    f.run()
    expect(f.run()).toBe('already-installed')
    expect(f.sent()).toHaveLength(1)
  })
})

describe('parseHtmlPreviewSizeMessage', () => {
  const ok = {
    type: HTML_PREVIEW_SIZE_MESSAGE_TYPE,
    width: 600,
    height: 120,
    viewportWidth: 600,
    complete: true
  }

  it('accepts a well-formed message', () => {
    expect(parseHtmlPreviewSizeMessage(ok)).toEqual(ok)
  })

  it('rejects anything else', () => {
    expect(parseHtmlPreviewSizeMessage(null)).toBeNull()
    expect(parseHtmlPreviewSizeMessage({ ...ok, type: 'other' })).toBeNull()
    expect(parseHtmlPreviewSizeMessage({ ...ok, height: -1 })).toBeNull()
    expect(parseHtmlPreviewSizeMessage({ ...ok, width: Number.NaN })).toBeNull()
    expect(parseHtmlPreviewSizeMessage({ ...ok, viewportWidth: '600' })).toBeNull()
    expect(parseHtmlPreviewSizeMessage({ ...ok, complete: 1 })).toBeNull()
  })
})
