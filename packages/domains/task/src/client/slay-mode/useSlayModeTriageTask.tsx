import { useState, type ReactNode } from 'react'
import {
  triageAcceptTargets,
  type Task,
  type TriageAcceptTarget,
  type TriageRequest
} from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { isTriageStatus } from '@slayzone/workflow'
import { SnoozeDialog } from '../SnoozeDialog'
import { DeclineDialog, DuplicateDialog } from '../TriageDialogs'
import { getClientForTask } from '../trpc'
import type { SlayModeTriageActions } from './SlayModeTriage'
import type { SlayModeTriageAct } from './SlayModeTriageTaskActions'
import { getSlayModeState } from './slayModeStore'
import { showSlayModeToast } from './slayModeToast'
import type { TaskChange } from './taskChange'
import { triageFromQueue } from './triageFromQueue'
import type { SlayModeBoard } from './useSlayModeData'

export interface SlayModeTriageTask {
  /** Where Accept can put the shown task; null: it is not in triage (or no Triage). */
  targets: TriageAcceptTarget[] | null
  /** An action on it is under way. */
  busy: boolean
  accept: (target: TriageAcceptTarget) => void
  act: (act: SlayModeTriageAct) => void
  /** Decline's, Duplicate's and Snooze's dialogs. */
  dialogs: ReactNode
}

/**
 * A task in triage shown in Slay Mode's queue: where it goes (`SlayModeTriageTaskActions`)
 * — accept to a column, decline, mark a duplicate, snooze — done on its hub through the
 * app's `triage` actions. Each, once landed, goes to `onLanded` (Slay Mode's history and
 * toast: Z undoes it); `onStart` as it starts (the task leaving the queue is your doing).
 */
export function useSlayModeTriageTask({
  task,
  board,
  triage,
  onStart,
  onLanded
}: {
  /** The task shown. */
  task: Task | null
  board: SlayModeBoard
  triage: SlayModeTriageActions | undefined
  onStart: () => void
  onLanded: (change: TaskChange, sessionId: string | undefined, title: string) => void
}): SlayModeTriageTask {
  const [dialog, setDialog] = useState<{ act: SlayModeTriageAct; task: Task } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const columns = task
    ? board.projects.find((p) => p.id === task.project_id)?.columns_config
    : undefined
  const inTriage = !!task && !!triage && isTriageStatus(task.status, columns)
  const targets = inTriage ? triageAcceptTargets(columns) : null

  const run = useStableCallback((on: Task, request: TriageRequest, label?: string): void => {
    if (!triage || busyId) return
    const sessionId = getSlayModeState().session?.id
    onStart()
    setBusyId(on.id)
    triageFromQueue({
      task: on,
      request,
      label,
      actions: triage,
      read: (id) => getClientForTask(id).task.get.query({ id })
    })
      .then((change) => {
        if (change) onLanded(change, sessionId, on.title)
      })
      .catch((err: unknown) =>
        showSlayModeToast(
          `Couldn't triage the task: ${err instanceof Error ? err.message : String(err)}`,
          { error: true }
        )
      )
      .finally(() => setBusyId(null))
  })

  const accept = useStableCallback((target: TriageAcceptTarget): void => {
    if (task && inTriage) run(task, { action: 'accept', status: target.status }, target.label)
  })
  const act = useStableCallback((which: SlayModeTriageAct): void => {
    if (task && inTriage && !busyId) setDialog({ act: which, task })
  })

  const projectById = new Map(board.projects.map((p) => [p.id, p]))
  const snoozeTask = dialog?.act === 'snooze' ? dialog.task : null
  const dialogs = (
    <>
      <DeclineDialog
        task={dialog?.act === 'decline' ? dialog.task : null}
        onClose={() => setDialog(null)}
        onDecline={(on, reason) => {
          setDialog(null)
          run(on, reason ? { action: 'decline', reason } : { action: 'decline' })
        }}
      />
      <DuplicateDialog
        task={dialog?.act === 'duplicate' ? dialog.task : null}
        tasks={board.tasks}
        projectById={projectById}
        onClose={() => setDialog(null)}
        onPick={(on, original) => {
          setDialog(null)
          run(on, { action: 'duplicate', duplicateOfId: original.id })
        }}
      />
      <SnoozeDialog
        open={snoozeTask !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        description={snoozeTask?.title}
        onSnooze={(until) => {
          setDialog(null)
          if (snoozeTask) run(snoozeTask, { action: 'snooze', until })
        }}
      />
    </>
  )

  return { targets, busy: !!task && busyId === task.id, accept, act, dialogs }
}
