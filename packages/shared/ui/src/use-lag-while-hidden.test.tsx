// @vitest-environment jsdom
// A hidden pane's new content renders once the browser is idle, never inside the
// commits that carry the change. A cross-project tab switch re-selects the project, and
// the hidden home board re-rendering for it (~1k components) rode in the very commit
// that shows the new task — the tabs' deferred index commit included.
import { useDeferredValue, useLayoutEffect } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLagWhileHidden } from './use-lag-while-hidden'

function Pane({
  value,
  shown,
  log
}: {
  value: string
  shown: boolean
  log: string[]
}): React.JSX.Element {
  const v = useLagWhileHidden(value, shown)
  log.push(v)
  return <span data-pane>{v}</span>
}

/** A deferred sibling (the tab bar's deferred active index): snapshots, at each of
 *  its commits, the value it shows and what the pane had rendered so far. */
function Shown({ value, log, seen }: { value: string; log: string[]; seen: string[][] }): null {
  const v = useDeferredValue(value)
  useLayoutEffect(() => {
    seen.push([v, ...log])
  }, [v, log, seen])
  return null
}

function Harness(p: {
  value: string
  shown: boolean
  log: string[]
  seen: string[][]
}): React.JSX.Element {
  return (
    <>
      <Pane value={p.value} shown={p.shown} log={p.log} />
      <Shown value={p.value} log={p.log} seen={p.seen} />
    </>
  )
}

describe('useLagWhileHidden', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('hidden: no commit of the change renders the pane; idle does', () => {
    const log: string[] = []
    const seen: string[][] = []
    const r = render(<Harness value="A" shown={false} log={log} seen={seen} />)
    log.length = 0
    seen.length = 0
    act(() => r.rerender(<Harness value="B" shown={false} log={log} seen={seen} />))
    expect(seen.find(([v]) => v === 'B')).toBeDefined()
    expect(log).not.toContain('B')
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('A')
    act(() => vi.runAllTimers())
    expect(log).toContain('B')
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('B')
  })

  it('shown: the new value renders in the same commit', () => {
    const log: string[] = []
    const seen: string[][] = []
    const r = render(<Harness value="A" shown log={log} seen={seen} />)
    log.length = 0
    act(() => r.rerender(<Harness value="B" shown log={log} seen={seen} />))
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('B')
  })

  it('hiding keeps the newest value (no re-render with an older one)', () => {
    const log: string[] = []
    const seen: string[][] = []
    const r = render(<Harness value="A" shown log={log} seen={seen} />)
    act(() => r.rerender(<Harness value="B" shown log={log} seen={seen} />))
    log.length = 0
    act(() => r.rerender(<Harness value="B" shown={false} log={log} seen={seen} />))
    act(() => vi.runAllTimers())
    expect(log).not.toContain('A')
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('B')
  })

  it('a function value is kept, not called as a state updater', () => {
    const a = (): string => 'A'
    const b = (): string => 'B'
    function Fn({ fn, shown }: { fn: () => string; shown: boolean }): React.JSX.Element {
      return <span data-pane>{useLagWhileHidden(fn, shown)()}</span>
    }
    const r = render(<Fn fn={a} shown={false} />)
    act(() => r.rerender(<Fn fn={b} shown={false} />))
    act(() => vi.runAllTimers())
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('B')
    act(() => r.rerender(<Fn fn={a} shown />))
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('A')
  })

  it('showing a lagging pane renders the newest value at once', () => {
    const log: string[] = []
    const seen: string[][] = []
    const r = render(<Harness value="A" shown={false} log={log} seen={seen} />)
    act(() => r.rerender(<Harness value="B" shown={false} log={log} seen={seen} />))
    act(() => r.rerender(<Harness value="B" shown log={log} seen={seen} />))
    expect(r.container.querySelector('[data-pane]')?.textContent).toBe('B')
  })
})
