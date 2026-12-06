// @vitest-environment jsdom
/**
 * Content under a line (PR review threads): asked once per side the line is on,
 * shown once in unified view; side by side under its own half, with an inert
 * height-reserving copy in the other half.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

// No syntax worker in jsdom: plain lines.
vi.mock('./highlight', () => ({ tokenizeContent: () => Promise.resolve([]) }))

import { DiffView } from './DiffView'
import type { DiffLine, FileDiff } from './parse-diff'

const diff: FileDiff = {
  path: 'src/a.ts',
  oldPath: null,
  hunks: [
    {
      header: '@@ -1,2 +1,2 @@',
      oldStart: 1,
      oldLen: 2,
      newStart: 1,
      newLen: 2,
      label: '',
      lines: [
        { type: 'context', content: 'keep', oldLineNo: 1, newLineNo: 1 },
        { type: 'delete', content: 'old', oldLineNo: 2, newLineNo: null },
        { type: 'add', content: 'new', oldLineNo: null, newLineNo: 2 }
      ]
    }
  ],
  isBinary: false,
  isNew: false,
  isDeleted: false,
  additions: 1,
  deletions: 1
}

const after = (line: DiffLine, side: 'old' | 'new') => (
  <div data-testid="after">
    {side}:{line.content}
  </div>
)

afterEach(cleanup)

const shown = () =>
  screen
    .queryAllByTestId('after')
    .filter((el) => !el.closest('[aria-hidden]'))
    .map((el) => el.textContent)

describe('DiffView content under lines', () => {
  it('asks per side: context both, delete old, add new (unified)', () => {
    render(<DiffView diff={diff} renderLineAfter={after} />)
    expect(shown()).toEqual(['old:keep', 'new:keep', 'old:old', 'new:new'])
  })

  it('null renders nothing', () => {
    const { container } = render(<DiffView diff={diff} renderLineAfter={() => null} />)
    expect(container.querySelectorAll('.sticky')).toHaveLength(0)
  })

  it('side by side: each half shows its own side, reserves the other inert', () => {
    render(
      <DiffView
        diff={diff}
        sideBySide
        renderLineAfter={(line, side) => (line.type === 'add' ? after(line, side) : null)}
      />
    )
    expect(shown()).toEqual(['new:new'])
    const hidden = screen.getAllByTestId('after').filter((el) => el.closest('[aria-hidden]'))
    expect(hidden).toHaveLength(1)
    expect(hidden[0].closest('[inert]')).not.toBeNull()
  })
})
