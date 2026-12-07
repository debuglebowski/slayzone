import { describe, expect, it } from 'vitest'
import {
  HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE,
  WHEEL_ZOOM_STEP_PX,
  buildHtmlPreviewWheelZoomBridgeScript,
  parseHtmlPreviewWheelZoomMessage,
  createWheelZoomStepper,
  isContentWheelZoom,
  isWheelZoomChord,
  wheelDeltaYPx
} from './wheel-zoom'

const mods = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }

describe('isWheelZoomChord', () => {
  it('is Cmd on mac, never Ctrl (a trackpad pinch arrives as Ctrl+wheel)', () => {
    expect(isWheelZoomChord({ ...mods, metaKey: true }, true)).toBe(true)
    expect(isWheelZoomChord({ ...mods, ctrlKey: true }, true)).toBe(false)
  })

  it('is Ctrl elsewhere, never Meta', () => {
    expect(isWheelZoomChord({ ...mods, ctrlKey: true }, false)).toBe(true)
    expect(isWheelZoomChord({ ...mods, metaKey: true }, false)).toBe(false)
  })

  it('rejects extra modifiers and a bare wheel', () => {
    expect(isWheelZoomChord(mods, true)).toBe(false)
    expect(isWheelZoomChord(mods, false)).toBe(false)
    expect(isWheelZoomChord({ ...mods, metaKey: true, ctrlKey: true }, true)).toBe(false)
    expect(isWheelZoomChord({ ...mods, metaKey: true, shiftKey: true }, true)).toBe(false)
    expect(isWheelZoomChord({ ...mods, ctrlKey: true, altKey: true }, false)).toBe(false)
  })
})

describe('isContentWheelZoom', () => {
  it('takes the chord and a pinch (Ctrl+wheel) on every platform', () => {
    expect(isContentWheelZoom({ ...mods, metaKey: true })).toBe(true)
    expect(isContentWheelZoom({ ...mods, ctrlKey: true })).toBe(true)
    expect(isContentWheelZoom(mods)).toBe(false)
    expect(isContentWheelZoom({ ...mods, ctrlKey: true, altKey: true })).toBe(false)
  })
})

describe('wheelDeltaYPx', () => {
  it('converts line and page deltas to px', () => {
    expect(wheelDeltaYPx({ deltaY: 3, deltaMode: 0 }, 800)).toBe(3)
    expect(wheelDeltaYPx({ deltaY: 3, deltaMode: 1 }, 800)).toBe(48)
    expect(wheelDeltaYPx({ deltaY: 1, deltaMode: 2 }, 800)).toBe(800)
  })
})

describe('createWheelZoomStepper', () => {
  const tick = (deltaY: number, timeStamp: number) => ({ deltaY, deltaMode: 0, timeStamp })

  it('one mouse-wheel notch = one step; wheel up zooms in', () => {
    const step = createWheelZoomStepper()
    expect(step(tick(-100, 0), 800)).toBe('in')
    expect(step(tick(100, 1000), 800)).toBe('out')
  })

  it('a huge single delta (fast flick) is still one step', () => {
    const step = createWheelZoomStepper()
    expect(step(tick(-1000, 0), 800)).toBe('in')
    expect(step(tick(-1, 10), 800)).toBe(null)
  })

  it('accumulates small trackpad/pinch deltas until a step is reached', () => {
    const step = createWheelZoomStepper()
    const per = WHEEL_ZOOM_STEP_PX / 4
    expect(step(tick(-per, 0), 800)).toBe(null)
    expect(step(tick(-per, 16), 800)).toBe(null)
    expect(step(tick(-per, 32), 800)).toBe(null)
    expect(step(tick(-per, 48), 800)).toBe('in')
    expect(step(tick(-per, 64), 800)).toBe(null)
  })

  it('drops a partial accumulation after a pause', () => {
    const step = createWheelZoomStepper()
    const almost = WHEEL_ZOOM_STEP_PX - 1
    expect(step(tick(-almost, 0), 800)).toBe(null)
    expect(step(tick(-2, 5000), 800)).toBe(null)
  })

  it('a direction change restarts the accumulation', () => {
    const step = createWheelZoomStepper()
    const almost = WHEEL_ZOOM_STEP_PX - 1
    expect(step(tick(-almost, 0), 800)).toBe(null)
    expect(step(tick(2, 16), 800)).toBe(null)
  })

  it('ignores a zero delta (horizontal-only wheel)', () => {
    const step = createWheelZoomStepper()
    expect(step(tick(0, 0), 800)).toBe(null)
  })
})

describe('html preview wheel-zoom relay', () => {
  it('parses only well-formed messages', () => {
    const type = HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE
    const keys = { ctrlKey: false, metaKey: true }
    expect(parseHtmlPreviewWheelZoomMessage({ type, deltaY: -40, ...keys })).toEqual({
      type,
      deltaY: -40,
      ...keys
    })
    expect(parseHtmlPreviewWheelZoomMessage({ type, deltaY: Number.NaN, ...keys })).toBe(null)
    expect(parseHtmlPreviewWheelZoomMessage({ type, deltaY: 1 })).toBe(null)
    expect(parseHtmlPreviewWheelZoomMessage({ type: 'other', deltaY: 1 })).toBe(null)
    expect(parseHtmlPreviewWheelZoomMessage(null)).toBe(null)
  })

  it('bridge script is valid JS carrying the message type', () => {
    const script = buildHtmlPreviewWheelZoomBridgeScript()
    expect(script).toContain(JSON.stringify(HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE))
    expect(() => new Function(script)).not.toThrow()
  })
})
