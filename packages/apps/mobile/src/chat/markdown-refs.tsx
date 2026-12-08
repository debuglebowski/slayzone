import { createContext, use, type ReactNode } from 'react'
import { resolveIdRef, type RefTarget } from '@slayzone/refs'

/**
 * SlayZone references in the phone's markdown (`@slayzone/refs`): a task named in an
 * agent's message (`task:1a2b3c4d`, a `slayzone://task/…` link, a bare id) shows as the
 * task's title and opens its page. The screen showing the markdown knows the hub's tasks
 * and how to open one; without it, references stay text.
 */
export interface MarkdownRefs {
  /** The reference's label (a task's title), or null: not one this screen knows. */
  labelOf: (target: RefTarget) => string | null
  open: (target: RefTarget) => void
}

const MarkdownRefsContext = createContext<MarkdownRefs | null>(null)

export function useMarkdownRefs(): MarkdownRefs | null {
  return use(MarkdownRefsContext)
}

/** Task references over one hub's tasks, opened with `openTask`. */
export function MarkdownTaskRefs({
  tasks,
  openTask,
  children
}: {
  tasks: readonly { id: string; title: string }[]
  openTask: (taskId: string) => void
  children: ReactNode
}) {
  const find = (target: RefTarget) => {
    if (target.kind !== 'task') return undefined
    const id = resolveIdRef(
      target.ref.toLowerCase(),
      tasks.map((t) => t.id)
    )
    return id ? tasks.find((t) => t.id === id) : undefined
  }
  const value: MarkdownRefs = {
    labelOf: (target) => find(target)?.title ?? null,
    open: (target) => {
      const task = find(target)
      if (task) openTask(task.id)
    }
  }
  return <MarkdownRefsContext value={value}>{children}</MarkdownRefsContext>
}
