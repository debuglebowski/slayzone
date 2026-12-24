import React, { useState, useEffect, useRef, useCallback } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useClientHostEvent, useSubscription } from '@slayzone/transport/client'
import { useTRPC, useTRPCClient } from '../trpc'
import { mainAgentTabId, type Task } from '@slayzone/task-contracts'
import { getProviderFlags } from '@slayzone/task-contracts/types'

import {
  chatAgentIdForTerminal,
  isChatSupported,
  SESSION_ID_COMMANDS,
  SESSION_ID_UNAVAILABLE,
  terminalAgentIdForChat
} from '@slayzone/terminal-contracts'
import { markSkipCache } from '@slayzone/terminal'
import { markForceStart, requestAgentStart } from '@slayzone/task-terminals'
import { useStableCallback } from '@slayzone/ui'
import { takeTaskPaneEvents } from '../taskPaneEvents'
import { invalidateSoon } from '../coalesced-invalidate'
import { useMainAgentFolderMove, type UseMainAgentFolderMoveResult } from './useMainAgentFolderMove'

export interface UseTaskTerminalSessionParams {
  task: Task | null
  /** The main agent's cwd (a chat tab is identified by it). */
  agentCwd: string
  onTaskUpdated: (task: Task) => void
  shortcutActive: boolean | undefined
  getMainSessionId: (id: string) => string
  resetTaskState: (sessionId: string) => void
  subscribeSessionDetected: (sessionId: string, cb: (sessionId: string) => void) => () => void
  setTerminalKey: React.Dispatch<React.SetStateAction<number>>
  /**
   * Answer the hub's revive and ensure-alive requests for this task's agent (default
   * true). Off where the agent is not shown: another place in this window has it
   * (agentPlace.ts), and only one may restart it.
   */
  listen?: boolean
}

export interface UseTaskTerminalSessionResult {
  sessionIdCommand: string | undefined
  showSessionBanner: boolean
  showUnavailableBanner: boolean
  detectedSessionId: string | null
  setSessionUnavailableDismissed: React.Dispatch<React.SetStateAction<string | null>>
  handleDetectSessionId: () => Promise<void>
  getConversationIdForMode: (t: Task) => string | null
  handleUpdateSessionId: () => Promise<void>
  handleRestartTerminal: () => Promise<void>
  handleStopAgent: () => Promise<void>
  handleResetTerminal: () => Promise<void>
  /** `mode`: the mode that ran it; the hand-off partner's means the conversation moves over. */
  handleSwitchSession: (conversationId: string, mode: string) => Promise<void>
  handleDeleteSession: (conversationId: string, mode: string) => Promise<void>
  /** A SECONDARY agent tab's session reset (sessions are per tab; the caller
   *  stops and remounts that tab's pane around it). */
  handleTabSessionReset: (tabId: string, mode: string) => Promise<void>
  /** A secondary tab picks a session (`fromMode` ran it); refused, naming the
   *  tab, when another tab's live agent runs it. The caller remounts the pane. */
  handleTabSessionSwitch: (
    tabId: string,
    mode: string,
    conversationId: string,
    fromMode: string
  ) => Promise<void>
  handleReattachTerminal: () => void
  /** The main agent's chat ↔ terminal partner mode; null: no hand-off. */
  handoffMode: string | null
  /** Move the main agent's conversation to `handoffMode` (the other side stops first). */
  handleHandoff: () => Promise<void>
  /** The terminal agent's move to the task's new folder, waiting for running work. */
  folderMove: UseMainAgentFolderMoveResult
}

/**
 * Terminal session lifecycle: session-id discovery (detect/sync/persist), restart/reset/stop,
 * revive-on-respawn, and the CLI ensure-alive coalescing. Owns `detectedSessionId`; drives the
 * terminal remount via the `setTerminalKey` setter passed in by the parent.
 */
export function useTaskTerminalSession({
  task,
  agentCwd,
  onTaskUpdated,
  shortcutActive,
  getMainSessionId,
  resetTaskState,
  subscribeSessionDetected,
  setTerminalKey,
  listen = true
}: UseTaskTerminalSessionParams): UseTaskTerminalSessionResult {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  // `mutateAsync` only: it is stable for the hook's lifetime, while the useMutation()
  // result object is new on every render (see the persist effect below).
  const { mutateAsync: updateTask } = useMutation(trpc.task.update.mutationOptions())
  const { mutateAsync: recordDetected } = useMutation(
    trpc.agentSessions.recordDetected.mutationOptions()
  )
  const queryClient = useQueryClient()
  // The main tab's current conversation, as the task's computer decides it
  // (robustness plan §9, P0): null when it has none. Only a SUCCESSFUL answer is
  // known: while it loads, or while the computer is offline (the read fails), the
  // current session is UNKNOWN — never "no session" (S8): no "detect the session"
  // / "resume won't work" banner, and no detected id is recorded against it.
  const currentQueryOptions = trpc.agentSessions.current.queryOptions(
    {
      taskId: task?.id ?? '',
      agentId: task?.agent_id ?? '',
      ...(task?.main_agent_tab_id ? { tabId: task.main_agent_tab_id } : {})
    },
    { enabled: !!task }
  )
  const currentQuery = useQuery(currentQueryOptions)
  const currentKnown = currentQuery.status === 'success'
  const currentConversationId = currentQuery.data ?? null
  const currentQueryKey = currentQueryOptions.queryKey
  useSubscription(
    trpc.agentSessions.onChanged.subscriptionOptions(undefined, {
      enabled: !!task,
      onData: (changedTaskId) => {
        if (changedTaskId === task?.id) invalidateSoon(queryClient, currentQueryKey)
      }
    })
  )
  // Detected session ID from /status command
  const [detectedSessionId, setDetectedSessionId] = useState<string | null>(null)

  // Session ID discovery: providers that don't support --session-id at creation
  const sessionIdCommand = task ? SESSION_ID_COMMANDS[task.agent_id] : undefined
  const showSessionBanner =
    !!sessionIdCommand && !!task && currentKnown && !currentConversationId && !detectedSessionId

  // Providers where session ID detection is not possible
  const sessionIdUnavailable = !!task && SESSION_ID_UNAVAILABLE.includes(task.agent_id)
  const [sessionUnavailableDismissed, setSessionUnavailableDismissed] = useState<string | null>(
    null
  )
  const showUnavailableBanner =
    sessionIdUnavailable &&
    currentKnown &&
    !currentConversationId &&
    sessionUnavailableDismissed !== task?.id

  const handleDetectSessionId = useCallback(async () => {
    if (!task || !sessionIdCommand) return
    const sid = getMainSessionId(task.id)
    const exists = await trpcClient.pty.exists.query({ sessionId: sid })
    if (!exists) return
    await trpcClient.pty.write.mutate({ sessionId: sid, data: sessionIdCommand + '\r' })
  }, [task, sessionIdCommand, getMainSessionId, trpcClient])

  const getConversationIdForMode = useCallback(
    (t: Task): string | null =>
      t.id === task?.id && t.agent_id === task?.agent_id ? currentConversationId : null,
    [task?.id, task?.agent_id, currentConversationId]
  )

  // Subscribe to session detected events
  useEffect(() => {
    if (!task) return
    return subscribeSessionDetected(getMainSessionId(task.id), (id) => {
      const current = getConversationIdForMode(task)
      if (id !== current) {
        setDetectedSessionId(id)
      }
    })
  }, [task, subscribeSessionDetected, getMainSessionId, getConversationIdForMode])

  // Update DB with detected session ID
  const handleUpdateSessionId = useCallback(async () => {
    if (!task || !detectedSessionId) return
    await recordDetected({
      taskId: task.id,
      agentId: task.agent_id,
      conversationId: detectedSessionId
    })
    setDetectedSessionId(null)
  }, [task, detectedSessionId, recordDetected])

  const handleSyncSessionId = useStableCallback(() => {
    void handleUpdateSessionId()
  })

  // Cmd+Shift+U: sync detected session ID to DB (only when this task is active and banner is showing)
  useClientHostEvent('sync-session-id', handleSyncSessionId, { enabled: !!shortcutActive })

  // Persist detected conversation IDs immediately for modes that need session
  // discovery. Deduped by a ref so the write fires EXACTLY ONCE per detected id.
  // This effect re-runs on every board refetch (`task` is a fresh object each time).
  // Persisting issues a task.update → server broadcasts task-updated → board refetch →
  // re-render. The old version started a NEW write on every such re-render and let the
  // cleanup's `cancelled` flag strand the terminal setDetectedSessionId(null), so the
  // write never cleared its own trigger → an infinite task.update loop that saturated
  // the tRPC WS app-wide (panels/terminals in OTHER tabs starved). The ref makes re-runs
  // no-ops while a write for the same id is outstanding, and the clear runs without a
  // cancel gate so the loop always terminates.
  // The deps must hold the stable `mutateAsync`, never the useMutation() result object:
  // that object is new on every render, and the mutation's own pending→error state
  // changes re-render this hook, so a failed write (ref reset for a retry) was re-issued
  // by the re-render its failure caused → an endless task.update retry loop. A failed
  // write now retries on the next real input change (e.g. the next board refetch).
  const persistedSessionIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (!task || !detectedSessionId || !sessionIdCommand) return
    // Not before the current session is known: a detection of the id that is
    // ALREADY current must not be recorded again (as a fresh spawn) — S8.
    if (!currentKnown) return
    if (getConversationIdForMode(task) === detectedSessionId) {
      // Stays in the effect (lint set-state-in-effect, accepted): the clear must
      // pair with the dedupe-ref reset (a ref write in render → Compiler skip),
      // and hiding the id instead of clearing it lets a stale id resurface after
      // "Start fresh" and be written back (phantom conv-id clobber).
      persistedSessionIdRef.current = null
      // eslint-disable-next-line react-hooks/set-state-in-effect -- accepted, see comment above
      setDetectedSessionId(null)
      return
    }
    if (persistedSessionIdRef.current === detectedSessionId) return // write already issued for this id
    persistedSessionIdRef.current = detectedSessionId

    void (async () => {
      try {
        await recordDetected({
          taskId: task.id,
          agentId: task.agent_id,
          conversationId: detectedSessionId
        })
      } catch {
        // Allow a retry on a transient failure.
        if (persistedSessionIdRef.current === detectedSessionId)
          persistedSessionIdRef.current = null
        return
      }
      // Clear regardless of render churn (no cancel gate — that's what stranded the
      // clear and spun the loop). Functional updater avoids clobbering a newer detect.
      setDetectedSessionId((cur) => (cur === detectedSessionId ? null : cur))
    })()
  }, [
    task,
    detectedSessionId,
    sessionIdCommand,
    currentKnown,
    getConversationIdForMode,
    recordDetected
  ])

  // Shortcut and task menu restart the main agent through its transport.
  // Chat restart preserves its conversation/history without a PTY or remount.
  const handleRestartTerminal = useCallback(async () => {
    if (!task) return
    if (isChatSupported(task.agent_id)) {
      await trpcClient.chat.restart.mutate({
        tabId: mainAgentTabId(task),
        taskId: task.id,
        mode: task.agent_id,
        cwd: agentCwd,
        providerFlagsOverride: getProviderFlags(task.provider_config, task.agent_id)
      })
      return
    }
    const mainSessionId = getMainSessionId(task.id)
    resetTaskState(mainSessionId)
    // Claim the next TerminalStarter mount before killing: the kill's exit
    // handler records `agent_state='stopped'`, and the remount below would
    // otherwise decide from that and show the "Open <mode>" Start gate instead
    // of resuming.
    markForceStart(mainSessionId)
    await trpcClient.pty.kill.mutate({ sessionId: mainSessionId })
    await new Promise((r) => setTimeout(r, 100))
    markSkipCache(mainSessionId)
    setTerminalKey((k) => k + 1)
  }, [task, agentCwd, resetTaskState, getMainSessionId, trpcClient, setTerminalKey])

  // The task's folder changed under a running terminal agent: restart it there once
  // its work ended (a chat moves itself: chat-transport-manager).
  const folderMove = useMainAgentFolderMove({
    sessionId: task ? getMainSessionId(task.id) : '',
    cwd: agentCwd,
    enabled: listen && !!task && !isChatSupported(task.agent_id),
    restart: handleRestartTerminal
  })

  // Power-off agent (kill PTY only — no remount; user clicks Retry to resume)
  // A chat agent is the task's main chat tab (tabId === task id), not a PTY:
  // `pty.kill` on its session id was a silent no-op.
  const handleStopAgent = useCallback(async () => {
    if (!task) return
    const mainSessionId = getMainSessionId(task.id)
    resetTaskState(mainSessionId)
    if (isChatSupported(task.agent_id))
      await trpcClient.chat.kill.mutate({ tabId: mainAgentTabId(task) })
    else await trpcClient.pty.kill.mutate({ sessionId: mainSessionId })
  }, [task, resetTaskState, getMainSessionId, trpcClient])

  // Reset terminal (kill PTY, remount fresh). Routes through
  // `task.resetConversation`: a reset intent the task's computer applies to its
  // session ledger before the respawn resolves (robustness plan §9).
  const handleResetTerminal = useCallback(async () => {
    if (!task) return
    const mainSessionId = getMainSessionId(task.id)
    resetTaskState(mainSessionId)
    // See handleRestartTerminal — claim the next mount before the kill so the
    // recorded `stopped` state doesn't strand the user on the Start gate.
    markForceStart(mainSessionId)
    await trpcClient.pty.kill.mutate({ sessionId: mainSessionId })
    const updated = await trpcClient.task.resetConversation.mutate({
      id: task.id,
      mode: task.agent_id
    })
    onTaskUpdated(updated)
    await new Promise((r) => setTimeout(r, 100))
    markSkipCache(mainSessionId)
    setTerminalKey((k) => k + 1)
  }, [task, resetTaskState, onTaskUpdated, getMainSessionId, trpcClient, setTerminalKey])

  // Switch to an EARLIER session (sessions sidebar). Same kill→remount shape as
  // handleRestartTerminal — the difference is the mutation in the middle, which
  // appends a `user-selected` row so the ledger's honored "current" conversation
  // becomes the picked one BEFORE the remount spawns. That ordering is the whole
  // mechanism: the respawn resolves from the computer's ledger, so it runs
  // `--resume <picked>` and the switch survives a reopen even if the agent never
  // confirms.
  const handleSwitchSession = useCallback(
    async (conversationId: string, fromMode: string) => {
      if (!task) return
      if (isChatSupported(task.agent_id)) {
        // Chat (its resume picker): the chat tab stops its agent, shows the picked
        // conversation's history and resumes it — one server op, no remount.
        await trpcClient.chat.switchConversation.mutate({
          tabId: mainAgentTabId(task),
          taskId: task.id,
          mode: task.agent_id,
          cwd: agentCwd,
          conversationId,
          sourceMode: fromMode
        })
        return
      }
      const mainSessionId = getMainSessionId(task.id)
      resetTaskState(mainSessionId)
      // See handleRestartTerminal — claim the next mount before the kill so the
      // recorded `stopped` state doesn't strand the user on the Start gate.
      markForceStart(mainSessionId)
      await trpcClient.pty.kill.mutate({ sessionId: mainSessionId })
      const updated = await trpcClient.task.switchConversation.mutate({
        id: task.id,
        mode: task.agent_id,
        conversationId,
        // A chat conversation picked here moves over (a hand-off).
        sourceMode: fromMode
      })
      onTaskUpdated(updated)
      await new Promise((r) => setTimeout(r, 100))
      markSkipCache(mainSessionId)
      setTerminalKey((k) => k + 1)
    },
    [task, agentCwd, resetTaskState, onTaskUpdated, getMainSessionId, trpcClient, setTerminalKey]
  )

  // Hand-off (chat A, plan 3.10): the main agent's conversation moves to its
  // chat ↔ terminal partner. The server stops the side that runs it (its exit
  // awaited) and points the other side's ledger at it; the task then switches
  // mode WITHOUT clearing conversation ids (a mode switch starts fresh), and
  // the remounted agent resumes it.
  const handoffMode = task
    ? isChatSupported(task.agent_id)
      ? terminalAgentIdForChat(task.agent_id)
      : chatAgentIdForTerminal(task.agent_id)
    : null
  const handleHandoff = useCallback(async () => {
    if (!task || !handoffMode) return
    const mainSessionId = getMainSessionId(task.id)
    if (isChatSupported(task.agent_id)) {
      await trpcClient.chat.continueInTerminal.mutate({
        tabId: mainAgentTabId(task),
        taskId: task.id,
        mode: task.agent_id,
        cwd: agentCwd
      })
      // The terminal starts at once (no Start gate) and resumes it.
      markForceStart(mainSessionId)
    } else {
      // Its last output is ignored; the server stops the process.
      resetTaskState(mainSessionId)
      await trpcClient.chat.continueInChat.mutate({
        tabId: mainAgentTabId(task),
        taskId: task.id,
        mode: handoffMode,
        cwd: agentCwd
      })
    }
    // The new mode replaces the pane once, as soon as the hub announces it (its key has
    // the mode, `TerminalSplitGroup`); a remount on top would start the agent twice.
    markSkipCache(mainSessionId)
    const updated = await updateTask({ id: task.id, agentId: handoffMode })
    if (updated) onTaskUpdated(updated)
  }, [
    task,
    handoffMode,
    agentCwd,
    getMainSessionId,
    resetTaskState,
    trpcClient,
    updateTask,
    onTaskUpdated
  ])

  // Delete a session from the task (sessions sidebar). No kill/remount: the
  // server refuses to delete the CURRENT session, so the live agent is never
  // running on what this removes. Only the task is refreshed — the sidebar list
  // itself refetches off `agentSessions.onChanged`.
  const handleDeleteSession = useCallback(
    async (conversationId: string, mode: string) => {
      if (!task) return
      const updated = await trpcClient.task.deleteConversation.mutate({
        id: task.id,
        mode,
        conversationId
      })
      onTaskUpdated(updated)
    },
    [task, onTaskUpdated, trpcClient]
  )

  const handleTabSessionReset = useCallback(
    async (tabId: string, mode: string) => {
      if (!task) return
      onTaskUpdated(await trpcClient.task.resetConversation.mutate({ id: task.id, mode, tabId }))
    },
    [task, onTaskUpdated, trpcClient]
  )

  const handleTabSessionSwitch = useCallback(
    async (tabId: string, mode: string, conversationId: string, fromMode: string) => {
      if (!task) return
      onTaskUpdated(
        await trpcClient.task.switchConversation.mutate({
          id: task.id,
          mode,
          conversationId,
          sourceMode: fromMode,
          tabId
        })
      )
    },
    [task, onTaskUpdated, trpcClient]
  )

  // Revive: when main broadcasts pty:respawn-suggested for this task (after a
  // terminal → non-terminal status transition), remount the terminal so the user
  // can keep typing without clicking Retry. See GitHub issue #77.
  // Plain shell mode is skipped — no conversation model, respawning a shell would
  // surprise the user. Always resumes the task's current conversation, however long
  // it sat in the terminal status: a task owns its conversation, and starting fresh
  // is the user's call ("Start fresh"), never an implicit side effect of a revive.
  const handleRespawnSuggested = useStableCallback(async ({ taskId }: { taskId: string }) => {
    if (!task) return
    if (taskId !== task.id) return
    if (task.agent_id === 'terminal') return
    const sid = getMainSessionId(task.id)
    // Idempotent: if a PTY is already alive, another listener (or the user) beat
    // us to it — skip to avoid a double-spawn.
    try {
      if (await trpcClient.pty.exists.query({ sessionId: sid })) return
    } catch {
      return
    }
    await handleRestartTerminal()
  })
  useSubscription(
    trpc.pty.onRespawnSuggested.subscriptionOptions(undefined, {
      enabled: !!task && listen,
      onData: handleRespawnSuggested
    })
  )
  // A suggestion that arrived before this page mounted was held for it (see
  // taskPaneEvents.ts) — act on it now.
  const respawnTaskId = task?.id
  useEffect(() => {
    if (!respawnTaskId || !listen) return
    for (const ev of takeTaskPaneEvents(respawnTaskId, ['respawn-suggested'])) {
      if (ev.kind === 'respawn-suggested') void handleRespawnSuggested(ev.payload)
    }
  }, [respawnTaskId, listen, handleRespawnSuggested])

  // Ensure-alive: CLI-triggered (`slay pty respawn` w/ force=true, or
  // `slay pty start` / `slay tasks open --start` / auto-start w/ force=false).
  // Each REST call gets a unique reqId from main. We dedupe stale retries
  // (race: ack in-flight while main fires one more retry) by tracking handled
  // reqIds. Concurrent reqIds arriving during an in-flight run are coalesced —
  // they all receive the current run's outcome (idempotent).
  const ensureAliveInFlightRef = useRef(false)
  const ensureAlivePendingReqsRef = useRef<Set<number>>(new Set())
  const ensureAliveHandledReqsRef = useRef<number[]>([])
  // The `pty.onEnsureAlive` subscription and the `pty.ackEnsureAlive` mutation
  // share the same main-process pty emitter/ops, so the reqId received here is
  // the same one main expects on the ack round-trip.
  const handleEnsureAlive = useStableCallback(
    async ({ taskId, reqId, force }: { taskId: string; reqId: number; force: boolean }) => {
      if (!task) return
      if (taskId !== task.id) return
      // Stale retry for an already-completed reqId — re-ack idempotently.
      if (ensureAliveHandledReqsRef.current.includes(reqId)) {
        void trpcClient.pty.ackEnsureAlive.mutate({ reqId, result: 'ok' })
        return
      }
      // Fast path for non-forced ensure when PTY already alive — no work, no
      // coalescing. Main's `hasPty` short-circuit usually catches this before
      // the broadcast, but a race during spawn can land us here.
      if (!force) {
        const sid = getMainSessionId(task.id)
        try {
          if (await trpcClient.pty.exists.query({ sessionId: sid })) {
            ensureAliveHandledReqsRef.current.push(reqId)
            void trpcClient.pty.ackEnsureAlive.mutate({ reqId, result: 'already-alive' })
            return
          }
        } catch {
          void trpcClient.pty.ackEnsureAlive.mutate({ reqId, result: 'error' })
          return
        }
      }
      // In-flight: coalesce. The current run's result will ack this reqId too.
      if (ensureAliveInFlightRef.current) {
        ensureAlivePendingReqsRef.current.add(reqId)
        return
      }
      ensureAliveInFlightRef.current = true
      ensureAlivePendingReqsRef.current.add(reqId)
      let result: 'ok' | 'error' = 'error'
      const run = async (): Promise<void> => {
        if (force) {
          await handleRestartTerminal()
          result = 'ok'
        } else {
          // An explicit start (CLI cold-start): start the main agent whatever the
          // startup mode — a mounted TerminalStarter starts now, otherwise its
          // next mount does. <Terminal> then spawns via pty:create. Poll
          // pty.exists until alive or timeout.
          const sid = getMainSessionId(task.id)
          requestAgentStart(sid)
          const deadline = Date.now() + 5000
          while (Date.now() < deadline) {
            try {
              if (await trpcClient.pty.exists.query({ sessionId: sid })) {
                result = 'ok'
                break
              }
            } catch {
              break
            }
            await new Promise((r) => setTimeout(r, 100))
          }
        }
      }
      await run().finally(() => {
        const reqs = [...ensureAlivePendingReqsRef.current]
        ensureAlivePendingReqsRef.current.clear()
        for (const r of reqs) {
          ensureAliveHandledReqsRef.current.push(r)
          void trpcClient.pty.ackEnsureAlive.mutate({ reqId: r, result })
        }
        if (ensureAliveHandledReqsRef.current.length > 100) {
          ensureAliveHandledReqsRef.current = ensureAliveHandledReqsRef.current.slice(-50)
        }
        ensureAliveInFlightRef.current = false
      })
    }
  )
  useSubscription(
    trpc.pty.onEnsureAlive.subscriptionOptions(undefined, {
      enabled: !!task && listen,
      onData: handleEnsureAlive
    })
  )

  // Re-attach terminal (remount without killing PTY - reuses cached terminal)
  const handleReattachTerminal = useCallback(() => {
    if (!task) return
    setTerminalKey((k) => k + 1)
  }, [task, setTerminalKey])

  return {
    sessionIdCommand,
    showSessionBanner,
    showUnavailableBanner,
    detectedSessionId,
    setSessionUnavailableDismissed,
    handleDetectSessionId,
    getConversationIdForMode,
    handleUpdateSessionId,
    handleRestartTerminal,
    handleStopAgent,
    handleResetTerminal,
    handleSwitchSession,
    handleDeleteSession,
    handleTabSessionReset,
    handleTabSessionSwitch,
    handleReattachTerminal,
    handoffMode,
    handleHandoff,
    folderMove
  }
}
