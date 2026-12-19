// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusTaskPage } from './taskPageFocus'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function page(html: string): HTMLElement {
  const root = document.createElement('section')
  root.innerHTML = html
  document.body.append(root)
  return root
}

describe('focusTaskPage', () => {
  it('prefers the question, then chat, then terminal, then a plain field', () => {
    const root = page(`
      <textarea id="plain"></textarea>
      <textarea class="xterm-helper-textarea" id="terminal"></textarea>
      <div data-chat-panel><textarea id="chat"></textarea></div>
      <div data-question-composer tabindex="-1" id="question"></div>`)
    for (const id of ['question', 'chat', 'terminal', 'plain']) {
      expect(focusTaskPage(root)).toBe(true)
      expect(document.activeElement?.id).toBe(id)
      document.activeElement?.remove()
    }
    expect(focusTaskPage(root)).toBe(false)
  })

  it.each(['inert', 'hidden', 'invisible'])(
    'skips an unavailable group (%s) before the live one',
    (attr) => {
      const root = page(`
      <div ${attr} data-chat-panel><textarea id="old"></textarea></div>
      <div data-chat-panel><textarea id="new"></textarea></div>`)
      if (attr === 'invisible') root.querySelector('#old')!.checkVisibility = () => false
      expect(focusTaskPage(root)).toBe(true)
      expect(document.activeElement?.id).toBe('new')
    }
  )

  it('falls through when a candidate exists but focus does not land', () => {
    const root = page(`
      <div data-question-composer tabindex="-1"></div>
      <div data-chat-panel><textarea disabled></textarea></div>
      <textarea class="xterm-helper-textarea" id="live"></textarea>`)
    vi.spyOn(
      root.querySelector<HTMLElement>('[data-question-composer]')!,
      'focus'
    ).mockImplementation(() => {})
    expect(focusTaskPage(root)).toBe(true)
    expect(document.activeElement?.id).toBe('live')
  })

  it('reports failure if a disabled composer is the only candidate', () => {
    expect(focusTaskPage(page('<textarea disabled></textarea>'))).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })

  it('a stale request cannot focus a page that is now leaving', () => {
    const root = page('<div data-chat-panel><textarea></textarea></div>')
    root.setAttribute('inert', '')
    expect(focusTaskPage(root)).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })

  it('a pending permission prompt can receive keys when the chat composer is unavailable', () => {
    const root = page(`
    <div data-chat-panel>
      <section data-prompt-dock tabindex="-1"></section>
      <textarea disabled></textarea>
    </div>`)
    expect(focusTaskPage(root)).toBe(true)
    expect(document.activeElement).toBe(root.querySelector('[data-prompt-dock]'))
  })
})
