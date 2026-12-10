import { useEffect } from 'react'
import type { Task } from '@slayzone/task-contracts'
import { useShortcutAction } from '@slayzone/ui'
import { SuperSlayView } from './SuperSlayView'
import { setSuperSlayState, toggleSuperSlay, useSuperSlay } from './superSlayStore'
import { useSuperSlayData, type SuperSlayBoard } from './useSuperSlayData'
import { useSuperSlaySettings } from './useSuperSlaySettings'

/**
 * SuperSlay in a shell: mounted once, inside a `relative` container that it covers while
 * open (like Settings), and inside the contexts a view's task page needs. Offers SuperSlay
 * to the sidebar (its ⚡ footer button and badge) and binds its key (⇧⌘S). The badge's
 * count reads the open asks only while a ⚡ button shows or SuperSlay is open.
 */
export function SuperSlayHost({
  board,
  onTaskUpdated
}: {
  board: SuperSlayBoard
  /** A task SuperSlay changed (marked done), for the board to show at once. */
  onTaskUpdated?: (task: Task) => void
}): React.JSX.Element | null {
  const open = useSuperSlay((s) => s.open)
  const buttonShown = useSuperSlay((s) => s.buttons > 0)
  const { settings, update } = useSuperSlaySettings()
  const data = useSuperSlayData(board, settings, { asks: open || buttonShown })
  const count = data.queue.length

  useEffect(() => {
    setSuperSlayState({ available: true })
    // Open or not stays as saved: a shell mounting the host again shows it as it was.
    return () => setSuperSlayState({ available: false })
  }, [])
  useEffect(() => setSuperSlayState({ queueCount: count }), [count])
  useShortcutAction('superslay', toggleSuperSlay)

  if (!open) return null
  return (
    <SuperSlayView
      board={board}
      data={data}
      settings={settings}
      update={update}
      onTaskUpdated={onTaskUpdated}
    />
  )
}
