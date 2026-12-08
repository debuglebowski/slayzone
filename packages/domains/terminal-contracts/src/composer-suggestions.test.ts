import { describe, expect, it } from 'vitest'
import {
  type ComposerSuggestion,
  type ComposerSuggestionsChatState,
  parseComposerSuggestions,
  serializeComposerSuggestions,
  visibleComposerSuggestions
} from './composer-suggestions'

const always: ComposerSuggestion = {
  id: 'a',
  label: 'Review',
  prompt: 'Review it',
  showIn: 'always'
}
const fresh: ComposerSuggestion = { id: 'n', label: 'Plan', prompt: 'Plan it', showIn: 'new-chat' }
const later: ComposerSuggestion = { id: 'b', label: 'Test', prompt: 'Test it', showIn: 'always' }
const LIST = [fresh, always, later]

const idle: ComposerSuggestionsChatState = {
  hasMessages: false,
  busy: false,
  blocked: false,
  questionOpen: false
}

describe('visibleComposerSuggestions', () => {
  it('a new chat shows every badge, in the configured order', () => {
    expect(visibleComposerSuggestions(LIST, idle)).toEqual([fresh, always, later])
  })

  it('once the chat has messages, only the "always" badges stay', () => {
    expect(visibleComposerSuggestions(LIST, { ...idle, hasMessages: true })).toEqual([
      always,
      later
    ])
  })

  it('none while the agent is busy', () => {
    expect(visibleComposerSuggestions(LIST, { ...idle, busy: true })).toEqual([])
    expect(visibleComposerSuggestions(LIST, { ...idle, hasMessages: true, busy: true })).toEqual([])
  })

  it('none while the composer is blocked (hidden, loading, session ended)', () => {
    expect(visibleComposerSuggestions(LIST, { ...idle, blocked: true })).toEqual([])
  })

  it('none while the agent waits for an answer (prompt or plan review)', () => {
    expect(visibleComposerSuggestions(LIST, { ...idle, questionOpen: true })).toEqual([])
  })

  it('an empty list shows nothing', () => {
    expect(visibleComposerSuggestions([], idle)).toEqual([])
  })
})

describe('parseComposerSuggestions', () => {
  it('reads what serialize wrote', () => {
    expect(parseComposerSuggestions(serializeComposerSuggestions(LIST))).toEqual(LIST)
  })

  it('anything but a JSON array reads as none', () => {
    expect(parseComposerSuggestions(null)).toEqual([])
    expect(parseComposerSuggestions(undefined)).toEqual([])
    expect(parseComposerSuggestions('')).toEqual([])
    expect(parseComposerSuggestions('not json')).toEqual([])
    expect(parseComposerSuggestions('{"a":1}')).toEqual([])
  })

  it('drops entries without a prompt; a missing label falls back to the prompt', () => {
    const raw = JSON.stringify([
      { id: 'x', label: 'Empty', prompt: '   ' },
      { id: 'y', prompt: 'Summarize the changes so far\nthen list next steps' },
      'nope',
      null
    ])
    expect(parseComposerSuggestions(raw)).toEqual([
      {
        id: 'y',
        label: 'Summarize the changes so far',
        prompt: 'Summarize the changes so far\nthen list next steps',
        showIn: 'always'
      }
    ])
  })

  it('an unknown showIn is "always"; missing and repeated ids are made unique', () => {
    const raw = JSON.stringify([
      { label: 'A', prompt: 'a', showIn: 'sometimes' },
      { id: 'd', label: 'B', prompt: 'b', showIn: 'new-chat' },
      { id: 'd', label: 'C', prompt: 'c' }
    ])
    const parsed = parseComposerSuggestions(raw)
    expect(parsed.map((s) => s.showIn)).toEqual(['always', 'new-chat', 'always'])
    expect(new Set(parsed.map((s) => s.id)).size).toBe(3)
  })
})

describe('serializeComposerSuggestions', () => {
  it('leaves out rows without a prompt and trims text', () => {
    const value = serializeComposerSuggestions([
      { id: '1', label: '  Go ', prompt: ' go now ', showIn: 'always' },
      { id: '2', label: 'Half typed', prompt: '', showIn: 'new-chat' }
    ])
    expect(JSON.parse(value)).toEqual([
      { id: '1', label: 'Go', prompt: 'go now', showIn: 'always' }
    ])
  })
})
