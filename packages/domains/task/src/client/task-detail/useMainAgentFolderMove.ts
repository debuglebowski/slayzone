import { useEffect, useRef, useState } from 'react'
import { useHubHasFeature, useSubscription } from '@slayzone/transport/client'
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
 *
 * A hub without 'agent-folder-move' has neither: there the agent restarts in the new
 * folder at once, as every app did before.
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
  // Undefined until the hub answers: nothing is asked or restarted before then.
  const hubMoves = useHubHasFeature('agent-folder-move')
  // The folder this session last ran in here, for a hub that cannot hold a move.
  const lastFolder = useRef<{ sessionId: string; cwd: string } | null>(null)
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
    if (!active || hubMoves !== false) return
    const last = lastFolder.current
    lastFolder.current = { sessionId, cwd }
    if (last && last.sessionId === sessionId && last.cwd !== cwd) doRestart()
  }, [active, hubMoves, sessionId, cwd, doRestart])

  useEffect(() => {
    if (!active || hubMoves !== true) return
    let cancelled = false
    trpcClient.pty.requestMove
      .mutate({ sessionId, cwd })
      .then((answer) => {
        if (cancelled) return
        if (answer.status === 'ready') doRestart()
        else if (answer.status === 'pending') setMove({ from: answer.from, to: answer.to })
        else setMove(null)
      })
      .catch((error: unknown) => {
        console.error('[folder-move] asking the hub to move the agent failed:', error)
      })
    return () => {
      cancelled = true
    }
  }, [active, hubMoves, sessionId, cwd, trpcClient, doRestart, setMove])

  useSubscription(
    trpc.pty.onMoveReady.subscriptionOptions(undefined, {
      enabled: active && hubMoves === true,
      onData: (data) => {
        if (data.sessionId === sessionId) doRestart()
      }
    })
  )

  const moveNow = useStableCallback(async () => {
    if (!active || hubMoves !== true) return
    const answer = await trpcClient.pty.requestMove.mutate({ sessionId, cwd, now: true })
    if (answer.status === 'ready') doRestart()
    else setMove(null)
  })

  return { move, moveNow }
}
