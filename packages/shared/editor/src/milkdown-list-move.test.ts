// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, serializerCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { gfm } from '@milkdown/preset-gfm'
import { history } from '@milkdown/plugin-history'
import { TextSelection } from '@milkdown/prose/state'
import type { EditorView } from '@milkdown/prose/view'
import { listItemMovePlugin } from './milkdown-list-move'

afterEach(() => {
  document.body.innerHTML = ''
})

async function mount(markdown: string) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, markdown)
    })
    .use(commonmark)
    .use(gfm)
    .use(history)
    .use(listItemMovePlugin)
    .create()
  const view = editor.action((ctx) => ctx.get(editorViewCtx))
  const toMarkdown = () => editor.action((ctx) => ctx.get(serializerCtx)(view.state.doc))
  return { editor, view, toMarkdown }
}

/** Put the caret `offset` chars into the first text node containing `needle`. */
function caretAt(view: EditorView, needle: string, offset = 0) {
  let target = -1
  view.state.doc.descendants((node, pos) => {
    if (target < 0 && node.isText && node.text?.includes(needle)) {
      target = pos + node.text.indexOf(needle) + offset
    }
  })
  if (target < 0) throw new Error(`text "${needle}" not found`)
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)))
}

function pressAlt(view: EditorView, key: 'ArrowUp' | 'ArrowDown'): boolean {
  const event = new KeyboardEvent('keydown', { key, altKey: true, bubbles: true })
  return view.someProp('handleKeyDown', (handler) => handler(view, event)) ?? false
}

const order = (md: string, words: string[]) => words.map((w) => md.indexOf(w))

describe('listItemMovePlugin', () => {
  it('Alt+ArrowDown moves the first of three items below the second', async () => {
    const { editor, view, toMarkdown } = await mount('- alpha\n- bravo\n- charlie')
    caretAt(view, 'alpha')
    expect(pressAlt(view, 'ArrowDown')).toBe(true)
    const [b, a, c] = order(toMarkdown(), ['bravo', 'alpha', 'charlie'])
    expect(b).toBeLessThan(a)
    expect(a).toBeLessThan(c)
    await editor.destroy()
  })

  it('Alt+ArrowUp on the first item is not handled and changes nothing', async () => {
    const { editor, view, toMarkdown } = await mount('- alpha\n- bravo')
    const before = toMarkdown()
    caretAt(view, 'alpha')
    expect(pressAlt(view, 'ArrowUp')).toBe(false)
    expect(toMarkdown()).toBe(before)
    await editor.destroy()
  })

  it('outside a list the key is not consumed', async () => {
    const { editor, view } = await mount('just a paragraph')
    caretAt(view, 'paragraph')
    expect(pressAlt(view, 'ArrowDown')).toBe(false)
    await editor.destroy()
  })

  it('keeps the caret at the same spot inside the moved item', async () => {
    const { editor, view } = await mount('- alpha\n- bravo\n- charlie')
    caretAt(view, 'charlie', 3)
    expect(pressAlt(view, 'ArrowUp')).toBe(true)
    const { $from } = view.state.selection
    expect($from.parent.textContent).toBe('charlie')
    expect($from.parentOffset).toBe(3)
    await editor.destroy()
  })

  it('moves a nested sub-list together with its parent item', async () => {
    const { editor, view, toMarkdown } = await mount(
      '- top\n- parent\n  - child one\n  - child two\n- last'
    )
    caretAt(view, 'parent')
    expect(pressAlt(view, 'ArrowUp')).toBe(true)
    const [p, c1, c2, t, l] = order(toMarkdown(), [
      'parent',
      'child one',
      'child two',
      'top',
      'last'
    ])
    expect(p).toBeLessThan(c1)
    expect(c1).toBeLessThan(c2)
    expect(c2).toBeLessThan(t)
    expect(t).toBeLessThan(l)
    await editor.destroy()
  })
})
