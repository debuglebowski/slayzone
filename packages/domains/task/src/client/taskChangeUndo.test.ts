import { beforeEach, describe, expect, it, vi } from 'vitest'

const row = { current: null as Record<string, unknown> | null }
const writes: unknown[] = []
vi.mock('./trpc', () => ({
  getClientForTask: () => ({
    task: {
      get: { query: async () => row.current },
      update: {
        mutate: async (input: Record<string, unknown>) => {
          writes.push(input)
          row.current = { ...row.current, status: input.status }
          return row.current
        }
      }
    }
  })
}))
vi.mock('@slayzone/transport/client', () => ({ getHubIdForTask: () => 'hub-1' }))
const toast = vi.fn()
vi.mock('@slayzone/ui', () => ({ toast: (...args: unknown[]) => toast(...args) }))

const { offerTaskChangeUndo } = await import('./taskChangeUndo')

describe("offerTaskChangeUndo: a task page's own action, undone from its toast or ⌘Z", () => {
  beforeEach(() => {
    writes.length = 0
    toast.mockReset()
  })

  it("logs one step and offers it on a toast; Undo writes the task's values back", async () => {
    row.current = {
      needs_attention: false,
      is_blocked: false,
      blocked_comment: null,
      blocked_until: null,
      snoozed_until: null,
      status: 'todo'
    }
    const id = offerTaskChangeUndo(
      {
        kind: 'back-to-todo',
        taskId: 't1',
        before: { status: 'in_progress', needsAttention: true },
        after: { status: 'todo', needsAttention: false }
      },
      'Moved "Ship it" back to Todo'
    )
    expect(toast).toHaveBeenCalledWith('Moved "Ship it" back to Todo', {
      action: expect.objectContaining({ label: 'Undo' })
    })
    await toast.mock.calls[0][1].action.onClick()
    await vi.waitFor(() =>
      expect(writes).toEqual([{ id: 't1', status: 'in_progress', needsAttention: true }])
    )
    expect(id).toBeTruthy()
  })
})
