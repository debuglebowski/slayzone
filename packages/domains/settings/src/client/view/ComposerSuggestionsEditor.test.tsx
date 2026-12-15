// @vitest-environment jsdom
/**
 * The composer suggestions list editor (hub and project settings): each suggestion
 * is a card with its prompt, its badge (the prompt's first line until given its own
 * text) and when it shows; cards are added, removed and dragged into order. Saved as
 * the setting's JSON, a row without a prompt kept on screen only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { parseComposerSuggestions } from '@slayzone/terminal-contracts'
import { ComposerSuggestionsEditor, reorderSuggestions } from './ComposerSuggestionsEditor'

afterEach(cleanup)

const STORED = JSON.stringify([
  { id: 'a', label: 'Review', prompt: 'Review the diff', showIn: 'always' },
  { id: 'b', label: '', prompt: 'Make a plan', showIn: 'new-chat' }
])

const rows = () => screen.queryAllByTestId('composer-suggestion-row')
const badges = () => screen.getAllByTestId('composer-suggestion-badge').map((el) => el.textContent)
const prompts = () =>
  screen.getAllByTestId('composer-suggestion-prompt').map((el) => (el as HTMLTextAreaElement).value)
const lastSaved = (onSave: ReturnType<typeof vi.fn>) =>
  parseComposerSuggestions(onSave.mock.calls.at(-1)?.[0] as string)
const lastStored = (onSave: ReturnType<typeof vi.fn>) =>
  JSON.parse(onSave.mock.calls.at(-1)?.[0] as string) as Array<Record<string, string>>

describe('ComposerSuggestionsEditor', () => {
  it('shows each suggestion: its prompt and its badge', () => {
    render(<ComposerSuggestionsEditor value={STORED} onSave={vi.fn()} />)
    expect(prompts()).toEqual(['Review the diff', 'Make a plan'])
    expect(badges()).toEqual(['Review', 'Make a plan'])
  })

  it('says so when there are none', () => {
    render(<ComposerSuggestionsEditor value={null} onSave={vi.fn()} />)
    expect(screen.getByTestId('composer-suggestions-empty')).toBeTruthy()
  })

  it("an added card saves once it has a prompt; its badge is the prompt's first line", () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={null} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('composer-suggestion-add'))
    expect(rows()).toHaveLength(1)
    const prompt = screen.getByTestId('composer-suggestion-prompt')
    fireEvent.blur(prompt)
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(prompt, { target: { value: 'Run the tests\nthen report' } })
    expect(badges()).toEqual(['Run the tests'])
    fireEvent.blur(prompt)
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(lastStored(onSave)).toMatchObject([
      { label: '', prompt: 'Run the tests\nthen report', showIn: 'always' }
    ])
  })

  it('the badge takes its own text, and goes back to the prompt with "Use prompt"', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getAllByTestId('composer-suggestion-badge')[1]!)
    const input = screen.getByTestId('composer-suggestion-label') as HTMLInputElement
    expect(input.value).toBe('Make a plan')
    fireEvent.change(input, { target: { value: 'Plan' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(badges()).toEqual(['Review', 'Plan'])
    expect(lastStored(onSave)[1]).toMatchObject({ label: 'Plan' })

    fireEvent.click(screen.getAllByTestId('composer-suggestion-use-prompt')[1]!)
    expect(badges()).toEqual(['Review', 'Make a plan'])
    expect(lastStored(onSave)[1]).toMatchObject({ label: '' })
    // Only a badge with its own text offers it.
    expect(screen.getAllByTestId('composer-suggestion-use-prompt')).toHaveLength(1)
  })

  it('an emptied badge text goes back to the prompt; an unchanged one saves nothing', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getAllByTestId('composer-suggestion-badge')[0]!)
    let input = screen.getByTestId('composer-suggestion-label')
    fireEvent.blur(input)
    expect(badges()).toEqual(['Review', 'Make a plan'])
    // A badge that follows its prompt keeps following it.
    fireEvent.click(screen.getAllByTestId('composer-suggestion-badge')[1]!)
    fireEvent.blur(screen.getByTestId('composer-suggestion-label'))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('composer-suggestion-use-prompt')).toHaveLength(1)

    fireEvent.click(screen.getAllByTestId('composer-suggestion-badge')[0]!)
    input = screen.getByTestId('composer-suggestion-label')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.blur(input)
    expect(badges()).toEqual(['Review the diff', 'Make a plan'])
    expect(lastStored(onSave)[0]).toMatchObject({ label: '' })
  })

  it('"Shows in" picks always, new chat or chats with messages', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    const first = rows()[0]!
    const pick = (v: string) =>
      first.querySelector(`[data-testid="composer-suggestion-show-in-${v}"]`) as HTMLElement
    expect(pick('always').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(pick('has-messages'))
    expect(lastSaved(onSave)[0]?.showIn).toBe('has-messages')
    fireEvent.click(pick('new-chat'))
    expect(lastSaved(onSave)[0]?.showIn).toBe('new-chat')
  })

  it('removes a card, saving the change', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getAllByTestId('composer-suggestion-remove')[0]!)
    expect(prompts()).toEqual(['Make a plan'])
    expect(lastSaved(onSave).map((s) => s.id)).toEqual(['b'])
  })

  it('does not save a blur that changed nothing', () => {
    const onSave = vi.fn()
    render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.blur(screen.getAllByTestId('composer-suggestion-prompt')[0]!)
    expect(onSave).not.toHaveBeenCalled()
  })

  it("keeps a half-typed card when its own save comes back, re-seeds on another's", () => {
    const onSave = vi.fn()
    const { rerender } = render(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('composer-suggestion-add'))
    fireEvent.click(screen.getAllByTestId('composer-suggestion-remove')[0]!)
    const echo = onSave.mock.calls.at(-1)?.[0] as string
    rerender(<ComposerSuggestionsEditor value={echo} onSave={onSave} />)
    expect(rows()).toHaveLength(2) // "Make a plan" + the new, empty card
    rerender(<ComposerSuggestionsEditor value={STORED} onSave={onSave} />)
    expect(prompts()).toEqual(['Review the diff', 'Make a plan'])
  })

  it('locks every control while disabled', () => {
    render(<ComposerSuggestionsEditor value={STORED} disabled onSave={vi.fn()} />)
    const disabled = (id: string) =>
      (screen.getAllByTestId(id)[0] as HTMLButtonElement | HTMLTextAreaElement).disabled
    expect(disabled('composer-suggestion-add')).toBe(true)
    expect(disabled('composer-suggestion-prompt')).toBe(true)
    expect(disabled('composer-suggestion-badge')).toBe(true)
    expect(disabled('composer-suggestion-remove')).toBe(true)
    expect(disabled('composer-suggestion-show-in-new-chat')).toBe(true)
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

  it('moves the dragged card to where it was dropped', () => {
    expect(ids(reorderSuggestions(list, 'a', 'c'))).toEqual(['b', 'c', 'a'])
    expect(ids(reorderSuggestions(list, 'c', 'a'))).toEqual(['c', 'a', 'b'])
  })

  it('a drop on itself or on nothing keeps the order', () => {
    expect(reorderSuggestions(list, 'b', 'b')).toBe(list)
    expect(reorderSuggestions(list, 'b', null)).toBe(list)
    expect(reorderSuggestions(list, 'x', 'a')).toBe(list)
  })
})
