// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Checkbox } from './checkbox'

afterEach(cleanup)

const box = () => screen.getByRole('checkbox')

describe('Checkbox', () => {
  it('unchecked: no mark, outlined', () => {
    render(<Checkbox checked={false} aria-label="pick" />)
    expect(box().getAttribute('data-state')).toBe('unchecked')
    expect(box().getAttribute('aria-checked')).toBe('false')
    expect(box().querySelector('svg')).toBeNull()
    expect(box().className).toContain('peer')
  })

  it('checked: shows the check mark', () => {
    render(<Checkbox checked aria-label="pick" />)
    expect(box().getAttribute('data-state')).toBe('checked')
    const indicator = box().querySelector('[data-slot="checkbox-indicator"]')
    expect(indicator?.getAttribute('data-state')).toBe('checked')
    expect(box().querySelector('.lucide-check')).not.toBeNull()
  })

  it('indeterminate: mixed aria state, indicator flagged for the minus mark', () => {
    render(<Checkbox checked="indeterminate" aria-label="pick" />)
    expect(box().getAttribute('aria-checked')).toBe('mixed')
    const indicator = box().querySelector('[data-slot="checkbox-indicator"]')
    expect(indicator?.getAttribute('data-state')).toBe('indeterminate')
    expect(box().querySelector('.lucide-minus')).not.toBeNull()
  })

  it('merges className and reports changes', () => {
    const onCheckedChange = vi.fn()
    render(
      <Checkbox
        checked={false}
        onCheckedChange={onCheckedChange}
        className="extra-class"
        aria-label="pick"
      />
    )
    expect(box().className).toContain('extra-class')
    fireEvent.click(box())
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })

  it('disabled: not clickable', () => {
    const onCheckedChange = vi.fn()
    render(
      <Checkbox disabled checked={false} onCheckedChange={onCheckedChange} aria-label="pick" />
    )
    fireEvent.click(box())
    expect(onCheckedChange).not.toHaveBeenCalled()
  })
})
