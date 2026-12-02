// @vitest-environment jsdom
// A layout change that shows, hides or moves panels plays the prototype's FLIP
// (slayzone-layout.html): every panel that stays glides from where it was to where
// it is, a newly shown one fades and grows in. A change that moves nothing on screen
// (a size, the active tab) and the cases the caller turns off (a drop settles itself)
// never animate, nor does anything under reduced motion.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { FLASH_MS, LAYOUT_SETTLE_MS, LayoutFlip } from './LayoutFlip'

let animate: ReturnType<typeof vi.fn>
let reducedMotion = false

/** Panels split a 600×400 strip evenly, in DOM order (what the DOM shows right now). */
function stripRect(el: Element): DOMRect {
  const id = (el as HTMLElement).dataset?.panelId
  const root = el.closest('[data-testid="root"]')
  if (!id || !root) return DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })
  const panels = Array.from(root.querySelectorAll('[data-panel-id]'))
  const width = 600 / panels.length
  return DOMRect.fromRect({ x: panels.indexOf(el) * width, y: 0, width, height: 400 })
}

beforeEach(() => {
  reducedMotion = false
  animate = vi.fn()
  Element.prototype.animate = animate as unknown as Element['animate']
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return stripRect(this)
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') && reducedMotion,
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function Strip({
  ids,
  flipKey = ids.join(' '),
  on = true,
  mode,
  scene
}: {
  ids: string[]
  flipKey?: string
  on?: boolean
  mode?: string
  scene?: string
}) {
  return (
    <div data-testid="root">
      <LayoutFlip flipKey={flipKey} animate={on} mode={mode} scene={scene}>
        {ids.map((id) => (
          <div key={id} data-panel-id={id} />
        ))}
      </LayoutFlip>
    </div>
  )
}

const allCalls = () =>
  animate.mock.calls.map((call, i) => ({
    id: (animate.mock.contexts[i] as HTMLElement).dataset.panelId,
    keyframes: call[0] as Keyframe[],
    options: call[1] as KeyframeAnimationOptions
  }))
/** The FLIP moves (transform keyframes). */
const calls = () => allCalls().filter((c) => 'transform' in c.keyframes[0])
/** The flashes (box-shadow keyframes). */
const flashes = () => allCalls().filter((c) => 'boxShadow' in c.keyframes[0])

describe('LayoutFlip', () => {
  it('glides the panels that stay and fades in the one that appears', () => {
    const view = render(<Strip ids={['a']} />)
    expect(animate).not.toHaveBeenCalled()

    // `b` is shown: `a` goes from the whole strip to its left half.
    view.rerender(<Strip ids={['a', 'b']} />)
    const [a, b] = calls()
    expect(a.id).toBe('a')
    expect(a.keyframes).toEqual([
      { transformOrigin: '0 0', transform: 'translate(0px, 0px) scale(2, 1)' },
      { transformOrigin: '0 0', transform: 'none' }
    ])
    expect(b.id).toBe('b')
    expect(b.keyframes).toEqual([
      { opacity: 0, transform: 'scale(.97)' },
      { opacity: 1, transform: 'none' }
    ])
    // The prototype's timing.
    for (const { options } of [a, b])
      expect(options).toEqual({ duration: LAYOUT_SETTLE_MS, easing: 'cubic-bezier(.2,.9,.25,1)' })
  })

  it('a hidden panel just goes; the others glide into its room', () => {
    const view = render(<Strip ids={['a', 'b']} />)
    view.rerender(<Strip ids={['b']} />)
    expect(calls().map((c) => c.id)).toEqual(['b'])
    expect(calls()[0].keyframes[0]).toEqual({
      transformOrigin: '0 0',
      transform: 'translate(300px, 0px) scale(0.5, 1)'
    })
  })

  it('does nothing while the arrangement stays (a resize, a tab switch)', () => {
    const view = render(<Strip ids={['a', 'b']} flipKey="k" />)
    view.rerender(<Strip ids={['b', 'a']} flipKey="k" />)
    expect(animate).not.toHaveBeenCalled()
  })

  it('flashes the panel that appears, like the prototype', () => {
    // The prototype's `.flash`: 1.6s, ease-out.
    expect(FLASH_MS).toBe(1600)
    document.documentElement.style.setProperty('--ring', '#7c6cff')
    const view = render(<Strip ids={['a']} />)
    view.rerender(<Strip ids={['a', 'b']} />)
    expect(flashes()).toEqual([
      {
        id: 'b',
        keyframes: [
          {
            boxShadow: '0 0 0 2px #7c6cff, 0 0 30px color-mix(in srgb, #7c6cff 60%, transparent)'
          },
          { boxShadow: '0 0 0 0 transparent' }
        ],
        options: { duration: FLASH_MS, easing: 'ease-out' }
      }
    ])
    document.documentElement.style.removeProperty('--ring')
  })

  it('a layout switch moves the panels but flashes none', () => {
    const view = render(<Strip ids={['a']} scene="classic" />)
    view.rerender(<Strip ids={['a', 'b']} scene="review" />)
    expect(calls().map((c) => c.id)).toEqual(['a', 'b'])
    expect(flashes()).toEqual([])
  })

  it('does nothing when the mode changes (explode mode in or out)', () => {
    const view = render(<Strip ids={['a']} mode="strip" />)
    view.rerender(<Strip ids={['a', 'b']} mode="compact" />)
    expect(animate).not.toHaveBeenCalled()
  })

  it('does nothing when the caller turns it off, or under reduced motion', () => {
    const view = render(<Strip ids={['a']} />)
    view.rerender(<Strip ids={['a', 'b']} on={false} />)
    reducedMotion = true
    view.rerender(<Strip ids={['a']} />)
    expect(animate).not.toHaveBeenCalled()
  })
})
