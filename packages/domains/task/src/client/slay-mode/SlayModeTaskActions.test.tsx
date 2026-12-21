// @vitest-environment jsdom
// The header's buttons for the task shown follow Settings › Slay Mode: their order, and
// which show. Not now (N) has a button too, once switched on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SLAY_MODE_SETTINGS } from '@slayzone/tabs-state'
import { TooltipProvider } from '@slayzone/ui'
import { SlayModeTaskActions } from './SlayModeTaskActions'

globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

afterEach(cleanup)

const all = new Set(['back-to-todo', 'snooze', 'block', 'done'] as const)
const labels = () =>
  [...screen.getByTestId('slay-mode-task-actions').querySelectorAll('button')].map((b) =>
    b.getAttribute('aria-label')
  )

describe('SlayModeTaskActions: as Settings › Slay Mode says', () => {
  it('default: Back to Todo, Snooze, Blocked, Done; no Not now', () => {
    render(
      <TooltipProvider>
        <SlayModeTaskActions
          available={all}
          blocked={false}
          onRun={vi.fn()}
          buttons={DEFAULT_SLAY_MODE_SETTINGS.headerButtons}
        />
      </TooltipProvider>
    )
    expect(labels()).toEqual(['Back to Todo', 'Snooze', 'Blocked', 'Done'])
  })

  it('in the order kept, hidden ones left out; Not now runs its own', () => {
    const onRun = vi.fn()
    const onNotNow = vi.fn()
    render(
      <TooltipProvider>
        <SlayModeTaskActions
          available={all}
          blocked={false}
          onRun={onRun}
          onNotNow={onNotNow}
          notNowOffered
          buttons={[
            { action: 'done', shown: true },
            { action: 'not-now', shown: true },
            { action: 'snooze', shown: false },
            { action: 'back-to-todo', shown: true },
            { action: 'block', shown: false }
          ]}
        />
      </TooltipProvider>
    )
    expect(labels()).toEqual(['Done', 'Not now', 'Back to Todo'])
    fireEvent.click(screen.getByTestId('slay-mode-action-not-now'))
    expect(onNotNow).toHaveBeenCalled()
    expect(onRun).not.toHaveBeenCalled()
  })

  it('no buttons given (the unfocused keys bar): the four, as before', () => {
    render(
      <TooltipProvider>
        <SlayModeTaskActions available={all} blocked={false} onRun={vi.fn()} />
      </TooltipProvider>
    )
    expect(labels()).toEqual(['Back to Todo', 'Snooze', 'Blocked', 'Done'])
  })
})
