// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@slayzone/ui'
import { ChatMarkdown } from './ChatMarkdown'

afterEach(cleanup)

const markdown = (source: string) =>
  render(
    <TooltipProvider>
      <ChatMarkdown>{source}</ChatMarkdown>
    </TooltipProvider>
  ).container

describe('plain-text lists in chat', () => {
  it.each(['• ', '– ', '•\u00a0', '-\u00a0'])(
    'renders email lines starting with %j as one list',
    (marker) => {
      const items = ['Plan the pilot', 'Review access', 'Set dates', 'Send the proposal']
      const lines = items.map((item) => marker + item)
      const body = markdown(['What we agreed:', ...lines, 'Thanks!'].join('\r\n'))
      expect(body.querySelectorAll('ul')).toHaveLength(1)
      expect([...body.querySelectorAll('li')].map((item) => item.textContent)).toEqual(items)
      expect([...body.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
        'What we agreed:',
        'Thanks!'
      ])
    }
  )

  it('keeps inline formatting and chat links, including in a quoted email with hard breaks', () => {
    const body = markdown('> • **Check** the draft  \n> • [Share it](https://example.com/draft)')
    expect(body.querySelector('blockquote ul > li strong')?.textContent).toBe('Check')
    expect(body.querySelector('li a[data-chat-link]')?.getAttribute('href')).toBe(
      'https://example.com/draft'
    )
    expect(body.querySelector('li br')).toBeNull()
  })

  it('leaves normal wrapping, inline separators and a lone signature dash alone', () => {
    const body = markdown('Updates • Monday\n**A** • B\n– Sara')
    expect(body.querySelector('ul, br')).toBeNull()
    expect(body.querySelector('p')?.textContent).toBe('Updates • Monday\nA • B\n– Sara')
  })

  it('keeps indented continuations with their items and a signature outside the list', () => {
    const body = markdown('• Plan the pilot\n  with **Sam**\n• Review access\n  by Friday\n– Sara')
    const items = [...body.querySelectorAll('li')]
    expect(items.map((item) => item.textContent?.replace(/\s+/g, ' '))).toEqual([
      'Plan the pilot with Sam',
      'Review access by Friday'
    ])
    expect(items[0].querySelector('strong')?.textContent).toBe('Sam')
    expect(body.querySelector('p')?.textContent).toBe('– Sara')
  })

  it('does not turn a sign-off directly after a list into a third item', () => {
    const body = markdown('• First\n• Second\n– Sara')
    expect(body.querySelectorAll('li')).toHaveLength(2)
    expect(body.querySelector('p')?.textContent).toBe('– Sara')
  })

  it('keeps code literal and existing Markdown lists intact', () => {
    const body = markdown(
      '```text\n• first\n• second\n```\n\n`• one` and `• two`\n\n- first\n  - nested'
    )
    expect(body.querySelector('pre code')?.textContent).toBe('• first\n• second\n')
    expect(body.querySelector('p code')?.textContent).toBe('• one')
    expect(body.querySelectorAll('li')).toHaveLength(2)
    expect(body.querySelector('li li')?.textContent).toBe('nested')
  })
})
