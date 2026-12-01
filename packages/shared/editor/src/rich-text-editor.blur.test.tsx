// @vitest-environment jsdom
// Saving on blur: Milkdown reports edits late (its listener debounces), so a blur
// right after typing came before the edit and saved the old text. On blur the editor
// reports a pending edit first, then calls onBlur with what it holds.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { editorViewCtx, type Editor } from '@milkdown/core'
import { RichTextEditor } from './rich-text-editor'

afterEach(cleanup)

describe('RichTextEditor blur', () => {
  it('reports an edit typed just before the blur, then blurs with it', async () => {
    const editorRef: { current: Editor | null } = { current: null }
    const events: string[] = []
    const onChange = vi.fn((md: string) => events.push(`change:${md.trim()}`))
    const onBlur = vi.fn((md: string) => events.push(`blur:${md.trim()}`))
    render(<RichTextEditor value="" onChange={onChange} onBlur={onBlur} editorRef={editorRef} />)
    await waitFor(() => expect(editorRef.current).not.toBeNull())
    const view = editorRef.current!.ctx.get(editorViewCtx)

    act(() => {
      view.dispatch(view.state.tr.insertText('Typed then left', 1))
      view.dom.dispatchEvent(new FocusEvent('blur'))
    })

    expect(events).toEqual(['change:Typed then left', 'blur:Typed then left'])
    // The listener's late report of the same edit is not a second change.
    await new Promise((r) => setTimeout(r, 400))
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

describe('RichTextEditor teardown', () => {
  it('reports an edit the listener had not yet reported when it unmounts', async () => {
    const editorRef: { current: Editor | null } = { current: null }
    const onChange = vi.fn()
    const { unmount } = render(
      <RichTextEditor value="" onChange={onChange} editorRef={editorRef} />
    )
    await waitFor(() => expect(editorRef.current).not.toBeNull())
    const view = editorRef.current!.ctx.get(editorViewCtx)

    act(() => {
      view.dispatch(view.state.tr.insertText('Typed then closed', 1))
    })
    unmount()

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].trim()).toBe('Typed then closed')
  })
})
