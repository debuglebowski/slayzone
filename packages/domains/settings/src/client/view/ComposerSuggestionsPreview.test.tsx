// @vitest-environment jsdom
/**
 * The composer suggestions preview: a mock chat showing which badges appear in a new
 * chat and which in one with messages.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ComposerSuggestionsPreview } from './ComposerSuggestionsPreview'

afterEach(cleanup)

const STORED = JSON.stringify([
  { id: 'a', label: 'Review', prompt: 'Review the diff', showIn: 'always' },
  { id: 'b', label: 'Plan', prompt: 'Make a plan', showIn: 'new-chat' },
  { id: 'c', label: 'Wrap up', prompt: 'Wrap it up', showIn: 'has-messages' }
])

const badges = () => screen.queryAllByTestId('chat-composer-suggestion').map((b) => b.textContent)

describe('ComposerSuggestionsPreview', () => {
  it('starts as a new chat: its badges, no messages', () => {
    render(<ComposerSuggestionsPreview value={STORED} />)
    expect(badges()).toEqual(['Review', 'Plan'])
    expect(screen.queryAllByTestId('composer-suggestions-preview-message')).toHaveLength(0)
  })

  it('switched to a chat with messages, shows that chat and its badges', () => {
    render(<ComposerSuggestionsPreview value={STORED} />)
    fireEvent.click(screen.getByTestId('composer-suggestions-preview-state-has-messages'))
    expect(badges()).toEqual(['Review', 'Wrap up'])
    expect(screen.getAllByTestId('composer-suggestions-preview-message').length).toBeGreaterThan(0)
  })

  it('says so when no badge shows in that chat', () => {
    render(<ComposerSuggestionsPreview value={null} />)
    expect(screen.getByTestId('composer-suggestions-preview-none')).toBeTruthy()
  })

  it('is inert: a badge cannot be clicked or focused', () => {
    render(<ComposerSuggestionsPreview value={STORED} />)
    expect(screen.getByTestId('composer-suggestions-preview-chat').hasAttribute('inert')).toBe(true)
  })
})
