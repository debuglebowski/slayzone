// @vitest-environment jsdom
// The native view's visibility under a dialog overlay, across the task tab going
// to the background and back. An overlay hides the view only while it is on screen:
// a parked view (task tab in the background) stays live, and coming back with no
// overlay shows it again. Before: a frame landing between the commit that parked the
// view and the effect that stops the bounds loop reset the overlay flag without ever
// showing the view again, so the panel stayed blank (detached view) for good.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const hostCalls: unknown[][] = []
vi.mock('./browser-host', () => ({
  callBrowserHost: (...args: unknown[]) => {
    hostCalls.push(args)
  }
}))
vi.mock('@slayzone/transport/client', () => ({
  getClientHost: () => ({ call: () => Promise.resolve(1) }),
  useClientHostEvent: () => {}
}))

const { useBrowserViewBounds } = await import('./useBrowserViewBounds')

// Manual animation frames: a frame runs exactly when a test says so.
let frames = new Map<number, FrameRequestCallback>()
let nextFrame = 1
function runFrame(): void {
  const due = [...frames.values()]
  frames = new Map()
  for (const cb of due) cb(0)
}

/** Runs a frame inside the commit (layout phase): after this commit's insertion
 *  effects, before its passive effects — where a real frame can land. */
function FrameDuringCommit(): null {
  useLayoutEffect(() => {
    runFrame()
  })
  return null
}

interface Props {
  offScreen: boolean
  frameDuringCommit?: boolean
}

function Harness({ offScreen, frameDuringCommit }: Props): React.JSX.Element {
  const { placeholderRef } = useBrowserViewBounds('v1', { visible: true, offScreen })
  return (
    <>
      <div ref={placeholderRef} />
      {frameDuringCommit && <FrameDuringCommit />}
    </>
  )
}

const queryClient = new QueryClient()
const ui = (props: Props): React.JSX.Element => (
  <QueryClientProvider client={queryClient}>
    <Harness {...props} />
  </QueryClientProvider>
)

function lastVisible(): boolean | undefined {
  const calls = hostCalls.filter((c) => c[0] === 'view.setVisible' && c[1] === 'v1')
  return calls.at(-1)?.[2] as boolean | undefined
}

let overlay: HTMLElement | null = null
function openDialog(): void {
  overlay = document.createElement('div')
  overlay.setAttribute('data-slot', 'dialog-overlay')
  document.body.appendChild(overlay)
}
function closeDialog(): void {
  overlay?.remove()
  overlay = null
}

beforeEach(() => {
  hostCalls.length = 0
  frames = new Map()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextFrame++
    frames.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
  // Every element (placeholder and overlay) has the same box, so an open dialog overlaps.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 400,
    bottom: 300,
    width: 400,
    height: 300,
    toJSON: () => ({})
  } as DOMRect)
})
afterEach(() => {
  cleanup()
  closeDialog()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useBrowserViewBounds overlay hiding across a task-tab switch', () => {
  async function showThenCoverWithDialog(): Promise<ReturnType<typeof render>> {
    const r = render(ui({ offScreen: false }))
    await act(async () => {})
    act(() => runFrame())
    expect(lastVisible()).toBe(true)
    openDialog()
    act(() => runFrame())
    expect(lastVisible()).toBe(false)
    return r
  }

  it('a frame between the park commit and its effects does not strand the view hidden', async () => {
    const { rerender } = await showThenCoverWithDialog()
    // The user picks another task in the dialog: this task tab goes to the background,
    // and a frame lands mid-commit.
    act(() => rerender(ui({ offScreen: true, frameDuringCommit: true })))
    closeDialog()
    // Parked views stay live (agents drive them; video keeps playing).
    expect(lastVisible()).toBe(true)
    // Back to this task, no dialog: the view shows.
    act(() => rerender(ui({ offScreen: false })))
    act(() => runFrame())
    act(() => runFrame())
    expect(lastVisible()).toBe(true)
  })

  it('a view parked while a dialog covered it stays live and shows again on return', async () => {
    const { rerender } = await showThenCoverWithDialog()
    act(() => rerender(ui({ offScreen: true })))
    closeDialog()
    expect(lastVisible()).toBe(true)
    act(() => rerender(ui({ offScreen: false })))
    act(() => runFrame())
    expect(lastVisible()).toBe(true)
  })

  it('keeps the browser behind full-window Settings until Settings itself closes', async () => {
    render(ui({ offScreen: false }))
    await act(async () => {})
    act(runFrame)
    expect(lastVisible()).toBe(true)

    const settings = render(<div data-native-view-overlay="" />)
    act(runFrame)
    expect(lastVisible()).toBe(false)

    // Closing a dialog inside Settings must not reveal the underlying page.
    openDialog()
    act(runFrame)
    closeDialog()
    act(runFrame)
    expect(lastVisible()).toBe(false)

    settings.unmount()
    act(runFrame)
    expect(lastVisible()).toBe(true)
  })

  it('still hides the view while a dialog covers it on screen, and shows it after', async () => {
    await showThenCoverWithDialog()
    act(() => runFrame())
    expect(lastVisible()).toBe(false)
    closeDialog()
    act(() => runFrame())
    expect(lastVisible()).toBe(true)
  })
})

describe('useBrowserViewBounds parked size', () => {
  // A parked view lays out at its placeholder's size (the hidden task tab keeps its
  // geometry). Before: measured once when parking, so a layout change while in the
  // background left agents a page of the old size (seen: 198px wide in a 2072px panel).
  it('follows the placeholder size while parked', async () => {
    const observers: Array<() => void> = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          observers.push(cb)
        }
        observe(): void {}
        disconnect(): void {}
      }
    )
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    const box = (width: number): DOMRect =>
      ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: 300, width, height: 300 }) as DOMRect
    rect.mockReturnValue(box(198))
    render(ui({ offScreen: true }))
    await act(async () => {})
    const parked = (): unknown[] | undefined =>
      hostCalls.filter((c) => c[0] === 'view.setBounds' && c[1] === 'v1').at(-1)
    expect(parked()?.[2]).toMatchObject({ x: -20000, y: -20000, width: 198, height: 300 })

    rect.mockReturnValue(box(2072))
    act(() => {
      for (const cb of observers) cb()
    })
    expect(parked()?.[2]).toMatchObject({ x: -20000, y: -20000, width: 2072, height: 300 })
  })
})
