// @vitest-environment jsdom
// Pins SuperSlay's tooltips: what a control is or does, then its keys — SuperSlay's own
// single key and the registry shortcut as the user bound it (rebinding shows at once,
// unbinding drops it); a control that can be disabled still shows its tip.
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { formatKeysForDisplay, TooltipProvider, useShortcutStore } from '@slayzone/ui'
import { SuperSlayTip } from './SuperSlayTip'
import { SuperSlayTaskActions } from './SuperSlayTaskActions'

// Radix measures the tip's arrow; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

afterEach(() => {
  cleanup()
  useShortcutStore.setState({ overrides: {} })
  vi.useRealTimers()
})

/** The open tip's text (Radix also renders a hidden copy for screen readers). */
const tipText = (): string => screen.getByRole('tooltip').textContent ?? ''

function hover(el: Element): void {
  vi.useFakeTimers()
  fireEvent.pointerMove(el, { pointerType: 'mouse' })
  act(() => vi.advanceTimersByTime(1000))
}

describe('SuperSlayTip', () => {
  it('shows the tip, its own key and the registry shortcut as bound', () => {
    render(
      <TooltipProvider>
        <SuperSlayTip tip="Open the task in its tab" keys="O" shortcut="superslay-open-task">
          <button type="button">Open</button>
        </SuperSlayTip>
      </TooltipProvider>
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Open' }))
    expect(tipText()).toBe(`Open the task in its tab (O or ${formatKeysForDisplay('mod+o')})`)
  })

  it('follows a rebinding, and drops an unbound shortcut', () => {
    render(
      <TooltipProvider>
        <SuperSlayTip tip="Next task" keys="J" shortcut="superslay-next">
          <button type="button">Next</button>
        </SuperSlayTip>
      </TooltipProvider>
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Next' }))
    act(() => useShortcutStore.setState({ overrides: { 'superslay-next': 'mod+shift+y' } }))
    expect(tipText()).toBe(`Next task (J or ${formatKeysForDisplay('mod+shift+y')})`)
    act(() => useShortcutStore.setState({ overrides: { 'superslay-next': null } }))
    expect(tipText()).toBe('Next task (J)')
  })

  it('no keys: the tip alone', () => {
    render(
      <TooltipProvider>
        <SuperSlayTip tip="How SuperSlay works">
          <button type="button">?</button>
        </SuperSlayTip>
      </TooltipProvider>
    )
    fireEvent.focus(screen.getByRole('button', { name: '?' }))
    expect(tipText()).toBe('How SuperSlay works')
  })

  it('a disabled control still shows its tip (on a wrapper)', () => {
    render(
      <TooltipProvider>
        <SuperSlayTip tip="Undo" keys="Z" wrap>
          <button type="button" disabled>
            Undo
          </button>
        </SuperSlayTip>
      </TooltipProvider>
    )
    const button = screen.getByRole('button', { name: 'Undo' })
    expect(button).toHaveProperty('disabled', true)
    hover(button.parentElement as Element)
    expect(tipText()).toBe('Undo (Z)')
  })
})

describe('SuperSlayTaskActions tips', () => {
  it('each action says what it does with its key; Done adds Complete as bound', () => {
    render(
      <TooltipProvider>
        <SuperSlayTaskActions
          available={new Set(['acknowledge', 'snooze', 'block'])}
          blocked={false}
          onRun={() => undefined}
        />
      </TooltipProvider>
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Acknowledge' }))
    expect(tipText()).toMatch(/^Acknowledge: .+ \(A\)$/)
    cleanup()
    render(
      <TooltipProvider>
        <SuperSlayTaskActions
          available={new Set(['done'])}
          blocked={false}
          onRun={() => undefined}
        />
      </TooltipProvider>
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Done' }))
    expect(tipText()).toMatch(
      new RegExp(`^Done: .+ \\(D or ${escape(formatKeysForDisplay('mod+shift+d') ?? '')}\\)$`)
    )
    // No native title next to the tip: one tooltip, not two.
    expect(screen.getByRole('button', { name: 'Done' }).getAttribute('title')).toBeNull()
  })
})

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
