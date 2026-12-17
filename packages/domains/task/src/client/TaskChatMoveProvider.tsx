import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation } from '@tanstack/react-query'
import { computerName } from '@slayzone/computers/labels'
import { ChatTaskMoveContext, type ChatTaskMove } from '@slayzone/task-terminals'
import { useTRPC } from './trpc'
import {
  COMPUTER_MOVE_STEPS,
  computerMoveQueryOptions,
  isComputerMoveUnfinished,
  MOVE_STEP_TEXT
} from './ComputerCard'

/**
 * Tells the task's chat panels about its move to another computer, from the same
 * move the title-row chip shows (one query, shared). The chat then shows the move
 * in the composer's place, and reopens when it ends — against any hub, also one
 * older than the move-lock codes (`ChatTaskMove`).
 */
export function TaskChatMoveProvider({
  taskId,
  children
}: {
  taskId: string
  children: React.ReactNode
}): React.JSX.Element {
  const move = useTaskChatMove(taskId)
  return <ChatTaskMoveContext.Provider value={move}>{children}</ChatTaskMoveContext.Provider>
}

function useTaskChatMove(taskId: string): ChatTaskMove | null {
  const trpc = useTRPC()
  const computers = useQuery(trpc.computers.list.queryOptions()).data ?? []
  const moveQuery = useQuery(computerMoveQueryOptions(trpc, taskId))
  const refetch = moveQuery.refetch
  const retry = useMutation(
    trpc.task.runComputerMove.mutationOptions({ onSettled: () => void refetch() })
  )
  const cancel = useMutation(
    trpc.task.cancelComputerMove.mutationOptions({ onSettled: () => void refetch() })
  )
  const move = moveQuery.data
  if (!move || !isComputerMoveUnfinished(move)) return null
  const failed = move.status === 'failed'
  const controlError = retry.error ?? cancel.error
  return {
    to: 'computer',
    destination: computerName(computers, move.destinationComputerId),
    step: MOVE_STEP_TEXT[move.step],
    progress: { done: COMPUTER_MOVE_STEPS.indexOf(move.step), total: COMPUTER_MOVE_STEPS.length },
    bytes:
      move.step === 'files' && move.bytesTotal > 0
        ? { done: move.bytesDone, total: move.bytesTotal }
        : null,
    failed: failed
      ? (controlError?.message ?? move.error ?? 'The move stopped before it finished.')
      : null,
    ...(failed ? { onRetry: () => retry.mutate({ taskId }) } : {}),
    // Past its commit the task runs on the destination: only finishing is left.
    ...(failed && move.step !== 'finish' ? { onCancel: () => cancel.mutate({ taskId }) } : {}),
    pending: retry.isPending || cancel.isPending
  }
}
