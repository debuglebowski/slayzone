// @vitest-environment jsdom
// Every task page reads the ref opener (its terminal, its description editor, every
// chip). When the opener changed identity with the board, any task change — opening an
// unread task clears its flag — re-rendered the terminal and editor of every open tab.
// The opener and suggester stay the same functions and read the newest board.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import {
  useRefOpener,
  useRefSuggester,
  type RefOpener,
  type RefSuggester
} from '@slayzone/refs/client'
import type { Task } from '@slayzone/task-contracts'
import { AppRefs, type AppRefData } from './AppRefs'

afterEach(cleanup)

const board = (tasks: Partial<Task>[]): AppRefData => ({
  tasks: tasks as Task[],
  projects: [],
  tags: [],
  hubIdByTask: new Map()
})

describe('AppRefs', () => {
  it('a board change keeps the opener and suggester; they read the newest board', () => {
    const seen: { open: RefOpener | null; suggest: RefSuggester | null }[] = []
    function Probe(): null {
      seen.push({ open: useRefOpener(), suggest: useRefSuggester() })
      return null
    }
    const openTask = vi.fn()
    const props = { openTask, openTaskInBackground: vi.fn(), openExternal: vi.fn() }
    const { rerender } = render(
      <AppRefs data={board([{ id: 'aaaa1111-0000', title: 'First' }])} {...props}>
        <Probe />
      </AppRefs>
    )
    const next = board([
      { id: 'aaaa1111-0000', title: 'First' },
      { id: 'bbbb2222-0000', title: 'Second task' }
    ])
    rerender(
      <AppRefs data={next} {...props}>
        <Probe />
      </AppRefs>
    )
    const first = seen[0]
    const last = seen[seen.length - 1]
    expect(last.open).toBe(first.open)
    expect(last.suggest).toBe(first.suggest)

    last.open!({ kind: 'task', ref: 'bbbb2222' })
    expect(openTask).toHaveBeenCalledWith('bbbb2222-0000')
    expect(last.suggest!('Second', 5).map((s) => s.label)).toContain('Second task')
  })
})
