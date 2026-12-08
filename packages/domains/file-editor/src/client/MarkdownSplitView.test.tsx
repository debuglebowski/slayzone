// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

/** Every position the split view hands the source editor, in order. */
const positions: Array<{ line: number; col: number } | null | undefined> = []
let applyPosition: (() => void) | undefined

vi.mock('./CodeEditor', () => ({
  CodeEditor: (props: {
    goToPosition?: { line: number; col: number } | null
    onGoToPositionApplied?: () => void
  }) => {
    positions.push(props.goToPosition)
    applyPosition = props.onGoToPositionApplied
    return <div data-testid="code-editor" />
  }
}))

vi.mock('@slayzone/markdown/client', () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="preview">
      <h1 data-source-line="1">Title</h1>
      <p data-source-line="7">
        <span>{children}</span> <a href="https://example.test/docs">docs link</a>
      </p>
      <div>no source line</div>
    </div>
  )
}))

vi.mock('@slayzone/ui', () => ({
  useTheme: () => ({ editorThemeId: 'test-theme', contentVariant: 'dark' }),
  useAppearance: () => ({ notesReadability: 'compact', notesWidth: 'wide' }),
  getThemeEditorColors: () => ({
    background: '#000001',
    foreground: '#000002',
    heading: '#000003',
    link: '#000004',
    keyword: '#000005',
    selection: '#000006',
    comment: '#000007'
  })
}))

const { MarkdownSplitView } = await import('./MarkdownSplitView')

beforeEach(() => {
  vi.useFakeTimers()
  positions.length = 0
  applyPosition = undefined
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function view(over: Partial<Parameters<typeof MarkdownSplitView>[0]> = {}) {
  const props = {
    filePath: '/repo/README.md',
    content: 'first draft',
    onChange: () => {},
    onSave: () => {},
    onOpenLink: vi.fn(),
    ...over
  }
  return { props, ...render(<MarkdownSplitView {...props} />) }
}

describe('MarkdownSplitView', () => {
  it('shows initial content at once and follows edits only after a pause', () => {
    const { props, rerender } = view()
    expect(screen.getByTestId('preview').textContent).toContain('first draft')

    rerender(<MarkdownSplitView {...props} content="second" />)
    act(() => vi.advanceTimersByTime(100))
    rerender(<MarkdownSplitView {...props} content="second draft" />)
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getByTestId('preview').textContent).toContain('first draft')

    act(() => vi.advanceTimersByTime(150))
    expect(screen.getByTestId('preview').textContent).toContain('second draft')
  })

  it('wraps the preview in themed .mk-doc > .mk-doc-scroll > .mk-doc-body', () => {
    const { container } = view()
    const doc = container.querySelector('.mk-doc') as HTMLElement
    expect(doc.dataset.readability).toBe('compact')
    expect(doc.dataset.width).toBe('wide')
    expect(doc.style.getPropertyValue('--mk-link')).toBe('#000004')
    expect(doc.querySelector(':scope > .mk-doc-scroll > .mk-doc-body')).not.toBeNull()
  })

  it('clicking preview text jumps the editor to its source line, column 0', () => {
    const onGoToPositionApplied = vi.fn()
    view({ onGoToPositionApplied })
    fireEvent.click(screen.getByText('first draft'))
    expect(positions.at(-1)).toEqual({ line: 7, col: 0 })

    act(() => applyPosition?.())
    expect(positions.at(-1)).toBeNull()
    expect(onGoToPositionApplied).not.toHaveBeenCalled()
  })

  it('falls back to line 1 without a data-source-line ancestor', () => {
    view()
    fireEvent.click(screen.getByText('no source line'))
    expect(positions.at(-1)).toEqual({ line: 1, col: 0 })
  })

  it('a preview jump wins over the caller position; the caller one reports applied', () => {
    const onGoToPositionApplied = vi.fn()
    view({ goToPosition: { line: 40, col: 2 }, onGoToPositionApplied })
    expect(positions.at(-1)).toEqual({ line: 40, col: 2 })
    act(() => applyPosition?.())
    expect(onGoToPositionApplied).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByText('Title'))
    expect(positions.at(-1)).toEqual({ line: 1, col: 0 })
  })

  it('a link click opens through onOpenLink and never navigates', () => {
    const { props } = view()
    const link = screen.getByText('docs link')
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    act(() => {
      link.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(props.onOpenLink).toHaveBeenCalledWith('https://example.test/docs', 'external')
    expect(positions.every((p) => p == null)).toBe(true)
  })
})
