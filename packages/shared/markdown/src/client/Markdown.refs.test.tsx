// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { RefRendererContext, type RefRendererProps } from '@slayzone/refs/client'
import { GhMarkdown } from './GhMarkdown'
import { Markdown } from './Markdown'

afterEach(cleanup)

const ID = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'

/** A renderer that names what it got (the app provides the real chips). */
function Chip({ target, label, fallback }: RefRendererProps) {
  if (target.ref === 'ffffffff') return <>{fallback}</>
  return (
    <span data-testid="chip" data-kind={target.kind} data-ref={target.ref}>
      {label ?? `chip:${target.kind}:${target.ref}`}
    </span>
  )
}
const renderChip = (props: RefRendererProps) => <Chip {...props} />

function renderMessage(markdown: string, withRenderer = true) {
  const md = <GhMarkdown>{markdown}</GhMarkdown>
  return render(
    withRenderer ? <RefRendererContext value={renderChip}>{md}</RefRendererContext> : md
  )
}

const chips = (els: HTMLElement[]) => els.map((c) => [c.dataset.kind, c.dataset.ref, c.textContent])

describe('references in rendered markdown', () => {
  it('renders references in prose as chips', () => {
    const { getAllByTestId } = renderMessage(
      `Split into task:1a2b3c4d and **${ID}**; see [the parent](slayzone://task/abcdef12), ` +
        'artifact:0f0f0f0f, [the plan](artifact:12345678) and https://github.com/acme/app/pull/42.'
    )
    expect(chips(getAllByTestId('chip'))).toEqual([
      ['task', '1a2b3c4d', 'chip:task:1a2b3c4d'],
      ['task', ID, `chip:task:${ID}`],
      // An explicit link keeps its own label.
      ['task', 'abcdef12', 'the parent'],
      ['artifact', '0f0f0f0f', 'chip:artifact:0f0f0f0f'],
      ['artifact', '12345678', 'the plan'],
      // An autolinked PR URL is bare.
      ['pr', '42', 'chip:pr:42']
    ])
  })

  it('never touches code, other links or raw HTML', () => {
    const { container, queryAllByTestId } = renderMessage(
      [
        'Inline `task:1a2b3c4d` stays code.',
        '',
        '```',
        `slay tasks view task:1a2b3c4d ${ID}`,
        '```',
        '',
        '    indented task:abcdef12',
        '',
        '[task:1a2b3c4d](https://example.com/task:1a2b3c4d) and https://example.com/1a2b3c4d',
        '',
        '<a href="https://x.dev">task:deadbeef</a> <code>task:deadbeef</code>'
      ].join('\n')
    )
    expect(queryAllByTestId('chip')).toHaveLength(0)
    expect(container.querySelectorAll('code').length).toBeGreaterThanOrEqual(3)
    expect(container.textContent).toContain('Inline task:1a2b3c4d stays code.')
    expect(
      container.querySelector('a[href="https://example.com/task:1a2b3c4d"]')?.textContent
    ).toBe('task:1a2b3c4d')
  })

  it('leaves a reference to nothing known as written', () => {
    const { container, queryAllByTestId } = renderMessage('Unknown task:ffffffff here.')
    expect(queryAllByTestId('chip')).toHaveLength(0)
    expect(container.textContent).toBe('Unknown task:ffffffff here.')
    expect(container.querySelector('a')).toBeNull()
  })

  it('without a renderer: bare references stay text, app links stay links', () => {
    const { container } = renderMessage(
      'See task:1a2b3c4d and [it](slayzone://task/1a2b3c4d).',
      false
    )
    expect(container.textContent).toBe('See task:1a2b3c4d and it.')
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'slayzone://task/1a2b3c4d'
    ])
  })

  it('refs={false}: references stay text', () => {
    const { container, queryAllByTestId } = render(
      <RefRendererContext value={renderChip}>
        <Markdown refs={false}>
          {'See task:1a2b3c4d and https://github.com/acme/app/pull/42'}
        </Markdown>
      </RefRendererContext>
    )
    expect(queryAllByTestId('chip')).toHaveLength(0)
    expect(container.querySelector('a')?.getAttribute('href')).toBe(
      'https://github.com/acme/app/pull/42'
    )
  })

  it('other links render as before', () => {
    const { container } = renderMessage('[docs](https://example.com/docs)')
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/docs')
  })
})
