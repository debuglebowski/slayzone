// @vitest-environment jsdom
// Settings › Slay Mode › Header buttons: one line per button, a switch to show it, a
// grip to drag it into another place.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SLAY_MODE_SETTINGS, type SlayModeHeaderButton } from '@slayzone/tabs-state'
import { moveHeaderButton, SlayModeHeaderButtonsEditor } from './SlayModeHeaderButtonsEditor'

afterEach(cleanup)

const d = DEFAULT_SLAY_MODE_SETTINGS.headerButtons

describe('SlayModeHeaderButtonsEditor', () => {
  it('a line per button in order, each with its key and a switch', () => {
    render(<SlayModeHeaderButtonsEditor value={d} onChange={vi.fn()} />)
    const rows = screen.getAllByTestId('slay-mode-header-button')
    expect(rows.map((r) => r.textContent)).toEqual([
      'Back to TodoA',
      'SnoozeH',
      'BlockedB',
      'DoneD',
      'Not nowN'
    ])
  })

  it('a switch shows or hides its button', () => {
    const onChange = vi.fn()
    render(<SlayModeHeaderButtonsEditor value={d} onChange={onChange} />)
    fireEvent.click(screen.getByTestId('slay-mode-header-button-show-not-now'))
    const edit = onChange.mock.calls[0][0] as (b: SlayModeHeaderButton[]) => SlayModeHeaderButton[]
    expect(edit(d).find((b) => b.action === 'not-now')?.shown).toBe(true)
    expect(edit(d).map((b) => b.action)).toEqual(d.map((b) => b.action))
  })
})

describe('moveHeaderButton', () => {
  it('moves a button to where another one is', () => {
    expect(moveHeaderButton(d, 'not-now', 'back-to-todo').map((b) => b.action)).toEqual([
      'not-now',
      'back-to-todo',
      'snooze',
      'block',
      'done'
    ])
    expect(moveHeaderButton(d, 'snooze', 'done').map((b) => b.action)).toEqual([
      'back-to-todo',
      'block',
      'done',
      'snooze',
      'not-now'
    ])
  })

  it('unknown or the same: unchanged', () => {
    expect(moveHeaderButton(d, 'done', 'done')).toBe(d)
  })
})
