// @vitest-environment jsdom
/** The suggestion badges above the chat composer: one pill per suggestion; a click picks it. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComposerSuggestion } from '@slayzone/terminal-contracts'
import { ComposerSuggestionBadges } from './ComposerSuggestionBadges'

afterEach(cleanup)

const SUGGESTIONS: ComposerSuggestion[] = [
  { id: 'a', label: 'Review', prompt: 'Review the diff', showIn: 'always' },
  { id: 'b', label: 'Plan', prompt: 'Make a plan', showIn: 'new-chat' }
]

describe('ComposerSuggestionBadges', () => {
  it('renders a pill per suggestion, in order, with its prompt as the tooltip', () => {
    render(<ComposerSuggestionBadges suggestions={SUGGESTIONS} onPick={vi.fn()} />)
    const pills = screen.getAllByTestId('chat-composer-suggestion')
    expect(pills.map((p) => p.textContent)).toEqual(['Review', 'Plan'])
    expect(pills.map((p) => p.getAttribute('title'))).toEqual(['Review the diff', 'Make a plan'])
    expect(pills.map((p) => p.getAttribute('data-suggestion-id'))).toEqual(['a', 'b'])
  })

  it('hands the clicked suggestion to onPick', () => {
    const onPick = vi.fn()
    render(<ComposerSuggestionBadges suggestions={SUGGESTIONS} onPick={onPick} />)
    fireEvent.click(screen.getAllByTestId('chat-composer-suggestion')[1]!)
    expect(onPick).toHaveBeenCalledWith(SUGGESTIONS[1])
  })

  it('renders nothing without suggestions', () => {
    render(<ComposerSuggestionBadges suggestions={[]} onPick={vi.fn()} />)
    expect(screen.queryByTestId('chat-composer-suggestions')).toBeNull()
  })
})
