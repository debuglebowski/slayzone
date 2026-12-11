import { describe, expect, it, vi } from 'vitest'
import type { Terminal as XTerm } from '@xterm/xterm'
import { resyncViewport, resyncViewportOnRender } from './viewport-resync'

/** A clamping scrollable, as xterm's: the asked-for top kept raw, the shown one clamped. */
function scrollable(height: number, scrollHeight: number, asked: number) {
  const state = { height, scrollHeight, rawScrollTop: asked, scrollTop: 0 }
  const clamp = (): void => {
    state.scrollTop = Math.max(0, Math.min(state.rawScrollTop, state.scrollHeight - state.height))
  }
  clamp()
  return {
    state,
    getScrollDimensions: () => ({ ...state }),
    setScrollDimensions: vi.fn((d: { height: number; scrollHeight: number }) => {
      state.height = d.height
      state.scrollHeight = d.scrollHeight
      // Like xterm's (`useRawScrollPositions: false`): from the clamped top, not the ask.
      state.rawScrollTop = state.scrollTop
      clamp()
    }),
    setScrollPosition: vi.fn((p: { scrollTop: number }) => {
      state.rawScrollTop = p.scrollTop
      clamp()
    })
  }
}

/** A terminal of `lines` lines whose renderer is `rows` rows of 15 px. */
function terminal(lines: number, rows: number, s: ReturnType<typeof scrollable> | null) {
  let onRender: (() => void) | null = null
  const core = {
    _renderService: {
      dimensions: { css: { canvas: { height: rows * 15 }, cell: { height: 15 } } }
    },
    _viewport: s ? { _scrollableElement: s } : {}
  }
  const term = {
    buffer: { active: { length: lines } },
    onRender: (l: () => void) => {
      onRender = l
      return { dispose: () => (onRender = null) }
    },
    _core: core
  } as unknown as XTerm
  return { term, core, render: () => onRender?.() }
}

describe('resyncViewport', () => {
  it('a range left short by a hidden resize: re-synced, the view back at the end it asked for', () => {
    // 403 lines; the range still sized for 68 rows, the renderer has 65: asked for
    // line 338 (the end), clamped at 335.
    const s = scrollable(68 * 15, 403 * 15, 338 * 15)
    expect(s.state.scrollTop).toBe(335 * 15)
    const { term, render } = terminal(403, 65, s)
    resyncViewportOnRender(term)
    render()
    expect(s.state.height).toBe(65 * 15)
    expect(s.state.scrollTop).toBe(338 * 15)
  })

  it('a view not clamped stays where it is', () => {
    const s = scrollable(60 * 15, 403 * 15, 100 * 15)
    resyncViewport(terminal(403, 65, s).term)
    expect(s.state.height).toBe(65 * 15)
    expect(s.state.scrollTop).toBe(100 * 15)
    expect(s.setScrollPosition).not.toHaveBeenCalled()
  })

  it('a range in sync, or no size yet (a parked renderer): nothing', () => {
    const s = scrollable(65 * 15, 403 * 15, 338 * 15)
    resyncViewport(terminal(403, 65, s).term)
    resyncViewport(terminal(403, 0, s).term)
    expect(s.setScrollDimensions).not.toHaveBeenCalled()
  })

  it('another xterm shape: nothing', () => {
    expect(() =>
      resyncViewport({ buffer: { active: { length: 3 } } } as unknown as XTerm)
    ).not.toThrow()
    expect(() => resyncViewport(terminal(10, 5, null).term)).not.toThrow()
  })
})
