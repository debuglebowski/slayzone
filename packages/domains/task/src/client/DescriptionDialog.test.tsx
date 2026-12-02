// @vitest-environment jsdom
// Closing the full-screen description saves what was typed: the editor reports edits
// late (its listener debounces), so a close right after typing must report it first.
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { editorViewCtx, type Editor } from '@milkdown/core'

const editorRef: { current: Editor | null } = { current: null }
vi.mock('@slayzone/editor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@slayzone/editor')>()
  const { RichTextEditor } = actual
  return {
    ...actual,
    RichTextEditor: (props: React.ComponentProps<typeof RichTextEditor>) => (
      <RichTextEditor
        {...props}
        editorRef={{
          get current() {
            return props.editorRef?.current ?? null
          },
          set current(e) {
            if (props.editorRef) props.editorRef.current = e
            editorRef.current = e
          }
        }}
      />
    )
  }
})

const { DescriptionDialog } = await import('./DescriptionDialog')

afterEach(cleanup)

it('closing right after typing reports the edit, then saves', async () => {
  const events: string[] = []
  const onChange = vi.fn((md: string) => events.push(`change:${md.trim()}`))
  const onSave = vi.fn(() => events.push('save'))
  render(
    <DescriptionDialog open onOpenChange={() => {}} value="" onChange={onChange} onSave={onSave} />
  )
  await waitFor(() => expect(editorRef.current).not.toBeNull())
  const view = editorRef.current!.ctx.get(editorViewCtx)
  await waitFor(() => expect(document.activeElement).toBe(view.dom))

  act(() => {
    view.dispatch(view.state.tr.insertText('Typed then closed', 1))
  })
  fireEvent.keyDown(view.dom, { key: 'Escape' })

  expect(events).toEqual(['change:Typed then closed', 'save'])
})
