// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  toggleEmphasisCommand,
  toggleStrongCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand
} from '@milkdown/preset-commonmark'
import { EditorToolbar } from './EditorToolbar'
import { toggleTaskListCommand } from './editor-commands'
import { emptyFormatState } from './rich-text-editor.constants'

afterEach(cleanup)

const EXPECTED = [
  ['Bold', toggleStrongCommand.key, 'bold'],
  ['Italic', toggleEmphasisCommand.key, 'italic'],
  ['Bullet list', wrapInBulletListCommand.key, 'bulletList'],
  ['Ordered list', wrapInOrderedListCommand.key, 'orderedList'],
  ['Checkbox list', toggleTaskListCommand.key, 'taskList']
] as const

describe('EditorToolbar', () => {
  it('renders the five buttons in order with matching title + aria-label', () => {
    render(<EditorToolbar formatState={emptyFormatState} onCommand={() => {}} />)
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(EXPECTED.map((e) => e[0]))
    for (const b of buttons) {
      expect(b.getAttribute('title')).toBe(b.getAttribute('aria-label'))
      expect(b.getAttribute('type')).toBe('button')
    }
  })

  it.each(EXPECTED)('%s emits its command key', (label, key) => {
    const onCommand = vi.fn()
    render(<EditorToolbar formatState={emptyFormatState} onCommand={onCommand} />)
    fireEvent.click(screen.getByRole('button', { name: label }))
    expect(onCommand).toHaveBeenCalledExactlyOnceWith(key)
  })

  it('pressing a button does not take focus from the editor', () => {
    render(<EditorToolbar formatState={emptyFormatState} onCommand={() => {}} />)
    for (const b of screen.getAllByRole('button')) {
      // fireEvent returns false when the default (focusing the button) was prevented.
      expect(fireEvent.mouseDown(b)).toBe(false)
    }
  })

  it.each(EXPECTED)('%s shows active styling only when its flag is set', (label, _key, flag) => {
    render(
      <EditorToolbar formatState={{ ...emptyFormatState, [flag]: true }} onCommand={() => {}} />
    )
    for (const [other] of EXPECTED) {
      const btn = screen.getByRole('button', { name: other })
      expect(btn.classList.contains('bg-accent')).toBe(other === label)
    }
  })
})
