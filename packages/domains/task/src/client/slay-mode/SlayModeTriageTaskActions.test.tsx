// @vitest-environment jsdom
// A task in triage in Slay Mode's queue: its header asks where it goes — accept to In
// progress, Todo or Backlog (each named as its project calls it), decline, mark a
// duplicate, snooze — in place of the actions of a task already placed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import type { TriageAcceptTarget } from '@slayzone/task-contracts'
import { SlayModeTriageTaskActions, triageTaskKey } from './SlayModeTriageTaskActions'

globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

afterEach(cleanup)

const targets: TriageAcceptTarget[] = [
  { kind: 'started', status: 'doing', label: 'Doing' },
  { kind: 'unstarted', status: 'todo', label: 'Todo' },
  { kind: 'backlog', status: 'backlog', label: 'Backlog' }
]

describe('SlayModeTriageTaskActions', () => {
  it('one button per column it can go to, by name, then Decline, Duplicate, Snooze', () => {
    const onAccept = vi.fn()
    const onAct = vi.fn()
    render(
      <TooltipProvider>
        <SlayModeTriageTaskActions
          targets={targets}
          busy={false}
          onAccept={onAccept}
          onAct={onAct}
        />
      </TooltipProvider>
    )
    const buttons = screen.getByTestId('slay-mode-triage-task-actions').querySelectorAll('button')
    expect([...buttons].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Doing',
      'Todo',
      'Backlog',
      'Decline',
      'Duplicate',
      'Snooze'
    ])
    fireEvent.click(screen.getByTestId('slay-mode-triage-task-accept-todo'))
    expect(onAccept).toHaveBeenCalledWith(targets[1])
    fireEvent.click(screen.getByTestId('slay-mode-triage-task-duplicate'))
    expect(onAct).toHaveBeenCalledWith('duplicate')
  })

  it('busy: every button greyed out', () => {
    render(
      <TooltipProvider>
        <SlayModeTriageTaskActions targets={targets} busy onAccept={vi.fn()} onAct={vi.fn()} />
      </TooltipProvider>
    )
    const buttons = screen.getByTestId('slay-mode-triage-task-actions').querySelectorAll('button')
    expect([...buttons].every((b) => b.disabled)).toBe(true)
  })
})

describe('triageTaskKey: the keys of a task in triage', () => {
  it('1 2 3 accept to the columns in order; D declines; H snoozes', () => {
    expect(triageTaskKey('1', targets)).toEqual({ accept: targets[0] })
    expect(triageTaskKey('3', targets)).toEqual({ accept: targets[2] })
    expect(triageTaskKey('d', targets)).toEqual({ act: 'decline' })
    expect(triageTaskKey('h', targets)).toEqual({ act: 'snooze' })
  })

  it('a number past the columns, and other keys: none (Slay Mode keeps them)', () => {
    expect(triageTaskKey('3', targets.slice(0, 2))).toBeNull()
    expect(triageTaskKey('a', targets)).toBeNull()
    expect(triageTaskKey('j', targets)).toBeNull()
  })
})
