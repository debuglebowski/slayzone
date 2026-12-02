import { useEffect, useMemo, useRef, useState } from 'react'
import { normalizeDescription, type Task } from '@slayzone/task-contracts'
import { toast, useStableCallback } from '@slayzone/ui'

type DescriptionRow = Pick<Task, 'id' | 'description' | 'description_format'>

interface Args {
  task: DescriptionRow | null
  updateTask: (input: { id: string; description: string | null }) => Promise<Task>
  onTaskUpdated: (task: Task) => void
}

export interface DescriptionDraft {
  /** What the editors show (Markdown). */
  value: string
  /** The user edited the description. */
  change: (markdown: string) => void
  /** Save an unsaved edit (blur, dialog close); `markdown` is what the editor held. */
  save: (markdown?: string) => Promise<void>
  /** Show this task's description as saved, dropping any unsaved edit (a template applied). */
  adopt: (task: DescriptionRow) => void
}

const shown = (task: DescriptionRow | null): string =>
  task ? normalizeDescription(task.description, task.description_format) : ''

/**
 * The task page's description: one draft both editors (the panel and the full-screen
 * dialog) edit. An edit is unsaved until its value is saved; it is saved on blur, on
 * dialog close, and when the page unmounts or switches task. A change to the task
 * row (made elsewhere, or the hub answering a save) shows only when there is no
 * unsaved edit, so typing while a save is in flight is kept. A failed save is told
 * and stays unsaved, so the next save retries it.
 */
export function useDescriptionDraft({ task, updateTask, onTaskUpdated }: Args): DescriptionDraft {
  const [value, setValue] = useState(() => shown(task))
  const valueRef = useRef(value)
  // The description the hub holds for `taskIdRef`, as shown (set as a save starts).
  const savedRef = useRef(value)
  const taskIdRef = useRef(task?.id ?? null)

  const write = useStableCallback(
    (id: string, next: string): Promise<boolean> =>
      updateTask({ id, description: next === '' ? null : next })
        .then((updated) => {
          onTaskUpdated(updated)
          return true
        })
        .catch((err: unknown) => {
          toast.error("Couldn't save the description", {
            description: err instanceof Error ? err.message : String(err)
          })
          return false
        })
  )

  const change = useStableCallback((markdown: string) => {
    valueRef.current = markdown
    setValue(markdown)
  })

  const save = useStableCallback(async (markdown?: string) => {
    if (markdown !== undefined && markdown !== valueRef.current) change(markdown)
    const id = taskIdRef.current
    const next = valueRef.current
    if (!id || next === savedRef.current) return
    const before = savedRef.current
    savedRef.current = next
    const ok = await write(id, next)
    // Unsaved again, unless a later save or a newer row moved on.
    if (!ok && taskIdRef.current === id && savedRef.current === next) savedRef.current = before
  })

  const show = useStableCallback((description: string): void => {
    savedRef.current = description
    valueRef.current = description
    setValue(description)
  })

  const adopt = useStableCallback((row: DescriptionRow) => {
    if (row.id === taskIdRef.current) show(shown(row))
  })

  const taskId = task?.id ?? null
  const description = task?.description ?? null
  const format = task?.description_format ?? 'markdown'
  // Keyed on the fields, not the row: the row object changes on every task update.
  const incoming = useMemo(
    () => (taskId ? normalizeDescription(description, format) : ''),
    [taskId, description, format]
  )
  useEffect(() => {
    if (taskId !== taskIdRef.current) {
      // Another task: save this one's unsaved edit to it, then start over.
      const prevId = taskIdRef.current
      const unsaved = valueRef.current !== savedRef.current ? valueRef.current : null
      if (prevId && unsaved !== null) void write(prevId, unsaved)
      taskIdRef.current = taskId
      show(incoming)
      return
    }
    const clean = valueRef.current === savedRef.current
    savedRef.current = incoming
    if (clean) show(incoming)
  }, [taskId, incoming, show, write])

  // Unmount: save an unsaved edit. Deferred a microtask so an editor torn down in the
  // same commit has reported its last edit first.
  useEffect(
    () => () => {
      queueMicrotask(() => void save())
    },
    [save]
  )

  return { value, change, save, adopt }
}
