import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { BackgroundWorkMarker, UnreadMark } from './task-row-marks'
import { TooltipProvider } from './tooltip'

afterEach(cleanup)

describe('UnreadMark', () => {
  it('a small diamond in the info token, labelled Unread', () => {
    const { getByTestId } = render(
      <TooltipProvider>
        <UnreadMark />
      </TooltipProvider>
    )
    const mark = getByTestId('unread-mark')
    expect(mark.getAttribute('aria-label')).toBe('Unread')
    expect(mark.getAttribute('class')).toContain('rotate-45')
    expect(mark.getAttribute('class')).toContain('bg-info')
  })
})

describe('BackgroundWorkMarker', () => {
  it('nothing to count: nothing rendered', () => {
    const { container } = render(<BackgroundWorkMarker count={0} label="" />)
    expect(container.innerHTML).toBe('')
  })

  it('one small spinner and the count, the breakdown as its label', () => {
    const { getByTestId } = render(
      <TooltipProvider>
        <BackgroundWorkMarker count={3} label="2 subagents working · 1 monitor" />
      </TooltipProvider>
    )
    const marker = getByTestId('background-work-marker')
    expect(marker.textContent).toBe('3')
    expect(marker.getAttribute('aria-label')).toBe('2 subagents working · 1 monitor')
    expect(marker.querySelectorAll('.animate-spin')).toHaveLength(1)
  })
})
