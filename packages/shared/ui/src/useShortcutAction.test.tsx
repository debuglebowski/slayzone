import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { detectPlatform, registry } from '@slayzone/shortcuts'
import { useShortcutAction } from './useShortcutAction'
import { useShortcutStore } from './useShortcutStore'

// browser-find defaults to mod+f in the browser scope.
const press = () =>
  registry.dispatch(
    new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: detectPlatform() === 'mac',
      ctrlKey: detectPlatform() !== 'mac'
    }),
    new Set(['browser'])
  )

beforeEach(() => {
  registry.clear()
  useShortcutStore.setState({ overrides: {} })
})

describe('useShortcutAction (static id)', () => {
  it('binds the default keys', () => {
    const handler = vi.fn()
    renderHook(() => useShortcutAction('browser-find', handler))
    expect(press()).toBe(true)
    expect(handler).toHaveBeenCalledOnce()
  })

  it('binds nothing when the shortcut is cleared (null override)', () => {
    useShortcutStore.setState({ overrides: { 'browser-find': null } })
    const handler = vi.fn()
    renderHook(() => useShortcutAction('browser-find', handler))
    expect(press()).toBe(false)
    expect(handler).not.toHaveBeenCalled()
  })
})

it('routes a shared binding to its originating panel even when another panel mounted last', () => {
  const first = document.createElement('div')
  const second = document.createElement('div')
  const input = first.appendChild(document.createElement('input'))
  const left = vi.fn()
  const right = vi.fn()
  renderHook(() => useShortcutAction('browser-find', left, { targetRef: { current: first } }))
  renderHook(() => useShortcutAction('browser-find', right, { targetRef: { current: second } }))
  input.addEventListener('keydown', (event) => registry.dispatch(event, new Set(['browser'])))
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: detectPlatform() === 'mac',
      ctrlKey: detectPlatform() !== 'mac'
    })
  )
  expect(left).toHaveBeenCalledOnce()
  expect(right).not.toHaveBeenCalled()
})
