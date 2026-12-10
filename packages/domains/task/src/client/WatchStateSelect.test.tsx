// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_WATCH_STATE, WatchStateSelect } from './WatchStateSelect'

afterEach(() => cleanup())
// jsdom has no scrollIntoView; Radix Select scrolls the picked option into view.
Element.prototype.scrollIntoView ??= () => {}

const columns = [
  { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' as const },
  { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' as const }
]

describe('WatchStateSelect', () => {
  it('offers done, the project statuses and agent states', () => {
    const onChange = vi.fn()
    render(
      <WatchStateSelect
        value={DEFAULT_WATCH_STATE}
        onChange={onChange}
        columns={columns}
        ariaLabel="Until"
      />
    )
    const trigger = screen.getByRole('combobox', { name: 'Until' })
    expect(trigger.textContent).toBe('is done')
    fireEvent.keyDown(trigger, { key: 'Enter' })
    fireEvent.click(screen.getByRole('option', { name: 'is in Todo' }))
    expect(onChange).toHaveBeenCalledWith({ kind: 'status', status: 'todo' })
  })

  it('reads an agent state back', () => {
    render(
      <WatchStateSelect
        value={{ kind: 'agent', agent: 'needs-you' }}
        onChange={vi.fn()}
        columns={columns}
        ariaLabel="Until"
      />
    )
    expect(screen.getByRole('combobox', { name: 'Until' }).textContent).toContain('needs you')
  })
})
