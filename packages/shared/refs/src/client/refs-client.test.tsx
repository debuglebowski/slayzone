// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import {
  RefAnchor,
  RefChip,
  RefOpenerContext,
  RefRendererContext,
  RefText,
  type RefRendererProps
} from './index'

afterEach(cleanup)

/** A renderer that names what it got (domains provide the real chips). */
function Chip({ target, label, fallback }: RefRendererProps) {
  if (target.ref === 'ffffffff') return <>{fallback}</>
  return (
    <span data-testid="chip" data-kind={target.kind} data-ref={target.ref}>
      {label ?? `chip:${target.kind}:${target.ref}`}
    </span>
  )
}
const renderChip = (props: RefRendererProps) => <Chip {...props} />

describe('RefText (plain text)', () => {
  it('shows references as chips, code as written', () => {
    const { getAllByTestId, container } = render(
      <RefRendererContext value={renderChip}>
        <RefText text={'From task:1a2b3c4d and artifact:abcdef12? `task:abcdef12`'} />
      </RefRendererContext>
    )
    expect(getAllByTestId('chip').map((c) => [c.dataset.kind, c.dataset.ref])).toEqual([
      ['task', '1a2b3c4d'],
      ['artifact', 'abcdef12']
    ])
    expect(container.textContent).toBe(
      'From chip:task:1a2b3c4d and chip:artifact:abcdef12? `task:abcdef12`'
    )
  })

  it('a reference nothing knows, or no renderer: the text as written', () => {
    const text = 'See task:ffffffff and task:1a2b3c4d.'
    const withRenderer = render(
      <RefRendererContext value={renderChip}>
        <RefText text={text} />
      </RefRendererContext>
    )
    expect(withRenderer.container.textContent).toBe('See task:ffffffff and chip:task:1a2b3c4d.')
    cleanup()
    expect(render(<RefText text={text} />).container.textContent).toBe(text)
  })

  it('passes prose through the host text renderer (search highlights)', () => {
    const { container } = render(
      <RefText text="a task:1a2b3c4d b" renderText={(s) => <mark>{s}</mark>} />
    )
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      'a ',
      'task:1a2b3c4d',
      ' b'
    ])
  })
})

describe('RefAnchor (a link in rendered markdown)', () => {
  it('a reference link renders through the renderer, keeping an explicit label', () => {
    const { getAllByTestId } = render(
      <RefRendererContext value={renderChip}>
        <RefAnchor href="slayzone://project/abcdef12">the project</RefAnchor>
        <RefAnchor href="https://github.com/acme/app/pull/42">
          https://github.com/acme/app/pull/42
        </RefAnchor>
        <RefAnchor
          href="slayzone://task/1a2b3c4d"
          data-ref-kind="task"
          data-ref="1a2b3c4d"
          data-ref-bare="true"
        >
          task:1a2b3c4d
        </RefAnchor>
      </RefRendererContext>
    )
    expect(getAllByTestId('chip').map((c) => [c.dataset.kind, c.textContent])).toEqual([
      ['project', 'the project'],
      // An autolinked URL is bare: the chip names it.
      ['pr', 'chip:pr:42'],
      ['task', 'chip:task:1a2b3c4d']
    ])
  })

  it('without a renderer: bare references are text, explicit links stay links', () => {
    const { container } = render(
      <>
        <RefAnchor
          href="slayzone://task/1a2b3c4d"
          data-ref-kind="task"
          data-ref="1a2b3c4d"
          data-ref-bare="true"
        >
          task:1a2b3c4d
        </RefAnchor>{' '}
        <RefAnchor href="slayzone://task/1a2b3c4d">it</RefAnchor>{' '}
        <RefAnchor href="https://example.com/docs">docs</RefAnchor>
      </>
    )
    expect(container.textContent).toBe('task:1a2b3c4d it docs')
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'slayzone://task/1a2b3c4d',
      'https://example.com/docs'
    ])
  })
})

describe('RefChip', () => {
  it('opens its target through the host opener (⌘ = in the background)', () => {
    const open = vi.fn()
    const { getByRole } = render(
      <RefOpenerContext value={open}>
        <RefChip target={{ kind: 'task', ref: 'abc' }} label="Fix it" title="Fix it · Running" />
      </RefOpenerContext>
    )
    const chip = getByRole('link')
    expect(chip.dataset.refOpens).toBe('self')
    expect(chip.getAttribute('href')).toBe('slayzone://task/abc')
    fireEvent.click(chip)
    fireEvent.click(chip, { metaKey: true })
    expect(open.mock.calls).toEqual([
      [{ kind: 'task', ref: 'abc' }, { background: false }],
      [{ kind: 'task', ref: 'abc' }, { background: true }]
    ])
  })

  it('a tint colours the chip by --k; without one it stays neutral', () => {
    const { getAllByRole } = render(
      <>
        <RefChip target={{ kind: 'task', ref: 'a' }} label="a" tint="#f97316" />
        <RefChip target={{ kind: 'task', ref: 'b' }} label="b" />
      </>
    )
    const [tinted, plain] = getAllByRole('link')
    expect(tinted.style.getPropertyValue('--k')).toBe('#f97316')
    expect(tinted.dataset.refTint).toBe('')
    expect(plain.style.getPropertyValue('--k')).toBe('')
    expect(plain.dataset.refTint).toBeUndefined()
  })

  it('without an opener, leaves the click to the host', () => {
    const { getByRole } = render(<RefChip target={{ kind: 'task', ref: 'abc' }} label="x" />)
    expect(getByRole('link').dataset.refOpens).toBeUndefined()
  })
})
