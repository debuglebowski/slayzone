// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import { ChatMarkdown } from './ChatMarkdown'
import { ChatLinkedText } from './ChatLinkedText'

afterEach(cleanup)

// Radix positions tooltips with ResizeObserver; jsdom has none.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

const md = (markdown: string) =>
  render(
    <TooltipProvider>
      <ChatMarkdown>{markdown}</ChatMarkdown>
    </TooltipProvider>
  ).container

describe('ChatMarkdown links', () => {
  it('a bare URL is a chip with its short form; the href is the URL', () => {
    const a = md('See https://github.com/vercel/next.js/issues/58421 now').querySelector('a')
    expect(a?.dataset.chatLink).toBe('github')
    expect(a?.getAttribute('href')).toBe('https://github.com/vercel/next.js/issues/58421')
    expect(a?.textContent).toBe('vercel/next.js#58421')
    expect(a?.querySelector('img')?.getAttribute('src')).toBe('https://github.com/favicon.ico')
  })

  it('the tooltip is the full URL alone', async () => {
    const url = 'https://github.com/vercel/next.js/issues/58421'
    const a = md(`See ${url}`).querySelector('a') as HTMLElement
    fireEvent.focus(a)
    const tip = await screen.findByRole('tooltip')
    expect(tip.textContent).toBe(url)
  })

  it('a labelled link is a chip with its own text', () => {
    const a = md('[the tracker](https://linear.app/acme/issue/ENG-1/x)').querySelector('a')
    expect(a?.dataset.chatLink).toBe('linear')
    expect(a?.textContent).toBe('the tracker')
  })

  it('a code span holding only a URL is a bare chip, not code', () => {
    const c = md('staging: `https://staging.example.com/app?build=8812`')
    expect(c.querySelector('code')).toBeNull()
    const a = c.querySelector('a')
    expect(a?.dataset.chatLink).toBe('web')
    expect(a?.textContent).toBe('staging.example.com/app')
  })

  it('a URL inside longer code stays code, linked inline', () => {
    const a = md('run `curl https://a.com/health -v`').querySelector('code a')
    expect(a?.getAttribute('href')).toBe('https://a.com/health')
    expect(a?.hasAttribute('data-chat-link')).toBe(false)
    expect(a?.className).toContain('text-link')
    expect(a?.closest('code')?.textContent).toBe('curl https://a.com/health -v')
  })

  it('a file link is a file chip; code blocks keep URLs as text', () => {
    const c = md('[layout](src/app/layout.tsx#L42)\n\n```\nhttps://a.com\n```')
    expect(c.querySelector('a')?.dataset.chatLink).toBe('file')
    expect(c.querySelector('pre a')).toBeNull()
  })

  it('app references, thread links and image links are not link chips', () => {
    const c = md(
      'task:1a2b3c4d and [back](#chat-thread:abc) and [![b](https://x.com/b.png)](https://x.com)'
    )
    expect(c.querySelector('[data-chat-link]')).toBeNull()
    expect(c.querySelector('a[href="#chat-thread:abc"]')?.className).toContain('text-link')
  })
})

describe('ChatLinkedText', () => {
  it('chips the URLs in plain text, drawing the rest with renderText', () => {
    const c = render(
      <TooltipProvider>
        <ChatLinkedText
          text="look at https://www.figma.com/design/k/Chat-redesign, then reply"
          renderText={(s) => <mark>{s}</mark>}
        />
      </TooltipProvider>
    ).container
    expect([...c.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      'look at ',
      ', then reply'
    ])
    expect(c.querySelector('a')?.dataset.chatLink).toBe('figma')
    expect(c.querySelector('a')?.textContent).toBe('Chat redesign')
  })

  it('text without URLs is drawn whole', () => {
    const c = render(
      <ChatLinkedText text="no links" renderText={(s) => <mark>{s}</mark>} />
    ).container
    expect(c.innerHTML).toBe('<mark>no links</mark>')
  })
})
