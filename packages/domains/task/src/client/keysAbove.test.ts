// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { somethingAbove } from './keysAbove'

const key = (k: string): KeyboardEvent => new KeyboardEvent('keydown', { key: k })

/** A Radix popper (popover, menu, select) as portaled: wrapper > content. */
function popper(role: string, focusable = false): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.setAttribute('data-radix-popper-content-wrapper', '')
  const content = document.createElement('div')
  content.setAttribute('role', role)
  content.setAttribute('data-state', 'open')
  if (focusable) content.tabIndex = -1
  wrapper.append(content)
  document.body.append(wrapper)
  return content
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('somethingAbove', () => {
  it('nothing open: nothing above', () => {
    expect(somethingAbove()).toBe(false)
    expect(somethingAbove(key('h'))).toBe(false)
  })

  it('a dialog or Settings is above for every key', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-state', 'open')
    document.body.append(dialog)
    expect(somethingAbove(key('h'))).toBe(true)
    dialog.remove()
    const settings = document.createElement('div')
    settings.setAttribute('data-testid', 'settings-view')
    document.body.append(settings)
    expect(somethingAbove(key('h'))).toBe(true)
  })

  it('a menu or select list is above', () => {
    popper('menu')
    expect(somethingAbove(key('h'))).toBe(true)
    document.body.innerHTML = ''
    popper('listbox')
    expect(somethingAbove(key('h'))).toBe(true)
  })

  it('a popover holding no focus (a hover card) is above only for Esc', () => {
    popper('dialog')
    expect(somethingAbove(key('h'))).toBe(false)
    expect(somethingAbove(key('?'))).toBe(false)
    expect(somethingAbove(key('Escape'))).toBe(true)
    // A press or a focus change asks without a key: any open popover counts.
    expect(somethingAbove()).toBe(true)
  })

  it('a popover holding focus is above for every key', () => {
    popper('dialog', true).focus()
    expect(somethingAbove(key('h'))).toBe(true)
  })

  it('one not rendered (a hidden tab’s) is above nothing', () => {
    const content = popper('menu')
    const wrapper = content.parentElement as HTMLElement
    wrapper.checkVisibility = () => false
    expect(somethingAbove(key('h'))).toBe(false)
    expect(somethingAbove()).toBe(false)
  })
})

describe('overlays left mounted during a transition', () => {
  it.each(['menu', 'listbox', 'dialog'])('a closing %s releases keys before unmount', (role) => {
    const content = popper(role, true)
    content.focus()
    content.dataset.state = 'closed'
    expect(somethingAbove(key('j'))).toBe(false)
    expect(somethingAbove(key('Escape'))).toBe(false)
    expect(somethingAbove()).toBe(false)
  })

  it.each(['menu', 'listbox', 'dialog'])(
    'a hidden %s inside a visible wrapper does not block',
    (role) => {
      const content = popper(role)
      content.checkVisibility = () => false
      expect(somethingAbove()).toBe(false)
      expect(somethingAbove(key('Escape'))).toBe(false)
    }
  )

  it('ignores a dialog in an inert page, but still finds a live dialog above it', () => {
    document.body.innerHTML = `
      <div inert><div role="dialog" data-state="open"></div></div>
      <div role="alertdialog" data-state="open"></div>`
    expect(somethingAbove(key('j'))).toBe(true)
    document.querySelector('[role="alertdialog"]')?.remove()
    expect(somethingAbove(key('j'))).toBe(false)
  })

  it('a closing menu does not mask an open submenu', () => {
    popper('menu').dataset.state = 'closed'
    popper('menu')
    expect(somethingAbove(key('j'))).toBe(true)
  })
})
