import { useEffect, useState } from 'react'
import { useSubscription } from '@slayzone/transport/client'
import { useStableCallback } from '@slayzone/ui'
import { useTRPC, useTRPCClient } from '../trpc'

/** A move of the main terminal agent that waits for running work (`from` → `to`). */
export interface MainAgentFolderMove {
  from: string
  to: string
}

export interface UseMainAgentFolderMoveParams {
  /** The main terminal agent's session; empty: none. */
  sessionId: string
  /** The task's folder now (the pane's cwd); empty: not known yet. */
  cwd: string
  /** A terminal agent shown here, by the one place allowed to restart it. */
  enabled: boolean
  /** Restart the agent in `cwd` (on the task's session there: a folder change
   *  resets the task's sessions, hub-side). */
  restart: () => Promise<void>
}

export interface UseMainAgentFolderMoveResult {
  /** The move that waits; null: none. */
  move: MainAgentFolderMove | null
  /** "Move now": restart there at once, stopping what still runs. */
  moveNow: () => Promise<void>
}

/**
 * The task's folder changed (worktree linked or unlinked, base folder set) while
 * its terminal agent ran in the old one. A process cannot change folder, so it
 * restarts there — never under running work unasked: the hub holds the move until
 * the turn, questions, background jobs and sub-agents ended (`pty.requestMove`),
 * then `pty.onMoveReady` says go. Same rule as a chat's folder move.
 */
export function useMainAgentFolderMove({
  sessionId,
  cwd,
  enabled,
  restart
}: UseMainAgentFolderMoveParams): UseMainAgentFolderMoveResult {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const active = enabled && !!sessionId && !!cwd
  // The hub's last answer, for the folder it was asked about: an answer about
  // another folder (or while inactive) is no move here.
  const key = `${sessionId}\0${cwd}`
  const [pending, setPending] = useState<{ key: string; move: MainAgentFolderMove } | null>(null)
  const move = active && pending?.key === key ? pending.move : null
  const setMove = useStableCallback((next: MainAgentFolderMove | null) =>
    setPending(next ? { key, move: next } : null)
  )

  const doRestart = useStableCallback(() => {
    setMove(null)
    restart().catch((error: unknown) =>
      console.error('[folder-move] restarting the agent in its new folder failed:', error)
    )
  })

  useEffect(() => {
    if (!active) return
    let cancelled = false
    trpcClient.pty.requestMove
      .mutate({ sessionId, cwd })
      .then((answer) => {
        if (cancelled) return
        if (answer.status === 'ready') doRestart()
        else if (answer.status === 'pending') setMove({ from: answer.from, to: answer.to })
        else setMove(null)
      })
      .catch(() => {
        // A hub without `pty.requestMove`: the agent stays where it runs.
      })
    return () => {
      cancelled = true
    }
  }, [active, sessionId, cwd, trpcClient, doRestart, setMove])

  useSubscription(
    trpc.pty.onMoveReady.subscriptionOptions(undefined, {
      enabled: active,
      onData: (data) => {
        if (data.sessionId === sessionId) doRestart()
      }
    })
  )

  const moveNow = useStableCallback(async () => {
    if (!active) return
    const answer = await trpcClient.pty.requestMove.mutate({ sessionId, cwd, now: true })
    if (answer.status === 'ready') doRestart()
    else setMove(null)
  })

  return { move, moveNow }
}
