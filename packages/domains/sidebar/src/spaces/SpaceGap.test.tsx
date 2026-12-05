// @vitest-environment jsdom
/**
 * The studio's gap between two artboards: the switcher's separator after the left
 * space. A line while there is one, with a button that removes only that space's own;
 * no add button (separators come from the dock's Separator tile). Lit while a dragged
 * Separator would land in it.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useTabStore } from '@slayzone/tabs-state'
import { SpaceGap } from './SpaceGap'

const store = useTabStore
const flagged = () =>
  store
    .getState()
    .spaces.filter((s) => s.separatorAfter)
    .map((s) => s.id)
const space = (id: string) => store.getState().spaces.find((s) => s.id === id)!
const gap = () => screen.getByTestId('space-gap')
beforeEach(() => store.setState({ ...store.getInitialState(), spacesEnabled: true }))
afterEach(cleanup)

describe('SpaceGap', () => {
  it('none: no line, no button', () => {
    render(<SpaceGap space={space('projects')} target={false} />)
    expect(gap().getAttribute('data-separator')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('one: the line, and Remove separator takes only this space’s away', () => {
    store.getState().setSpaceSeparatorAfter('projects', true)
    store.getState().setSpaceSeparatorAfter('views', true)
    store.getState().setSpaceHidden('views', true)
    render(<SpaceGap space={space('projects')} target={false} />)
    expect(gap().getAttribute('data-separator')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Remove separator' }))
    expect(flagged()).toEqual(['views'])
  })

  it('a drop target: marked, and addressed by the left space', () => {
    render(<SpaceGap space={space('projects')} target />)
    expect(gap().getAttribute('data-target')).toBe('true')
    expect(gap().getAttribute('data-drop-gap')).toBe('projects')
  })
})
