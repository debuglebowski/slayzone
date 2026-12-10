import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { TerminalProgressDot } from './terminal-progress-dot'

afterEach(cleanup)

// A starting agent (queued for a start slot, or booting) must be visibly
// different from a stopped one: both used to be the same grey dot.
describe('TerminalProgressDot — starting', () => {
  it('a starting session spins, unlike a stopped one', () => {
    const { container: starting } = render(<TerminalProgressDot state="starting" noTooltip />)
    const { container: stopped } = render(<TerminalProgressDot state="dead" noTooltip />)
    expect(starting.querySelector('[aria-label="Starting"]')?.getAttribute('class')).toContain(
      'animate-spin'
    )
    expect(stopped.querySelector('[aria-label="Stopped"]')?.getAttribute('class')).not.toContain(
      'animate-spin'
    )
  })

  it('a task with no session is a still muted dot, not "Starting"', () => {
    const { container } = render(<TerminalProgressDot state={undefined} alwaysShow noTooltip />)
    const el = container.querySelector('[aria-label="No session"]')
    expect(el).not.toBeNull()
    expect(el?.getAttribute('class')).not.toContain('animate-spin')
  })
})

// The dot is the MAIN agent's state only: unread, subagents and background jobs
// have marks of their own (the unread diamond, the background marker).
describe('TerminalProgressDot — the main agent only', () => {
  const blob = (c: HTMLElement): Element | null => c.querySelector('[aria-label]')

  it('one look per main-agent state', () => {
    const cases: Array<[string | undefined, string, boolean]> = [
      ['running', 'Active', true],
      ['starting', 'Starting', true],
      ['idle', 'Idle', false],
      ['error', 'Error', false],
      ['dead', 'Stopped', false],
      ['hibernated', 'Paused', false],
      [undefined, 'No session', false]
    ]
    for (const [state, label, spins] of cases) {
      const { container } = render(<TerminalProgressDot state={state} alwaysShow noTooltip />)
      const el = blob(container)
      expect(el?.getAttribute('aria-label'), String(state)).toBe(label)
      expect(el?.getAttribute('class')?.includes('animate-spin'), String(state)).toBe(spins)
      cleanup()
    }
  })

  it('paused shows the pause icon', () => {
    const { container } = render(<TerminalProgressDot state="hibernated" noTooltip />)
    expect(container.querySelector('svg[aria-label="Paused"]')).not.toBeNull()
  })

  it('only subagents left (background): the main agent stopped, so it looks idle', () => {
    const { container: bg } = render(<TerminalProgressDot state="background" noTooltip />)
    const { container: idle } = render(<TerminalProgressDot state="idle" noTooltip />)
    expect(bg.innerHTML).toBe(idle.innerHTML)
    expect(blob(bg)?.getAttribute('class')).not.toContain('animate-spin')
  })

  it('never turns amber for unread, never orbits for background jobs', () => {
    const { container } = render(<TerminalProgressDot state="idle" noTooltip />)
    expect(container.innerHTML).not.toContain('amber')
    expect(container.querySelector('[data-testid="background-jobs-orbit"]')).toBeNull()
  })
})
