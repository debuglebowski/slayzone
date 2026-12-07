// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { isOwnElement, layoutRootOf, ownElementOf } from './layoutRoot'

/** A view's strip holding a Portal panel that holds a task page's own layout. */
function nested() {
  const el = document.createElement('div')
  el.innerHTML = `
    <div id="view" data-layout-root>
      <div id="activity" data-panel-id="activity:1"><span id="a-text">a</span></div>
      <div id="portal" data-panel-id="portal:1">
        <header id="task-header">t</header>
        <div id="task" data-layout-root>
          <div id="terminal" data-panel-id="terminal"><span id="t-text">t</span></div>
        </div>
      </div>
    </div>
    <div id="outside"></div>
  `
  document.body.append(el)
  const q = (id: string) => el.querySelector(`#${id}`)!
  return q
}

describe('layout roots', () => {
  const q = nested()

  it('an element is in its nearest root', () => {
    expect(layoutRootOf(q('a-text'))).toBe(q('view'))
    expect(layoutRootOf(q('t-text'))).toBe(q('task'))
    expect(layoutRootOf(q('outside'))).toBeNull()
  })

  it('the outer layout sees a nested layout as part of the panel holding it', () => {
    expect(ownElementOf(q('a-text'), q('view'))).toBe(q('a-text'))
    expect(ownElementOf(q('task-header'), q('view'))).toBe(q('task-header'))
    expect(ownElementOf(q('t-text'), q('view'))).toBe(q('portal'))
    expect(ownElementOf(q('t-text'), q('task'))).toBe(q('t-text'))
    expect(ownElementOf(q('outside'), q('view'))).toBeNull()
  })

  it('own panels are those of this layout only', () => {
    expect(isOwnElement(q('portal'), q('view'))).toBe(true)
    expect(isOwnElement(q('terminal'), q('view'))).toBe(false)
    expect(isOwnElement(q('terminal'), q('task'))).toBe(true)
  })
})
