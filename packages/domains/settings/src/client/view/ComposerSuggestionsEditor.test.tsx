// @vitest-environment jsdom
/**
 * The composer suggestions list editor (hub and project settings): add, edit, move,
 * remove — saved as the setting's JSON, a row without a prompt kept on screen only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { parseComposerSuggestions } from '@slayzone/terminal-contracts'
import { ComposerSuggestionsEditor, SHOW_IN_LABELS } from './ComposerSuggestionsEditor'

afterEach(cleanup)

const STORED = JSON.stringify([
  { id: 'a', label: 'Review', prompt: 'Review the diff', showIn: 'always' },
  { id: 'b', label: 'Plan', prompt: 'Make a plan', showIn: 'new-chat' }
])

const rows = () => screen.queryAllByTestId('composer-suggestion-row')
const labels = () =>
  screen.getAllByTestId('composer-suggestion-label').map((el) => (el as HTMLInputElement).value)
const lastSaved = (onSave: ReturnType<typeof vi.fn>) =>
  parseComposerSuggestions(onSave.mock.calls.at(-1)?.[0] as string)

describe('ComposerSuggestionsEditor', () => {
  it('shows the stored list', () => {
    render(<ComposerSuggestionsEditor value={STORED} onSave={vi.fn()} />)
    expect(labels()).toEqual(['Review', 'Plan'])
    expect(
      screen
        .getAllByTestId('composer-suggestion-prompt')
        .map((el) => (el as HTMLTextAreaElement).value)
    ).toEqual(['Review the diff', 'Make a plan'])
  })

  it('says so when there are none', () => {
    render(<ComposerSuggestionsEditor value={null} onSave={vi.fn()} />)
    expect(screen.getByTestId('composer-suggestions-empty')).toBeTruthy()
  })

  it('saves an added row once it has a prompt, and not before', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={null} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('composer-suggestion-add'))
    expect(rows()).toHaveLength(1)
    // A new row's badge text follows its prompt until that is turned off.
    const same = screen.getByTestId('composer-suggestion-same-as-prompt')
    expect(same.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(same)
    const label = screen.getByTestId('composer-suggestion-label')
    fireEvent.change(label, { target: { value: 'Tests' } })
    fireEvent.blur(label)
    expect(onSave).not.toHaveBeenCalled()
    const prompt = screen.getByTestId('composer-suggestion-prompt')
    fireEvent.change(prompt, { target: { value: 'Run the tests' } })
    fireEvent.blur(prompt)
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(lastSaved(onSave)).toMatchObject([
      { label: 'Tests', prompt: 'Run the tests', showIn: 'always' }
    ])
  })

  it('"Same as prompt" shows the prompt as the badge text and saves the label empty', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    const same = screen.getAllByTestId('composer-suggestion-same-as-prompt')[0]!
    expect(same.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(same)
    expect(labels()[0]).toBe('Review the diff')
    expect(
      (screen.getAllByTestId('composer-suggestion-label')[0] as HTMLInputElement).disabled
    ).toBe(true)
    expect(JSON.parse(onSave.mock.calls.at(-1)?.[0] as string)[0]).toMatchObject({ label: '' })
    const prompt = screen.getAllByTestId('composer-suggestion-prompt')[0]!
    fireEvent.change(prompt, { target: { value: 'Check the diff' } })
    expect(labels()[0]).toBe('Check the diff')
  })

  it('offers "Chats with messages" as when a badge shows', () => {
    render(<ComposerSuggestionsEditor value={STORED} onSave={vi.fn()} />)
    expect(screen.getAllByTestId('composer-suggestion-show-in')).toHaveLength(2)
    expect(SHOW_IN_LABELS).toContain('Chats with messages')
  })

  it('does not save a blur that changed nothing', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.blur(screen.getAllByTestId('composer-suggestion-prompt')[0]!)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('moves and removes rows, saving each change', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getAllByTestId('composer-suggestion-down')[0]!)
    expect(labels()).toEqual(['Plan', 'Review'])
    expect(lastSaved(onSave).map((s) => s.id)).toEqual(['b', 'a'])
    fireEvent.click(screen.getAllByTestId('composer-suggestion-remove')[0]!)
    expect(labels()).toEqual(['Review'])
    expect(lastSaved(onSave).map((s) => s.id)).toEqual(['a'])
  })

  it("keeps a half-typed row when its own save comes back, re-seeds on another's", () => {
    const onSave = vi.fn()
    const { rerender } = render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('composer-suggestion-add'))
    fireEvent.click(screen.getAllByTestId('composer-suggestion-remove')[0]!)
    const echo = onSave.mock.calls.at(-1)?.[0] as string
    rerender(<ComposerSuggestionsEditor value={echo} onSave={onSave} />)
    expect(rows()).toHaveLength(2) // "Plan" + the new, empty row
    rerender(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    expect(labels()).toEqual(['Review', 'Plan'])
  })

  it('locks every control while disabled', () => {
    render(<ComposerSuggestionsEditor value={STORED} disabled onSave={vi.fn()} />)
    expect((screen.getByTestId('composer-suggestion-add') as HTMLButtonElement).disabled).toBe(true)
    expect(
      (screen.getAllByTestId('composer-suggestion-label')[0] as HTMLInputElement).disabled
    ).toBe(true)
  })
})
