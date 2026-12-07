// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { isPanelHeaderGrab } from './panelHeaderDrag'

function frame(html: string): HTMLElement {
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.append(el)
  return el
}

describe('isPanelHeaderGrab', () => {
  const f = frame(`
    <div data-panel-header>
      <span id="title">Claude Chat</span>
      <button id="btn"><svg id="icon"></svg></button>
      <div role="tab" id="tab">Tab</div>
      <input id="field" />
      <div data-no-panel-drag><span id="opt-out">x</span></div>
    </div>
    <div id="body"><button id="body-btn">b</button></div>
  `)
  const el = (id: string) => f.querySelector(`#${id}`)

  it('the bare header and its text grab the panel', () => {
    expect(isPanelHeaderGrab(f.querySelector('[data-panel-header]'), f)).toBe(true)
    expect(isPanelHeaderGrab(el('title'), f)).toBe(true)
  })

  it('controls in the header keep their own press', () => {
    for (const id of ['btn', 'icon', 'tab', 'field', 'opt-out']) {
      expect(isPanelHeaderGrab(el(id), f), id).toBe(false)
    }
  })

  it('the panel body never grabs', () => {
    expect(isPanelHeaderGrab(el('body'), f)).toBe(false)
    expect(isPanelHeaderGrab(el('body-btn'), f)).toBe(false)
  })

  it("a header of a panel inside this one (a Portal's task page) grabs that one only", () => {
    const outer = frame(`
      <div data-panel-id="portal:1">
        <header data-panel-header><span id="task-title">Task</span></header>
        <div data-panel-id="terminal"><div data-panel-header><span id="inner">a</span></div></div>
      </div>
    `)
    const portal = outer.querySelector<HTMLElement>('[data-panel-id="portal:1"]')!
    const inner = outer.querySelector<HTMLElement>('[data-panel-id="terminal"]')!
    expect(isPanelHeaderGrab(outer.querySelector('#task-title'), portal)).toBe(true)
    expect(isPanelHeaderGrab(outer.querySelector('#inner'), portal)).toBe(false)
    expect(isPanelHeaderGrab(outer.querySelector('#inner'), inner)).toBe(true)
  })

  it('a header of another frame does not grab this one', () => {
    const other = frame('<div data-panel-header><span id="other">o</span></div>')
    expect(isPanelHeaderGrab(other.querySelector('#other'), f)).toBe(false)
    expect(isPanelHeaderGrab(null, f)).toBe(false)
  })
})
