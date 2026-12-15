// @vitest-environment jsdom
/**
 * The composer suggestions list editor (hub and project settings): one line per
 * suggestion (its badge, its prompt when the badge has its own text, when it shows);
 * a click opens it to edit the prompt, the badge text (empty = the prompt's first
 * line) and when it shows. Lines are added, removed and dragged into order. Saved as
 * the setting's JSON, a line without a prompt kept on screen only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { parseComposerSuggestions } from '@slayzone/terminal-contracts'
import { ComposerSuggestionsEditor, reorderSuggestions } from './ComposerSuggestionsEditor'

afterEach(cleanup)

const STORED = JSON.stringify([
  { id: 'a', label: 'Review', prompt: 'Review the diff', showIn: 'always' },
  { id: 'b', label: '', prompt: 'Make a plan\nthen wait', showIn: 'new-chat' }
])

const rows = () => screen.queryAllByTestId('composer-suggestion-row')
const badges = () => screen.getAllByTestId('composer-suggestion-badge').map((el) => el.textContent)
const open = (i: number) => fireEvent.click(screen.getAllByTestId('composer-suggestion-toggle')[i]!)
const prompt = () => screen.getByTestId('composer-suggestion-prompt') as HTMLTextAreaElement
const label = () => screen.getByTestId('composer-suggestion-label') as HTMLInputElement
const lastSaved = (onSave: ReturnType<typeof vi.fn>) =>
  parseComposerSuggestions(onSave.mock.calls.at(-1)?.[0] as string)
const lastStored = (onSave: ReturnType<typeof vi.fn>) =>
  JSON.parse(onSave.mock.calls.at(-1)?.[0] as string) as Array<Record<string, string>>

describe('ComposerSuggestionsEditor', () => {
  it('lists each suggestion closed: its badge and when it shows', () => {
    render(<ComposerSuggestionsEditor value={STORED} onSave={vi.fn()} />)
    expect(badges()).toEqual(['Review', 'Make a plan'])
    expect(rows()[0]!.textContent).toContain('Review the diff')
    expect(rows()[1]!.textContent).toContain('New chat')
    expect(screen.queryByTestId('composer-suggestion-prompt')).toBeNull()
  })

  it('says so when there are none', () => {
    render(<ComposerSuggestionsEditor value={null} onSave={vi.fn()} />)
    expect(screen.getByTestId('composer-suggestions-empty')).toBeTruthy()
  })

  it('a click opens one suggestion at a time', () => {
    render(<ComposerSuggestionsEditor value={STORED} onSave={vi.fn()} />)
    open(0)
    expect(prompt().value).toBe('Review the diff')
    expect(label().value).toBe('Review')
    open(1)
    expect(screen.getAllByTestId('composer-suggestion-prompt')).toHaveLength(1)
    expect(prompt().value).toBe('Make a plan\nthen wait')
    open(1)
    expect(screen.queryByTestId('composer-suggestion-prompt')).toBeNull()
  })

  it("an empty badge text shows the prompt's first line, as placeholder and on the badge", () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    open(1)
    expect(label().value).toBe('')
    expect(label().placeholder).toBe('Make a plan')
    fireEvent.change(prompt(), { target: { value: 'Plan it first' } })
    expect(label().placeholder).toBe('Plan it first')
    expect(badges()[1]).toBe('Plan it first')
    fireEvent.blur(prompt())
    expect(lastStored(onSave)[1]).toMatchObject({ label: '', prompt: 'Plan it first' })
  })

  it('badge text of its own saves on blur; emptied, the badge falls back to the prompt', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    open(1)
    fireEvent.change(label(), { target: { value: 'Plan' } })
    expect(badges()[1]).toBe('Plan')
    fireEvent.blur(label())
    expect(lastStored(onSave)[1]).toMatchObject({ label: 'Plan' })
    fireEvent.change(label(), { target: { value: '  ' } })
    expect(badges()[1]).toBe('Make a plan')
    fireEvent.blur(label())
    expect(lastStored(onSave)[1]).toMatchObject({ label: '' })
  })

  it('an added suggestion opens with its prompt focused, and saves once it has one', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={null} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('composer-suggestion-add'))
    expect(rows()).toHaveLength(1)
    expect(document.activeElement).toBe(prompt())
    fireEvent.blur(prompt())
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(prompt(), { target: { value: 'Run the tests' } })
    fireEvent.blur(prompt())
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(lastStored(onSave)).toMatchObject([
      { label: '', prompt: 'Run the tests', showIn: 'always' }
    ])
  })

  it('deletes a suggestion, saving the change', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    open(0)
    fireEvent.click(screen.getByTestId('composer-suggestion-remove'))
    expect(badges()).toEqual(['Make a plan'])
    expect(lastSaved(onSave).map((s) => s.id)).toEqual(['b'])
  })

  it('does not save a blur that changed nothing', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    open(1)
    fireEvent.blur(prompt())
    fireEvent.blur(label())
    expect(onSave).not.toHaveBeenCalled()
  })

  it("keeps a half-typed suggestion when its own save comes back, re-seeds on another's", () => {
    const onSave = vi.fn()
    const { rerender } = render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('composer-suggestion-add'))
    open(0)
    fireEvent.click(screen.getByTestId('composer-suggestion-remove'))
    const echo = onSave.mock.calls.at(-1)?.[0] as string
    rerender(<ComposerSuggestionsEditor value={echo} onSave={onSave} />)
    expect(rows()).toHaveLength(2) // "Make a plan" + the new, empty one
    rerender(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    expect(badges()).toEqual(['Review', 'Make a plan'])
  })

  it('locks every control while disabled', () => {
    render(<ComposerSuggestionsEditor value={STORED} disabled onSave={vi.fn()} />)
    expect((screen.getByTestId('composer-suggestion-add') as HTMLButtonElement).disabled).toBe(true)
    expect(
      (screen.getAllByTestId('composer-suggestion-drag')[0] as HTMLButtonElement).disabled
    ).toBe(true)
    open(0)
    expect(prompt().disabled).toBe(true)
    expect(label().disabled).toBe(true)
    expect((screen.getByTestId('composer-suggestion-remove') as HTMLButtonElement).disabled).toBe(
      true
    )
  })
})

describe('reorderSuggestions', () => {
  const list = parseComposerSuggestions(
    JSON.stringify([
      { id: 'a', prompt: 'a' },
      { id: 'b', prompt: 'b' },
      { id: 'c', prompt: 'c' }
    ])
  )
  const ids = (l: readonly { id: string }[]) => l.map((s) => s.id)

  it('moves the dragged suggestion to where it was dropped', () => {
    expect(ids(reorderSuggestions(list, 'a', 'c'))).toEqual(['b', 'c', 'a'])
    expect(ids(reorderSuggestions(list, 'c', 'a'))).toEqual(['c', 'a', 'b'])
  })

  it('a drop on itself or on nothing keeps the order', () => {
    expect(reorderSuggestions(list, 'b', 'b')).toBe(list)
    expect(reorderSuggestions(list, 'b', null)).toBe(list)
    expect(reorderSuggestions(list, 'x', 'a')).toBe(list)
  })
})
