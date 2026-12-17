import { recordClientEvent } from '@slayzone/diagnostics/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { readSettingForTask } from '../effective-setting'
import { useTRPCClient } from '../trpc'
import { hubAllows, readPrimedOr } from '@slayzone/transport/client'
import { toast } from '@slayzone/ui'
import type { ChatTimelineState } from '@slayzone/terminal/client'
import {
  agentStartsOnOpen,
  AGENT_STARTUP_SETTING,
  chatComputerCanStart,
  parseAgentStartupMode,
  type AgentState
} from '@slayzone/terminal-contracts'
import { resetChat } from './autocomplete/chat-actions'
import { trackChatLoading } from './chat-loading'
import type { ChatActions } from './autocomplete/types'

export interface UseChatLifecycleOpts {
  tabId: string
  taskId: string
  mode: string
  cwd: string
  providerFlagsOverride?: string | null
  /** How this tab's agent last ended (`terminal_tabs.agent_state`). */
  agentState?: AgentState
  /** The task's main tab: the startup mode applies. Other chat tabs only restore
   *  an agent that was running. */
  isMain?: boolean
  isTemporary?: boolean
  /** Task view on screen. Off screen (tab-bar restore on reload/restart) the
   *  startup mode only restores what `auto` would; the rest waits until shown. */
  shown?: boolean
  /** A hovered tab may read history before opening. Its lifecycle starts on selection. */
  prefetchOnly?: boolean
  /**
   * The chat's computer can run its agent now (the tab's chat availability, which is
   * read while the tab is on screen). A start deferred because that computer could
   * not run it waits for this. Absent = assume it can.
   */
  computerReady?: boolean
  chatApi: ChatActions
  inFlight: boolean
  hydrating: boolean
  /** The history failed to load (the chat shows its open failure). */
  loadFailed?: boolean
  state: ChatTimelineState
  resetTimeline: () => void
  setDraft: (value: string) => void
  clearQueue: () => Promise<void>
}

type ChatTarget = {
  tabId: string
  taskId: string
  mode: string
  cwd: string
  providerFlagsOverride: string | null
}

// Imperative bodies live outside the hook: the React Compiler cannot lower
// `finally` clauses or value blocks inside try/catch, so keeping them here lets
// the hook itself compile.
/**
 * Can the tab's chat computer run its agent now? Unknown (an older hub without the
 * read, a failed read) answers yes: the start is attempted as before.
 */
function computerCanStartNow(
  trpcClient: ReturnType<typeof useTRPCClient>,
  tabId: string
): Promise<boolean> {
  return Promise.resolve()
    .then(() =>
      readPrimedOr(trpcClient, 'chat.availability', { tabId }, () =>
        trpcClient.chat.availability.query({ tabId })
      )
    )
    .then(
      (status) => chatComputerCanStart(status.state),
      () => true
    )
}

async function restartChat(
  chatApi: ChatActions,
  target: ChatTarget,
  setRestarting: (v: boolean) => void
): Promise<void> {
  setRestarting(true)
  try {
    // Replace even a still-running process: its cached login may have been
    // revoked by an account switch. Keep the conversation and event history.
    await chatApi.restart(target)
  } catch (err) {
    toast(`Restart failed: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    setRestarting(false)
  }
}

async function runChatReset(
  chatApi: ChatActions,
  target: ChatTarget,
  inFlight: boolean,
  setResetting: (v: boolean) => void
): Promise<void> {
  try {
    await resetChat(chatApi, target, {
      interruptFirst: inFlight,
      onSuccess: () => toast('Chat reset'),
      onError: (err) => toast(`Reset failed: ${err instanceof Error ? err.message : String(err)}`)
    })
  } catch {
    /* handled via onError */
  } finally {
    setResetting(false)
  }
}

function recordInFlightFlip(
  trpcClient: ReturnType<typeof useTRPCClient>,
  prev: boolean | null,
  inFlight: boolean,
  { tabId, taskId, mode }: { tabId: string; taskId: string; mode: string },
  state: ChatTimelineState
): void {
  try {
    recordClientEvent(trpcClient, {
      event: 'renderer.chat.inFlight.flip',
      level: 'info',
      message: `inFlight ${prev ?? 'init'}→${inFlight}`,
      taskId,
      sessionId: state.sessionId,
      payload: {
        tabId,
        mode,
        from: prev,
        to: inFlight,
        userMessagesSent: state.userMessagesSent,
        resultCount: state.resultCount,
        sessionEnded: state.sessionEnded,
        timelineLen: state.timeline.length,
        lastEventKinds: state.timeline.slice(-5).map((it) => it?.kind ?? 'unloaded')
      }
    })
  } catch {
    /* diagnostics never escalate */
  }
}

/**
 * Owns chat-session *lifecycle*: reset / restart, the derived "session ended"
 * display flag, and three fire-and-forget effects:
 *
 *   - Startup: once hydration settles, auto-call `chat.start` (idempotent) when the
 *     startup mode says this agent starts on open (`agentStartsOnOpen`) — e.g. a
 *     subprocess that was alive last time, so the user lands in a live session
 *     without typing. Covers clean shutdown AND crash recovery (`running` is kept
 *     across shutdown by design). Otherwise the chat spawns when the user types.
 *   - Clear the queue on session end / reset.
 *   - Diagnostic: log every `inFlight` transition (with the counters that drive
 *     it + the last 5 timeline kinds) so a stuck indicator leaves evidence.
 */
export function useChatLifecycle({
  tabId,
  taskId,
  mode,
  cwd,
  providerFlagsOverride,
  agentState = 'stopped',
  isMain = false,
  isTemporary = false,
  shown = true,
  prefetchOnly = false,
  computerReady = true,
  chatApi,
  inFlight,
  hydrating,
  loadFailed = false,
  state,
  resetTimeline,
  setDraft,
  clearQueue
}: UseChatLifecycleOpts) {
  const trpcClient = useTRPCClient()
  const [resetting, setResetting] = useState(false)
  const [restarting, setRestarting] = useState(false)
  // Suppress "Session ended" UI during a reset/restart — process-exit fires between kill and
  // the new session's turn-init, creating a brief flash of the ended state. Also suppress
  // on `notStarted` (lazy-mount with no spawn yet) — there's nothing to restart, and the
  // user can just type to trigger the first spawn.
  const displaySessionEnded = state.sessionEnded && !state.notStarted && !resetting && !restarting

  // Startup: decided once, against the state the tab was opened with (a later
  // exit must not restart it). Waits for hydration so the spawn carries the
  // conversation id.
  const [openState] = useState(() => ({ agentState, isMain, isTemporary }))
  const autoStartedRef = useRef(false)
  // 'now' = start, 'shown' = start once the task is on screen (effect below),
  // 'computer' = start once on screen AND its computer can run it (it could not
  // when decided: offline, upgrading, … — attempting it then only failed, one
  // toast per restored tab, while the chat already says why), 'none' = leave it
  // for the user.
  const [startDecision, setStartDecision] = useState<'now' | 'shown' | 'computer' | 'none' | null>(
    null
  )
  useEffect(() => {
    if (hydrating || autoStartedRef.current) return
    autoStartedRef.current = true
    // Not cancelled on re-render: the ref makes this one-shot, so a cancelled
    // query would never start the agent (`chatApi` identity can change per render).
    void Promise.all([
      readSettingForTask(trpcClient, AGENT_STARTUP_SETTING, taskId),
      hubAllows(trpcClient, 'chat.start'),
      computerCanStartNow(trpcClient, tabId)
    ])
      .then(([raw, canStart, computerCan]) => {
        // Older hubs and narrower credentials may deny startup. Restoring a tab
        // must not issue a forbidden spawn or leave the startup card loading.
        if (!canStart) {
          setStartDecision('none')
          return
        }
        const starts = (decision: 'now' | 'shown'): void =>
          setStartDecision(computerCan ? decision : 'computer')
        if (!openState.isMain) {
          if (openState.agentState === 'running') starts('now')
          else setStartDecision('none')
          return
        }
        const rule = {
          mode: parseAgentStartupMode(raw),
          state: openState.agentState,
          isTemporary: openState.isTemporary
        }
        if (agentStartsOnOpen({ ...rule, shown: false })) starts('now')
        else if (agentStartsOnOpen({ ...rule, shown: true })) starts('shown')
        else setStartDecision('none')
      })
      .catch(() => {
        // Best-effort — the chat still spawns when the user types.
        setStartDecision('none')
      })
  }, [hydrating, openState, trpcClient, tabId, taskId])
  // Still coming up (the startup card counts it, see chat-loading.ts): until the
  // decision lands. A 'now' start is requested in the same commit (effect below),
  // after which the hub reports the agent itself. A failed load is shown in the
  // chat, not waited on.
  const loading = startDecision === null && !loadFailed
  useEffect(() => (loading ? trackChatLoading() : undefined), [loading])
  const startFiredRef = useRef(false)
  /** The start went out as a restore (hidden tab) and has not been re-asked as the user's. */
  const restoreStartRef = useRef(false)
  useEffect(() => {
    if (prefetchOnly || startDecision === null || startDecision === 'none') return
    if (startDecision === 'shown' && !shown) return
    if (startDecision === 'computer' && !(shown && computerReady)) return
    if (startFiredRef.current) return
    startFiredRef.current = true
    // 'now' off screen = reopening the workspace (a restore: the computer starts
    // these a few at a time, after anything a user asked for). On screen, or
    // 'shown', the user is looking at it: it goes first.
    const restore = startDecision === 'now' && !shown
    restoreStartRef.current = restore
    // The computer tracks queued process starts. A full computer can wait
    // indefinitely, so the renderer's history-restoration slots must be free.
    void chatApi
      .start({
        tabId,
        taskId,
        mode,
        cwd,
        providerFlagsOverride: providerFlagsOverride ?? null,
        reason: restore ? 'restore' : 'user'
      })
      .catch((err: unknown) => {
        // Also shown in the chat itself (the start failure card); never silent.
        toast(`Couldn't start the agent: ${err instanceof Error ? err.message : String(err)}`)
      })
  }, [
    startDecision,
    shown,
    prefetchOnly,
    computerReady,
    chatApi,
    tabId,
    taskId,
    mode,
    cwd,
    providerFlagsOverride
  ])

  // Revealed while its restore still waits for an agent-start slot (the hub
  // restores every chat that ran at shutdown, a few at a time): ask again as the
  // user's start, which moves the queued start to the front. Once; idempotent for
  // an agent that is up meanwhile, and its failure is the first start's to show.
  const notStarted = state.notStarted
  useEffect(() => {
    if (!shown || !restoreStartRef.current || !notStarted) return
    restoreStartRef.current = false
    void chatApi
      .start({
        tabId,
        taskId,
        mode,
        cwd,
        providerFlagsOverride: providerFlagsOverride ?? null,
        reason: 'user'
      })
      .catch(() => {
        /* reported by the first start */
      })
  }, [shown, notStarted, chatApi, tabId, taskId, mode, cwd, providerFlagsOverride])

  const handleRestart = useCallback(async () => {
    if (restarting) return
    await restartChat(
      chatApi,
      { tabId, taskId, mode, cwd, providerFlagsOverride: providerFlagsOverride ?? null },
      setRestarting
    )
  }, [restarting, chatApi, tabId, taskId, mode, cwd, providerFlagsOverride])

  const handleReset = useCallback(async () => {
    if (resetting) return
    setResetting(true)
    // Clear timeline + ended-state immediately so UI re-enables input while new session spawns.
    resetTimeline()
    setDraft('')
    void clearQueue()
    await runChatReset(
      chatApi,
      { tabId, taskId, mode, cwd, providerFlagsOverride: providerFlagsOverride ?? null },
      inFlight,
      setResetting
    )
  }, [
    resetting,
    inFlight,
    chatApi,
    tabId,
    taskId,
    mode,
    cwd,
    providerFlagsOverride,
    resetTimeline,
    setDraft,
    clearQueue
  ])

  // Clear queue on session end / reset.
  useEffect(() => {
    if (!prefetchOnly && state.sessionEnded) void clearQueue()
  }, [prefetchOnly, state.sessionEnded, clearQueue])

  // Diagnostic: log every inFlight transition (incl. baseline post-hydrate) with
  // the counters that drive `isInFlight` plus the last 5 timeline kinds. Captures
  // evidence next time the indicator gets stuck without forcing a repro.
  // Re-runs on any other `state` change are no-ops: the guard only records a flip.
  const prevInFlightRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (hydrating) return
    const prev = prevInFlightRef.current
    prevInFlightRef.current = inFlight
    if (prev === inFlight) return
    recordInFlightFlip(trpcClient, prev, inFlight, { tabId, taskId, mode }, state)
  }, [inFlight, hydrating, tabId, taskId, mode, state, trpcClient])

  return { resetting, restarting, displaySessionEnded, handleReset, handleRestart }
}
