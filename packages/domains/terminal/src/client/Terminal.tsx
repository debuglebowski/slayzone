// IMPORTANT: Import via `./LazyTerminal` from consumer code, not this file
// directly. This module pulls in xterm + addons + xterm.css (~440KB minified)
// which the LazyTerminal wrapper splits into its own chunk via React.lazy.
// Direct imports from `./Terminal` will land xterm back in the main renderer
// bundle and undo the boot-time split. The package's "./client/Terminal"
// export exists only for the lazy wrapper itself.
import { ptyBufferSince, ptyWrite, notifyOnPtyWriteFailure } from './direct-pty'
import { useDirectPtyLink } from './useDirectPtyLink'
import {
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useState,
  forwardRef,
  useImperativeHandle
} from 'react'
import { useRefOpener, useRefScope } from '@slayzone/refs/client'
import type { RefTarget } from '@slayzone/refs'
import { useResubscribeOnComputerConnect, useSubscription } from '@slayzone/transport/client'
import { useTRPC, useTRPCClient } from './trpc'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import {
  detectPlatform,
  matchesShortcut,
  yieldsToText,
  useShortcutStore,
  useStableCallback,
  PulseGrid,
  safeClipboardWriteText,
  safeClipboardReadText,
  useVisibleInterval
} from '@slayzone/ui'
import { SerializeAddon } from '@xterm/addon-serialize'
import { SearchAddon } from '@xterm/addon-search'
import type { WebglAddon } from '@xterm/addon-webgl'
import type { WebLinkProvider } from './web-link-provider'
import { unregisterTestTerminalLinks } from './xterm-init'
import { initTerminalSession, type TerminalInitOptions } from './terminal-session-init'
import { watchTerminalFocusLoss } from './terminal-focus-watch'
import { reportTaskOpenAfterPaint } from '../shared/chat-open-timing'
import { taskIdFromSessionId } from './session-id'
import { installTerminalFileInput } from './terminal-file-input'
import { correctAtlas } from './webgl-loader'
import { isParked, unparkToDom } from './renderer-park'
import { promoteInitSlot } from './terminal-init-scheduler'
import { noteTerminalMounted } from './open-trace'
import { checkCachedIdentity, checkTerminalIdentity } from './terminal-identity'
import { touchTerminalMru } from './terminal-mru'
import type { ScrambleProbe } from './scramble-detector'
import { decideThrottle, DEFAULT_THROTTLE_OPTIONS } from './paint-throttle'
import { diag } from './terminal-webgl-diag'
import { trimSelectionTrailingSpaces } from './Terminal.utils'
import { syncMacOptionIsMeta } from './option-as-meta'
import { noteTerminalOutput } from './focus-loss-diag'
import { useUnattachedSession } from './useUnattachedSession'
import { TerminalDeadOverlay } from './TerminalDeadOverlay'
import { useFlagAfter } from './settled-flag'
import { TerminalComputerOffline } from './TerminalComputerOffline'
import { isComputerOfflineError, useComputerOffline } from './useComputerOffline'
import '@xterm/xterm/css/xterm.css'

import { downgradedSessions, fakeDowngradeRegistry } from './terminal-webgl-sessions'
import {
  getTerminal,
  setTerminal,
  markSkipCache,
  disposeTerminal,
  updateAllThemes,
  unregisterActiveAddon,
  unregisterActiveTerminal,
  getLiveTerminals
} from './terminal-cache'
import { usePty } from './PtyContext'
import { holdAtLatest, useShowLatest } from './show-latest'
import { endedSessionState, useSessionState } from './useTerminalStateStore'
import { useTheme, useAppearance } from '@slayzone/ui'
import { getThemeTerminalColors } from '@slayzone/ui'
import { TerminalSearchBar } from './TerminalSearchBar'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { startingWatchdogVerdict, STARTING_WATCHDOG_INTERVAL_MS } from './starting-watchdog'
import type { TerminalProps, TerminalHandle } from './Terminal.types'
import {
  chatAgentIdForTerminal,
  stripUnderlineCodes,
  KITTY_SHIFT_ENTER,
  DETECTION_ENGINES
} from '@slayzone/terminal-contracts'
import { useTrack } from '@slayzone/telemetry/client'
import { TerminalStartError } from './TerminalStartError'
import type { SeqChunk } from './catch-up-merge'
import { createCatchUpController } from './catch-up-controller'

export type { TerminalProps, TerminalHandle } from './Terminal.types'

/** App shortcuts that win over the terminal even while it has focus. */
const APP_KEYS_OVER_TERMINAL = [
  'next-task-tab',
  'prev-task-tab',
  'nav-back',
  'nav-forward'
] as const

/** Host style for a terminal nobody can see — see the host `<div>` below. */
const REPLAY_COVER_DELAY_MS = 300

const HIDDEN_HOST_STYLE = { contentVisibility: 'hidden' } as const

/** Period of the atlas-correction heartbeat (see the heartbeat effect below). */
let atlasHeartbeatMs = 30_000
/** Re-arms every mounted terminal's heartbeat timer at the current period. */
const heartbeatRearms = new Set<() => void>()

/**
 * e2e seam: `window.__slayzone_setAtlasHeartbeatMs(ms)` changes the heartbeat
 * period on every mounted terminal at once, so a spec can observe repeated
 * heartbeat repacks without a 70s idle soak. The product never calls it.
 */
function installHeartbeatSeam(): void {
  ;(
    window as unknown as {
      __slayzone_setAtlasHeartbeatMs?: (ms: number) => void
    }
  ).__slayzone_setAtlasHeartbeatMs = (ms) => {
    atlasHeartbeatMs = ms
    for (const rearm of heartbeatRearms) rearm()
  }
}

export const Terminal = forwardRef<TerminalHandle, TerminalProps>(function Terminal(
  {
    sessionId,
    cwd,
    mode = 'claude-code',
    conversationId,
    existingConversationId,
    supportsSessionId = true,
    providerFlags,
    executionContext,
    isActive = true,
    paused = false,
    onAttached,
    onStartFresh,
    onReady,
    onFirstInput,
    onRetry,
    onRemount,
    onOpenUrl,
    onOpenFile
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<XTerm | null>(null)
  const { track } = useTrack()

  const fitAddonRef = useRef<FitAddon | null>(null)
  const serializeAddonRef = useRef<SerializeAddon | null>(null)
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const webglAddonRef = useRef<WebglAddon | null>(null)
  const linkProviderRef = useRef<WebLinkProvider | null>(null)
  const webglRafIdRef = useRef<number | null>(null)
  const atlasCorrectionRafRef = useRef<number | null>(null)
  // Signal B (frame-time heartbeat) cleanup handle.
  const frameTimeStopRef = useRef<(() => void) | null>(null)
  // Signal C (WebGL canvas scramble probe) handle.
  const scrambleProbeRef = useRef<ScrambleProbe | null>(null)
  // Set by init: attach this terminal's on-screen renderer (see the reveal effect).
  const ensureRendererRef = useRef<((opts: { sync: boolean }) => void) | null>(null)
  const clearedSeqRef = useRef<number | null>(null)
  const initializedRef = useRef(false)
  const lastRenderedSeqRef = useRef<number>(-1)
  const resizeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const dragCounter = useRef(0)
  const [searchOpen, setSearchOpen] = useState(false)
  // The search bar renders from state, not from searchAddonRef (a ref read during render).
  const [searchAddon, setSearchAddon] = useState<SearchAddon | null>(null)
  const [searchFocusToken, setSearchFocusToken] = useState(0)
  const [isInitializing, setIsInitializing] = useState(true)
  const [isReplaying, setIsReplaying] = useState(false)
  // True from a hibernated-session reopen until the resumed CLI's first live
  // output arrives (or the cap fires). Keeps the loading overlay up instead of
  // flashing a blank terminal during the resume boot gap.
  const [isResuming, setIsResuming] = useState(false)
  const isResumingRef = useRef(false)
  const resumeCapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    noteTerminalMounted(sessionId)
  }, [sessionId])
  useEffect(() => {
    return () => {
      if (resumeCapTimerRef.current) clearTimeout(resumeCapTimerRef.current)
    }
  }, [])
  const [initError, setInitError] = useState<string | null>(null)
  const [initErrorCode, setInitErrorCode] = useState<string | null>(null)
  /** Bumped to initialise again from scratch, in place. */
  const [initAttempt, setInitAttempt] = useState(0)
  const [deadExitCode, setDeadExitCode] = useState<number | null>(null)
  const [deadCrashOutput, setDeadCrashOutput] = useState<string | null>(null)
  // Structured error code from the CLI at exit (e.g. SESSION_NOT_FOUND), carried
  // on `pty:exit`. Drives the error-specific dead overlay (see issue #90).
  const [deadReason, setDeadReason] = useState<string | null>(null)
  /** Why the session ended, when the exit code can't say (see exit-description.ts). */
  const [deadExitReason, setDeadExitReason] = useState<string | null>(null)
  const [deadExitDetail, setDeadExitDetail] = useState<string | null>(null)
  const [doctorResults, setDoctorResults] = useState<
    import('@slayzone/terminal-contracts').ValidationResult[] | null
  >(null)
  const [doctorLoading, setDoctorLoading] = useState(false)

  // Refs for callbacks to prevent initTerminal dependency churn. A callback that
  // updates task state in the parent recreates callback refs, which would
  // abort+restart initTerminal mid-initialization — causing a data loss window
  // where PTY output is silently dropped. Reading through refs breaks that cycle.
  const onStartFreshRef = useRef(onStartFresh)
  const onReadyRef = useRef(onReady)
  const isActiveRef = useRef(isActive)
  const pausedRef = useRef(paused)
  const onAttachedRef = useRef(onAttached)
  const onFirstInputRef = useRef(onFirstInput)
  const onOpenUrlRef = useRef(onOpenUrl)
  const onOpenFileRef = useRef(onOpenFile)
  // The app's reference opener (`@slayzone/refs`), scoped to this terminal's task.
  const openRef = useRefOpener()
  const refScope = useRefScope()
  const onOpenRefRef = useRef<((target: RefTarget, opts: { background: boolean }) => void) | null>(
    null
  )
  const hasCalledFirstInputRef = useRef(false)

  // Adaptive paint cadence (see SLOW_DRIP_THRESHOLD_MS etc. at module top).
  // Bumped from both the keystroke `onData` handler and the PTY data
  // subscription so either user activity or fresh data drops the throttle.
  const lastActivityTimeRef = useRef<number>(performance.now())
  const floodScoreRef = useRef<number>(0)
  const skipCounterRef = useRef<number>(0)
  // Throttle for the idle-close "user engaged" report (pty:touch).
  const lastTouchSentRef = useRef<number>(0)
  // Populated by the batcher useEffect with a synchronous flush. The
  // reactivation effect calls this BEFORE the replay path's getBufferSince
  // so any throttled-but-pending chunks land in lastRenderedSeqRef first,
  // preventing replay from re-fetching them and double-writing.
  const forceFlushRef = useRef<(() => void) | null>(null)

  // Refs for creation-only props — these are only read during PTY creation (the
  // !exists branch), never during reattach. Using refs avoids recreating initTerminal
  // (and triggering a detach→reattach cycle + SIGWINCH) when the parent re-renders
  // with new object references (e.g. executionContext from JSON.parse on every loadData).
  const conversationIdRef = useRef(conversationId)
  const existingConversationIdRef = useRef(existingConversationId)
  const providerFlagsRef = useRef(providerFlags)
  const executionContextRef = useRef(executionContext)

  const trpcClient = useTRPCClient()
  const trpc = useTRPC()
  // Output, keystrokes and backfill straight from the session's computer when it
  // can be reached (docs/direct-link.md); the hub relay otherwise.
  useDirectPtyLink(sessionId)
  const {
    subscribe,
    subscribeExit,
    subscribeAvailability,
    getCrashOutput,
    resetTaskState,
    cleanupTask
  } = usePty()
  const { terminalThemeId, contentVariant } = useTheme()
  const {
    terminalFontSize,
    terminalFontFamily,
    terminalScrollback,
    terminalForceCompatibilityRenderer,
    terminalOptionAsMeta
  } = useAppearance()
  // Ref so the inline-defined `triggerWebglLoad` + cache-reattach path see
  // the current setting value without closure staleness.
  const forceCompatRef = useRef(terminalForceCompatibilityRenderer)
  // Read per keystroke by the key handler — a settings change reaches live,
  // cached and reattached terminals without re-init.
  const optionAsMetaRef = useRef(terminalOptionAsMeta)

  const resolvedTerminalTheme = getThemeTerminalColors(terminalThemeId, contentVariant)
  const resolvedTerminalVariant = contentVariant
  // Values a (re)init reads without re-initializing when they change — font,
  // theme and scrollback changes are applied to the live terminal by the
  // effects below.
  const initOptionsRef = useRef<TerminalInitOptions>({
    fontSize: terminalFontSize,
    fontFamily: terminalFontFamily,
    scrollback: terminalScrollback,
    theme: resolvedTerminalTheme,
    variant: resolvedTerminalVariant,
    supportsSessionId
  })

  // Commit the latest props/settings into the refs above. Written here (not
  // during render) and before any layout/passive effect of the same commit, so
  // initTerminal and the xterm handlers always read what was last committed.
  useInsertionEffect(() => {
    onStartFreshRef.current = onStartFresh
    onReadyRef.current = onReady
    isActiveRef.current = isActive
    pausedRef.current = paused
    onAttachedRef.current = onAttached
    onFirstInputRef.current = onFirstInput
    onOpenUrlRef.current = onOpenUrl
    onOpenFileRef.current = onOpenFile
    onOpenRefRef.current = openRef
      ? (target, opts) =>
          openRef(target, {
            ...opts,
            taskId: refScope.taskId ?? undefined,
            hubId: refScope.hubId ?? null
          })
      : null
    conversationIdRef.current = conversationId
    existingConversationIdRef.current = existingConversationId
    providerFlagsRef.current = providerFlags
    executionContextRef.current = executionContext
    forceCompatRef.current = terminalForceCompatibilityRenderer
    optionAsMetaRef.current = terminalOptionAsMeta
    initOptionsRef.current = {
      fontSize: terminalFontSize,
      fontFamily: terminalFontFamily,
      scrollback: terminalScrollback,
      theme: resolvedTerminalTheme,
      variant: resolvedTerminalVariant,
      supportsSessionId
    }
  })

  // Re-rasterize the WebGL atlas after a post-startup `fit()`. A fit changes the
  // char-cell geometry; webgl-loader only corrects the atlas across the startup
  // window, so a resize / font change after that leaves the atlas built against
  // stale metrics and the screen scrambles. rAF-debounced so a resize drag (many
  // fits per second) coalesces to one correction on the settled frame. No-op when
  // the DOM renderer is active (no addon).
  const scheduleAtlasCorrection = useCallback(
    (site = 'fit'): void => {
      if (atlasCorrectionRafRef.current !== null) {
        cancelAnimationFrame(atlasCorrectionRafRef.current)
      }
      atlasCorrectionRafRef.current = requestAnimationFrame(() => {
        atlasCorrectionRafRef.current = null
        const addon = webglAddonRef.current
        const terminal = terminalRef.current
        if (addon && terminal) {
          // getLiveTerminals: the atlas is SHARED across panes, so the repack
          // invalidates every one of them — each needs a frame or it keeps
          // painting stale texcoords. See correctAtlas.
          correctAtlas(addon, terminal, sessionId, site, getLiveTerminals)
          // The atlas was just intentionally re-rasterized — the scramble probe's
          // current baseline points at the *old* atlas pixels and would now flag
          // every cell as drift. Re-baseline so the probe tracks the new atlas.
          scrambleProbeRef.current?.rebaseline()
        }
      })
    },
    [sessionId]
  )

  // Idempotent fit: only calls fit() when the proposed geometry (measured from
  // the current container width + cell size) differs from what the terminal
  // currently renders. Safe to call at any time — a matching geometry is a
  // no-op, so it can back every fit trigger without spurious SIGWINCH/atlas
  // churn. Covers BOTH drift axes: a container-width change (the mount race)
  // and a cell-size change (webfont FOUT swapping the measured cell after the
  // init fit). Returns true when it actually re-fit.
  const ensureFit = useCallback(
    (site: string): boolean => {
      const terminal = terminalRef.current
      const fitAddon = fitAddonRef.current
      if (!terminal || !fitAddon) return false
      const proposed = fitAddon.proposeDimensions()
      if (!proposed || Number.isNaN(proposed.cols) || Number.isNaN(proposed.rows)) return false
      if (proposed.cols === terminal.cols && proposed.rows === terminal.rows) return false
      fitAddon.fit()
      diag(sessionId, 'fit', { site, terminal })
      scheduleAtlasCorrection(`fit:${site}`)
      return true
    },
    [sessionId, scheduleAtlasCorrection]
  )

  const wasActiveRef = useRef(isActive)

  // Reactive store value; local ptyState mirrors it but also carries transient
  // watchdog overrides ('dead'/'error') reasserted by the next store change.
  const storeState = useSessionState(sessionId)
  const [ptyState, setPtyState] = useState<TerminalState>(() => storeState)
  // Mirror for non-reactive reads (e.g. the focus-loss diagnostic below) so we
  // can include the current state without re-subscribing the listener effect.
  const ptyStateRef = useRef(ptyState)
  useEffect(() => {
    ptyStateRef.current = ptyState
  }, [ptyState])

  const clearBufferWithoutRestart = useCallback(async (): Promise<void> => {
    const result = await trpcClient.pty.clearBuffer.mutate({ sessionId })
    if (!result.success) return

    clearedSeqRef.current = result.clearedSeq
    terminalRef.current?.clear()
    terminalRef.current?.write('\x1b[0m')
  }, [sessionId, trpcClient])

  useImperativeHandle(ref, () => ({
    focus: () => terminalRef.current?.focus(),
    hasSelection: () => terminalRef.current?.hasSelection() ?? false,
    getSelection: () => trimSelectionTrailingSpaces(terminalRef.current?.getSelection() ?? ''),
    selectAll: () => terminalRef.current?.selectAll(),
    scrollToBottom: () => terminalRef.current?.scrollToBottom(),
    openSearch: () => {
      setSearchOpen(true)
      setSearchFocusToken((t) => t + 1)
    },
    clearBuffer: clearBufferWithoutRestart
  }))

  // Bytes this component types into its own pty; a lost write is reported.
  const sendToPty = useCallback(
    (data: string): void => {
      notifyOnPtyWriteFailure(sessionId, data, ptyWrite(trpcClient, sessionId, data))
    },
    [sessionId, trpcClient]
  )

  // xterm's custom key filter: `false` = xterm ignores the key (the app, or this
  // handler, owns it); `true` = xterm processes it as terminal input. Bindings are
  // read from the store per keystroke, so a rebind applies without a re-init.
  const handleTerminalKeyEvent = useCallback(
    (e: KeyboardEvent): boolean => {
      const term = terminalRef.current
      // Which Option key means Meta depends on the very key pressed.
      syncMacOptionIsMeta(term, e, optionAsMetaRef.current)
      const pressed = e.type === 'keydown'

      // Ctrl+Tab / Ctrl+Shift+Tab: the app's tab cycling.
      if (e.ctrlKey && e.key === 'Tab') return false

      const { getKeys, isRecording } = useShortcutStore.getState()
      for (const id of APP_KEYS_OVER_TERMINAL) {
        const keys = getKeys(id)
        // Caret-moving bindings (⌘←) stay with the shell's line editing.
        if (matchesShortcut(e, keys) && !yieldsToText(id, keys)) return false
      }

      // Claude Code: Shift+Enter is a newline in its prompt, sent as the kitty sequence.
      const plainShiftEnter =
        e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
      if (mode === 'claude-code' && plainShiftEnter) {
        if (pressed) sendToPty(KITTY_SHIFT_ENTER)
        return false
      }

      if (pressed && !isRecording) {
        if (matchesShortcut(e, getKeys('terminal-search'))) {
          setSearchOpen(true)
          setSearchFocusToken((n) => n + 1)
          track('terminal_search_used')
          return false
        }
        if (matchesShortcut(e, getKeys('terminal-clear'))) {
          void clearBufferWithoutRestart()
          return false
        }
      }

      // Linux/Windows copy & paste: the container's capture listener handles them.
      if (pressed && e.ctrlKey && e.shiftKey && (e.code === 'KeyC' || e.code === 'KeyV')) {
        return false
      }

      // macOS Option+←/→: readline's word jumps (ESC b / ESC f).
      if (
        pressed &&
        e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        detectPlatform() === 'mac' &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        sendToPty(e.key === 'ArrowLeft' ? '\x1bb' : '\x1bf')
        return false
      }

      // Cmd/Ctrl+↑/↓: jump to either end of the scrollback.
      if ((e.metaKey || e.ctrlKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (pressed) {
          if (e.key === 'ArrowUp') term?.scrollToTop()
          else term?.scrollToBottom()
        }
        return false
      }

      return true
    },
    [mode, sendToPty, track, clearBufferWithoutRestart]
  )

  // Catch-ups from the scrollback (tab activation, a computer reconnect): one at a
  // time, live chunks held meanwhile and merged by seq — each written once, in
  // order, and never dropped (not even when the tab switches mid-catch-up).
  // Direct-aware: the computer's scrollback over the direct link when the session
  // has a lease, else the hub's.
  const fetchSince = useStableCallback((afterSeq: number) =>
    ptyBufferSince(trpcClient, sessionId, afterSeq)
  )
  const writeChunk = useStableCallback((chunk: SeqChunk) => {
    terminalRef.current?.write(chunk.data)
    lastRenderedSeqRef.current = chunk.seq
  })
  const writePrelude = useStableCallback((prelude: string) => {
    terminalRef.current?.write(prelude)
  })
  const readRenderedSeq = useStableCallback(() => lastRenderedSeqRef.current)
  const readClearedSeq = useStableCallback(() => clearedSeqRef.current)
  const flushPending = useStableCallback(() => forceFlushRef.current?.())
  const [catchUp] = useState(() =>
    createCatchUpController({
      fetchSince,
      write: writeChunk,
      writePrelude,
      renderedSeq: readRenderedSeq,
      clearedSeq: readClearedSeq,
      flushPending
    })
  )

  // Write what this terminal has not rendered yet (seq > lastRenderedSeq), from the
  // session's scrollback — the computer's, when it owns it.
  const replayMissed = useStableCallback(async (isCancelled: () => boolean = () => false) => {
    if (!terminalRef.current) return
    const { wrote } = await catchUp.run(isCancelled)
    if (!wrote || isCancelled()) return
    setIsReplaying(true)
    // Wait for xterm to finish processing all queued writes
    if (terminalRef.current) {
      await new Promise<void>((resolve) => terminalRef.current!.write('', resolve))
    }
  })

  // The session's computer offline: say so; on reconnect, catch up then clear.
  const { offline: computerOffline, markOffline: markComputerOffline } = useComputerOffline({
    sessionId,
    subscribeAvailability,
    catchUp: () => replayMissed().finally(() => setIsReplaying(false))
  })

  // A restore from an older snapshot (the page open's): write what came after it.
  const catchUpAfterRestore = useStableCallback(() => {
    void replayMissed()
      .catch((err: unknown) => {
        if (isComputerOfflineError(err)) markComputerOffline()
      })
      .finally(() => setIsReplaying(false))
  })

  const initTerminal = useCallback(
    (signal: AbortSignal) =>
      initTerminalSession(
        {
          sessionId,
          cwd,
          mode,
          trpcClient,
          resetTaskState,
          handleTerminalKeyEvent,
          clearBufferWithoutRestart,
          scheduleAtlasCorrection,
          optionsRef: initOptionsRef,
          containerRef,
          terminalRef,
          fitAddonRef,
          serializeAddonRef,
          searchAddonRef,
          webglAddonRef,
          linkProviderRef,
          webglRafIdRef,
          frameTimeStopRef,
          scrambleProbeRef,
          ensureRendererRef,
          initializedRef,
          lastRenderedSeqRef,
          resizeDebounceRef,
          isResumingRef,
          isActiveRef,
          resumeCapTimerRef,
          hasCalledFirstInputRef,
          lastActivityTimeRef,
          forceCompatRef,
          onAttachedRef,
          onReadyRef,
          onFirstInputRef,
          onOpenUrlRef,
          onOpenFileRef,
          onOpenRefRef,
          conversationIdRef,
          existingConversationIdRef,
          providerFlagsRef,
          executionContextRef,
          setIsInitializing,
          setInitError,
          setInitErrorCode,
          setPtyState,
          setIsResuming,
          setSearchAddon,
          markComputerOffline,
          catchUp: catchUpAfterRestore
        },
        signal
      ),
    [
      sessionId,
      cwd,
      mode,
      resetTaskState,
      handleTerminalKeyEvent,
      clearBufferWithoutRestart,
      trpcClient,
      scheduleAtlasCorrection,
      markComputerOffline,
      catchUpAfterRestore
    ]
  )

  // Initialize terminal. A layout effect, so that when a task page moves (tab
  // <-> Slay Mode) the old pane caches its xterm before the new pane mounts in
  // the same commit, and the new pane shows it on its first frame: no loader,
  // no blank frame (e2e core/305).
  useLayoutEffect(() => {
    const controller = new AbortController()
    const container = containerRef.current
    initTerminal(controller.signal)

    return () => {
      controller.abort()
      if (resizeDebounceRef.current) {
        clearTimeout(resizeDebounceRef.current)
        resizeDebounceRef.current = null
      }
      // Cancel a pending WebGL load if the component unmounts before its rAF fires.
      if (webglRafIdRef.current !== null) {
        cancelAnimationFrame(webglRafIdRef.current)
        webglRafIdRef.current = null
      }
      // Cancel a pending post-fit atlas correction.
      if (atlasCorrectionRafRef.current !== null) {
        cancelAnimationFrame(atlasCorrectionRafRef.current)
        atlasCorrectionRafRef.current = null
      }
      // Dispose scramble-detector handles. The cached addon stays in the
      // module cache, but its monitors die with this component — the
      // re-mounting component re-installs them via `installRendererMonitors`.
      frameTimeStopRef.current?.()
      frameTimeStopRef.current = null
      scrambleProbeRef.current?.dispose()
      scrambleProbeRef.current = null
      fakeDowngradeRegistry.delete(sessionId)
      ensureRendererRef.current = null
      unregisterActiveAddon(sessionId)
      // Drop the mounted-terminal registration. The instance stays reachable for
      // the atlas broadcast via the module cache below (setTerminal) when it is
      // cached; if it is disposed instead, it must not be broadcast to at all.
      unregisterActiveTerminal(sessionId)
      // Serialize state before caching
      let serializedState: string | undefined
      if (serializeAddonRef.current && terminalRef.current) {
        try {
          serializedState = serializeAddonRef.current.serialize()
        } catch {
          // Serialize failed, continue without it
        }
      }

      // Detach terminal from DOM and cache it (don't dispose)
      if (
        terminalRef.current &&
        fitAddonRef.current &&
        serializeAddonRef.current &&
        searchAddonRef.current
      ) {
        const element = terminalRef.current.element
        if (element && element.parentNode) {
          element.parentNode.removeChild(element)
          checkCachedIdentity(sessionId, element)
          setTerminal(sessionId, {
            terminal: terminalRef.current,
            fitAddon: fitAddonRef.current,
            serializeAddon: serializeAddonRef.current,
            searchAddon: searchAddonRef.current,
            webglAddon: webglAddonRef.current ?? undefined,
            element,
            serializedState,
            mode,
            lastRenderedSeq: lastRenderedSeqRef.current,
            linkProvider: linkProviderRef.current ?? undefined
          })
        }
      }
      terminalRef.current = null
      fitAddonRef.current = null
      serializeAddonRef.current = null
      searchAddonRef.current = null
      setSearchAddon(null)
      webglAddonRef.current = null
      initializedRef.current = false

      unregisterTestTerminalLinks(sessionId, linkProviderRef.current)
      linkProviderRef.current = null

      // Shown at init start but never adopted (init cancelled before reattach):
      // it stays cached, out of this pane.
      const shown = getTerminal(sessionId)?.element
      if (shown && container && shown.parentNode === container) shown.remove()
    }
  }, [initTerminal, sessionId, mode, initAttempt])

  // Opened while its computer was not connected (the app just started: tabs restore
  // before the local computer is up). Nothing was started, so start on the next connect.
  const startRefusedOffline = initErrorCode === 'computer-offline'
  const startAgain = useStableCallback(() => {
    markSkipCache(sessionId)
    setPtyState('starting')
    setInitAttempt((n) => n + 1)
  })
  useResubscribeOnComputerConnect({
    status: startRefusedOffline ? 'error' : 'pending',
    reset: startAgain
  })

  // Subscribe to PTY events via context (survives view switches)
  // Batch writes with rAF to avoid per-chunk canvas repaints during fast output.
  // On slow-drip output the batcher additionally throttles to ~20fps — see the
  // adaptive cadence constants at the top of this module.
  useEffect(() => {
    let pendingChunks: string[] = []
    let pendingSeq = -1
    let rafId: number | null = null

    const flush = (): void => {
      rafId = null
      if (pendingChunks.length === 0) return
      if (!terminalRef.current) return

      // Second-pass underline strip — catches split sequences across chunks
      // (now joined) and any codes the server filter missed. Required for
      // the WebGL renderer which ignores CSS overrides.
      const joined = stripUnderlineCodes(pendingChunks.join(''))

      const decision = decideThrottle(
        performance.now(),
        joined.length,
        {
          lastActivityTime: lastActivityTimeRef.current,
          floodScore: floodScoreRef.current,
          skipCounter: skipCounterRef.current
        },
        DEFAULT_THROTTLE_OPTIONS
      )
      floodScoreRef.current = decision.nextFloodScore
      skipCounterRef.current = decision.nextSkipCounter
      if (decision.skip) {
        // Re-arm one rAF, do NOT write. Chunks stay queued; the next
        // (or eventually un-throttled) flush drains them in one write.
        rafId = requestAnimationFrame(flush)
        return
      }

      terminalRef.current.write(joined)
      noteTerminalOutput() // breadcrumb for the focus-loss output-correlation field
      lastRenderedSeqRef.current = pendingSeq
      pendingChunks = []
      pendingSeq = -1
    }

    // Synchronous flush for the reactivation effect — drains any throttled
    // chunks BEFORE the replay path calls getBufferSince(lastRenderedSeq),
    // otherwise replay re-fetches them and double-writes.
    forceFlushRef.current = (): void => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      skipCounterRef.current = 0
      lastActivityTimeRef.current = performance.now()
      flush()
    }

    // What attach and replay wrote count as delivered: a live chunk past it is
    // backfilled first (pty-delivery.ts), whichever path — hub or direct — carries it.
    const renderedSeq = (): number => lastRenderedSeqRef.current
    const unsubData = subscribe(
      sessionId,
      (data, seq) => {
        const cutoff = clearedSeqRef.current
        if (cutoff !== null && seq <= cutoff) return
        // Skip chunks already covered by the initial archive snapshot replay.
        // Archive writes are sync-mirrored to disk before pty:data fires, so any
        // chunk with seq <= lastRenderedSeqRef is guaranteed to be in the tail
        // we just wrote — re-writing here would duplicate output.
        if (seq <= lastRenderedSeqRef.current) return
        if (!terminalRef.current) return
        // First live output of a resume → the boot gap is over; drop the overlay.
        if (isResumingRef.current) {
          isResumingRef.current = false
          if (resumeCapTimerRef.current) {
            clearTimeout(resumeCapTimerRef.current)
            resumeCapTimerRef.current = null
          }
          setIsResuming(false)
        }
        lastActivityTimeRef.current = performance.now()
        // A catch-up is in flight: hold it, it is merged with the scrollback by seq.
        if (catchUp.hold({ seq, data })) return
        pendingChunks.push(data)
        pendingSeq = seq
        if (rafId === null) {
          rafId = requestAnimationFrame(flush)
        }
      },
      renderedSeq
    )

    const unsubExit = subscribeExit(sessionId, (exitCode, reason, exitReason, exitDetail) => {
      // Resume died before any output — stop the overlay so the dead overlay shows.
      if (isResumingRef.current) {
        isResumingRef.current = false
        if (resumeCapTimerRef.current) {
          clearTimeout(resumeCapTimerRef.current)
          resumeCapTimerRef.current = null
        }
        setIsResuming(false)
      }
      terminalRef.current?.writeln(`\r\n\x1b[90mProcess exited with code ${exitCode}\x1b[0m`)
      // Capture crash output before cleanupTask deletes context state
      const raw = getCrashOutput(sessionId)
      // Clean up cached terminal and context state on exit
      disposeTerminal(sessionId)
      // The cleanup forgets the store's state for this session: keep how it ended.
      setPtyState(endedSessionState(sessionId))
      cleanupTask(sessionId)
      // Show dead overlay for AI modes. `reason` (e.g. SESSION_NOT_FOUND) drives
      // an error-specific message instead of the generic exit-code line.
      setDeadExitCode(exitCode)
      setDeadReason(reason ?? null)
      setDeadExitReason(exitReason ?? null)
      setDeadExitDetail(exitDetail ?? null)
      if (raw) setDeadCrashOutput(raw)
    })

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      // Drain through one final synchronous flush. Reset skip counter so the
      // shutdown flush is unconditional and any pending chunks land before
      // tear-down (matches the previous behavior — no chunks deferred past
      // unmount).
      skipCounterRef.current = 0
      lastActivityTimeRef.current = performance.now()
      flush()
      forceFlushRef.current = null
      unsubData()
      unsubExit()
    }
  }, [sessionId, subscribe, subscribeExit, getCrashOutput, cleanupTask, catchUp])

  // A host that shows each agent at its latest (`ShowLatestContext`, Slay Mode): a show
  // goes to the last line, wherever the view was scrolled, and stays there while the
  // show settles (a refit to the pane's new place reflows the lines) — and again once
  // the catch-up below wrote what came in while it was hidden.
  const showLatestKey = useShowLatest()
  const showLatestRef = useRef(showLatestKey)
  useLayoutEffect(() => {
    showLatestRef.current = showLatestKey
    if (!isActive || showLatestKey === null) return
    const keep = (): void => {
      const buffer = terminalRef.current?.buffer.active
      if (buffer && buffer.viewportY !== buffer.baseY) terminalRef.current?.scrollToBottom()
    }
    keep()
    return holdAtLatest(() => containerRef.current, keep)
  }, [isActive, showLatestKey])

  // Replay missed PTY data when task becomes active
  useEffect(() => {
    if (!isActive || !terminalRef.current) return
    let cancelled = false
    void replayMissed(() => cancelled)
      .catch((err: unknown) => {
        // Its computer is offline: shown as such; caught up when it reconnects.
        if (isComputerOfflineError(err)) markComputerOffline()
      })
      .finally(() => {
        if (cancelled) return
        setIsReplaying(false)
        if (showLatestRef.current !== null) terminalRef.current?.scrollToBottom()
      })
    return () => {
      cancelled = true
    }
  }, [isActive, sessionId, replayMissed, markComputerOffline])

  // Sync the loading-indicator state from the reactive store. Local overrides
  // (watchdog 'dead'/'error') are transient — the next store change reasserts,
  // same as the old subscribeState path. Don't regress a settled state back to
  // 'starting' on a late store seed.
  useEffect(() => {
    setPtyState((prev) => (storeState === 'starting' && prev !== 'starting' ? prev : storeState))
  }, [storeState])

  // Revealed: this terminal now needs pixels. A terminal that was never on
  // screen (or whose WebGL renderer the budget evicted) is parked — attach its
  // renderer before this commit paints, so the reveal frame shows the buffer
  // (see renderer-park.ts / webgl-budget.ts). One still waiting in the boot init
  // queue initialises right away instead of in its turn.
  useLayoutEffect(() => {
    if (!isActive) return
    touchTerminalMru(sessionId)
    if (promoteInitSlot(sessionId)) return
    ensureRendererRef.current?.({ sync: true })
  }, [isActive, sessionId])

  // Cross-task leak detector (terminal-identity.ts): on reveal and periodically
  // while on screen (the interval pauses while the window is hidden), the pane
  // must hold exactly its own xterm.
  useEffect(() => {
    if (!isActive) return
    checkTerminalIdentity(sessionId, containerRef.current, terminalRef.current, 'reveal')
  }, [isActive, sessionId])
  useVisibleInterval(
    () => checkTerminalIdentity(sessionId, containerRef.current, terminalRef.current, 'interval'),
    10_000,
    { enabled: isActive }
  )

  // Re-fit + re-rasterize on isActive false→true. A task switch is a CSS
  // visibility:hidden flip — no ResizeObserver fires on its own — so a panel
  // width change made while this tab was hidden (or a cell-metric change) can
  // leave stale cols/rows by the time the user returns. NOT gated on the WebGL
  // addon: DOM-renderer terminals (no addon) need the re-fit too, and
  // ensureFit's mismatch check makes it a no-op when nothing changed.
  // scheduleAtlasCorrection() inside ensureFit already no-ops without an addon.
  useEffect(() => {
    if (isActive && !wasActiveRef.current) {
      // Record that the handler RAN, with whether it had to re-fit. `ensureFit`
      // is idempotent, so on an unchanged panel it emits no `fit` event at all —
      // which leaves this reveal path with no trace of having executed. The
      // marker is the observable seam a test can gate on; asserting on the
      // conditional `fit` instead cannot tell a healthy no-op from a handler
      // that was never wired up.
      const refit = ensureFit('reactivate')
      diag(sessionId, 'reactivate', { terminal: terminalRef.current, refit })
    }
    wasActiveRef.current = isActive
  }, [isActive, ensureFit, sessionId])

  // The backend asks a session's terminal to re-sync its size (e.g. a floating agent
  // panel reattached elsewhere): re-measure against the container and tell the pty.
  // Sent even when xterm's size held: the pty itself may no longer match it.
  const resyncSize = useStableCallback(({ sessionId: target }: { sessionId: string }) => {
    if (target !== sessionId || !initializedRef.current) return
    const term = terminalRef.current
    if (!term) return
    ensureFit('resize-needed')
    void trpcClient.pty.resize.mutate({ sessionId, cols: term.cols, rows: term.rows })
  })
  useSubscription(trpc.pty.onResizeNeeded.subscriptionOptions(undefined, { onData: resyncSize }))

  // Safety net: prevent permanent 'starting' state after init completes.
  // If the backend dies or IPC events are lost, this watchdog transitions
  // to 'dead' so the user sees the retry overlay instead of infinite loading.
  // A session the backend still holds as starting is waited on, not judged —
  // it may be queued for an agent-start slot (see starting-watchdog.ts).
  useEffect(() => {
    if (isInitializing || initError || ptyState !== 'starting') return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const armedAt = Date.now()
    const check = async (): Promise<void> => {
      const exists = await trpcClient.pty.exists.query({ sessionId })
      const actual = await trpcClient.pty.getState.query({ sessionId })
      if (cancelled) return
      const verdict = startingWatchdogVerdict({
        exists,
        actual,
        waitedMs: Date.now() - armedAt
      })
      if (verdict.kind === 'adopt') {
        setPtyState(verdict.state)
      } else if (verdict.kind === 'wait') {
        timer = setTimeout(() => void check(), STARTING_WATCHDOG_INTERVAL_MS)
      } else if (verdict.kind === 'dead') {
        console.warn(
          `[terminal] watchdog: ${sessionId} stuck in 'starting' for ${String(Date.now() - armedAt)}ms, transitioning to dead`
        )
        setPtyState('dead')
        setDeadExitCode(-1)
        setDeadExitReason('no-response')
        setDeadExitDetail(null)
      }
    }
    timer = setTimeout(() => void check(), STARTING_WATCHDOG_INTERVAL_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [isInitializing, initError, ptyState, sessionId, trpcClient])

  // Revealed while its agent is still starting: it may be waiting for an
  // agent-start slot behind other tabs' agents (workspace restore), so ask for it
  // to go next. A no-op for a session that has already started.
  useEffect(() => {
    if (!isActive || isInitializing || ptyState !== 'starting') return
    trpcClient.pty.prioritize.mutate({ sessionId }).catch(() => {
      // Best-effort ordering hint: an older hub without it just keeps FIFO order.
    })
  }, [isActive, isInitializing, ptyState, sessionId, trpcClient])

  // Sync terminal theme with app theme / terminal theme settings
  // (the resolved theme is a static registry entry: its identity changes only with
  // the theme id / variant).
  useEffect(() => {
    const contrastRatio = resolvedTerminalVariant === 'light' ? 4.5 : 1
    if (terminalRef.current) {
      terminalRef.current.options.theme = resolvedTerminalTheme
      terminalRef.current.options.minimumContrastRatio = contrastRatio
    }
    updateAllThemes(resolvedTerminalTheme, contrastRatio)
    // Keep main process in sync so it can respond to OSC 10/11/12/4 color
    // queries synchronously (async renderer response arrives too late once
    // readline is active). ansi[0..15] mirrors xterm.js ITheme order so OSC 4
    // palette queries return what is actually rendered.
    const t = resolvedTerminalTheme
    const ansi = [
      t.black,
      t.red,
      t.green,
      t.yellow,
      t.blue,
      t.magenta,
      t.cyan,
      t.white,
      t.brightBlack,
      t.brightRed,
      t.brightGreen,
      t.brightYellow,
      t.brightBlue,
      t.brightMagenta,
      t.brightCyan,
      t.brightWhite
    ].filter((c): c is string => typeof c === 'string')
    void trpcClient.pty.setTheme.mutate({
      foreground: t.foreground ?? '#ffffff',
      background: t.background ?? '#000000',
      cursor: t.cursor ?? '#ffffff',
      ansi: ansi.length === 16 ? ansi : undefined
    })
  }, [resolvedTerminalTheme, resolvedTerminalVariant, trpcClient])

  // Handle resize
  useEffect(() => {
    const handleResize = () => {
      // Mid panel-resize: the terminal is covered by an opaque overlay and its
      // width churns every frame. Skip the fit now — a single fit runs when
      // `paused` clears (effect below). Keeps the terminal mounted (focus +
      // active group preserved) without per-frame reflow/atlas churn.
      if (pausedRef.current) return
      // Don't fit when container is hidden (0 dimensions from CSS display:none)
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0 || rect.height === 0) {
        return
      }

      // If terminal is missing and not currently initializing, reinit
      // DO NOT set initializedRef here - initTerminal manages its own flag
      // (setting it here caused initTerminal to return early at line 118)
      if (!terminalRef.current && !initializedRef.current) {
        const controller = new AbortController()
        initTerminal(controller.signal)
        return
      }

      ensureFit('resize-observer')
    }

    window.addEventListener('resize', handleResize)
    const observer = new ResizeObserver(handleResize)
    if (containerRef.current) {
      observer.observe(containerRef.current)
    }

    return () => {
      window.removeEventListener('resize', handleResize)
      observer.disconnect()
    }
  }, [initTerminal, ensureFit])

  // Panel resize just ended (`paused` true → false): the ResizeObserver fits
  // were skipped during the drag, so the container now has its final width but
  // stale cols/rows. Do one fit to catch up. xterm's `onResize` propagates the
  // new size to the PTY, so no manual pty.resize here. Initial mount (false) and
  // entering a resize (→ true) are no-ops.
  const wasPausedRef = useRef(paused)
  useEffect(() => {
    const justResumed = wasPausedRef.current && !paused
    wasPausedRef.current = paused
    if (!justResumed || !terminalRef.current) return
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return
    ensureFit('resize-end')
  }, [paused, ensureFit])

  // Update font size at runtime when setting changes.
  // Await the font at the NEW size before fitting — otherwise fit() measures
  // a fallback face's cell metrics, the WebGL atlas tiles freeze at those
  // dimensions, and FOUT swap-in produces smeared adjacent tiles. Bounded so
  // a slow/missing font cannot block the fit indefinitely. Mirrors the
  // cold-start await at the top of initTerminal.
  useEffect(() => {
    const t = terminalRef.current
    if (!t) return
    t.options.fontSize = terminalFontSize
    let cancelled = false
    void (async () => {
      await Promise.race([
        document.fonts.load(`${terminalFontSize}px ${terminalFontFamily}`).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ])
      if (cancelled) return
      if (!terminalRef.current) return
      ensureFit('font-size')
    })()
    return () => {
      cancelled = true
    }
  }, [terminalFontSize, terminalFontFamily, ensureFit])

  // Update font family at runtime.
  // Same FOUT race as font-size: await the new face before fit() so the
  // atlas rasterizes against the correct cell metrics.
  useEffect(() => {
    const t = terminalRef.current
    if (!t) return
    t.options.fontFamily = terminalFontFamily
    let cancelled = false
    void (async () => {
      await Promise.race([
        document.fonts.load(`${terminalFontSize}px ${terminalFontFamily}`).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ])
      if (cancelled) return
      if (!terminalRef.current) return
      ensureFit('font-family')
    })()
    return () => {
      cancelled = true
    }
  }, [terminalFontFamily, terminalFontSize, ensureFit])

  // Fit-independent atlas correction.
  //
  // The WebGL glyph atlas can go stale with no JS-visible signal: macOS / Metal
  // (and other compositors) evict the atlas texture during long GPU idle, and
  // xterm exposes no event when this happens. The fit-triggered corrections in
  // the four useEffects above never fire for a terminal that sits visible-but-
  // idle, so the next paint reads dead tiles and the screen renders mangled
  // glyphs over correct layout — the v0.32.2 fix does not catch this.
  //
  // Re-correct on real return-to-foreground signals (visibility, focus) plus a
  // low-frequency heartbeat that catches the silent-eviction-while-visible
  // case. Render-only (`clearTextureAtlas` + `refresh`), no SIGWINCH. Gated on
  // active tab + visible document + WebGL addon present so hidden / DOM-renderer
  // terminals cost nothing. See working-notes/terminal-webgl-scramble.md.
  useEffect(() => {
    // `site` distinguishes the three triggers in the diag ring — the heartbeat
    // is the one that repacks a SHARED atlas on a pane the user never touched,
    // so telling it apart from a genuine return-to-foreground matters when
    // reading a scramble timeline.
    const tryCorrect = (site: string) => (): void => {
      if (!webglAddonRef.current) return
      if (!isActiveRef.current) return
      if (document.visibilityState !== 'visible') return
      scheduleAtlasCorrection(site)
      // Also nudge the scramble probe — return-to-foreground is the moment
      // a silently-evicted atlas first becomes user-visible, and waiting for
      // the next 5s probe tick leaves a window of visible scramble.
      scrambleProbeRef.current?.probe()
    }
    const onVisibility = tryCorrect('visibilitychange')
    const onFocus = tryCorrect('focus')

    // Callback has its own `visibilityState !== 'visible'` early-return; the
    // timer also acts as a heartbeat that must coexist with focus +
    // visibilitychange listeners.
    const onHeartbeat = tryCorrect('heartbeat')
    // eslint-disable-next-line no-restricted-syntax
    let interval = window.setInterval(onHeartbeat, atlasHeartbeatMs)
    const rearm = (): void => {
      window.clearInterval(interval)
      // eslint-disable-next-line no-restricted-syntax
      interval = window.setInterval(onHeartbeat, atlasHeartbeatMs)
    }
    heartbeatRearms.add(rearm)
    installHeartbeatSeam()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)

    return () => {
      window.clearInterval(interval)
      heartbeatRearms.delete(rearm)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [scheduleAtlasCorrection])

  // Respond to live `forceCompatibilityRenderer` toggles. The setting is also
  // honoured at terminal creation via `forceCompatRef.current` inside
  // `triggerWebglLoad`; this effect handles the case where the user flips it
  // while a terminal is already running.
  //
  // ON  → dispose the live WebGL addon + monitors, latch the session so any
  //       subsequent WebGL re-load stays a no-op until the setting flips back
  //       off.
  // OFF → clear the session latch so the *next* terminal mount can re-enable
  //       WebGL. The current already-DOM terminal stays DOM until next mount;
  //       reopening the tab brings WebGL back. Conservative choice: avoids
  //       silently re-loading WebGL behind the user's back.
  useEffect(() => {
    if (terminalForceCompatibilityRenderer) {
      const addon = webglAddonRef.current
      const terminal = terminalRef.current
      if (addon && terminal) {
        try {
          addon.dispose()
        } catch {
          /* already disposed */
        }
        webglAddonRef.current = null
        try {
          terminal.refresh(0, terminal.rows - 1)
        } catch {
          /* terminal disposed */
        }
        frameTimeStopRef.current?.()
        frameTimeStopRef.current = null
        scrambleProbeRef.current?.dispose()
        scrambleProbeRef.current = null
      }
      // A parked terminal (never shown, or evicted from the WebGL budget) draws
      // nothing — it needs xterm's DOM renderer now.
      if (terminal && isParked(terminal)) unparkToDom(terminal)
      downgradedSessions.add(sessionId)
    } else {
      downgradedSessions.delete(sessionId)
    }
  }, [terminalForceCompatibilityRenderer, sessionId])

  // Update scrollback buffer at runtime.
  useEffect(() => {
    const t = terminalRef.current
    if (!t) return
    t.options.scrollback = terminalScrollback
  }, [terminalScrollback])

  // Handle Ctrl+Shift+C/V at the DOM level for reliable copy/paste on Linux/Windows.
  // Uses a capture-phase listener on the container so it fires before xterm.js
  // processes the key event. macOS uses Cmd+C/V natively via xterm.js.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const handleCopyPaste = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || !e.shiftKey) return

      if (e.code === 'KeyC') {
        e.preventDefault()
        e.stopPropagation()
        const sel = terminalRef.current?.getSelection()
        if (sel) void safeClipboardWriteText(trimSelectionTrailingSpaces(sel))
      }

      if (e.code === 'KeyV') {
        e.preventDefault()
        e.stopPropagation()
        void safeClipboardReadText().then((text) => {
          if (text) notifyOnPtyWriteFailure(sessionId, text, ptyWrite(trpcClient, sessionId, text))
        })
      }
    }

    container.addEventListener('keydown', handleCopyPaste, true)
    return () => container.removeEventListener('keydown', handleCopyPaste, true)
  }, [sessionId, trpcClient])

  // Report GENUINE user interaction to main — the "user engaged" axis of the
  // idle-close (hibernation) gate. Real DOM events only (keydown/mouse/wheel/
  // paste/focus), never PTY bytes (which carry focus/cursor protocol noise that
  // used to keep agents perpetually "active"). Throttled to ~once/4s so a draft
  // being typed keeps the agent alive without flooding IPC; focus always reports.
  // Hidden tabs (display:none) fire no events, so visibility is handled for free.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const TOUCH_THROTTLE_MS = 4000
    const report = (force: boolean): void => {
      const now = performance.now()
      if (!force && now - lastTouchSentRef.current < TOUCH_THROTTLE_MS) return
      lastTouchSentRef.current = now
      void trpcClient.pty.touch.mutate({ sessionId })
    }
    const onInteract = (): void => report(false)
    const onFocus = (): void => report(true)

    container.addEventListener('keydown', onInteract, true)
    container.addEventListener('mousedown', onInteract, true)
    container.addEventListener('wheel', onInteract, {
      capture: true,
      passive: true
    })
    container.addEventListener('paste', onInteract, true)
    container.addEventListener('focusin', onFocus, true)
    return () => {
      container.removeEventListener('keydown', onInteract, true)
      container.removeEventListener('mousedown', onInteract, true)
      container.removeEventListener('wheel', onInteract, true)
      container.removeEventListener('paste', onInteract, true)
      container.removeEventListener('focusin', onFocus, true)
    }
  }, [sessionId, trpcClient])

  // DIAGNOSTIC: in-app focus theft from the xterm textarea (see watchTerminalFocusLoss).
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    return watchTerminalFocusLoss({
      container,
      terminalRef,
      ptyStateRef,
      sessionId,
      mode,
      trpcClient
    })
  }, [sessionId, mode, trpcClient])

  // Intercept Cmd+C / right-click Copy (xterm's native path writes raw
  // selection text, which includes trailing spaces from rendered padding).
  // Override clipboard payload with right-trimmed lines.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const onCopy = (e: ClipboardEvent): void => {
      const sel = terminalRef.current?.getSelection()
      if (!sel) return
      const cleaned = trimSelectionTrailingSpaces(sel)
      if (cleaned === sel) return
      e.clipboardData?.setData('text/plain', cleaned)
      e.preventDefault()
    }

    container.addEventListener('copy', onCopy, true)
    return () => container.removeEventListener('copy', onCopy, true)
  }, [])

  // Handle paste and drag-drop for files/images
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    return installTerminalFileInput({
      container,
      terminalRef,
      dragCounter,
      setIsDragOver,
      trpcClient
    })
  }, [sessionId, trpcClient])

  // A catch-up writes into a terminal already on screen: covered only when it
  // takes long, never flashed over the shown output.
  const replayCovered = useFlagAfter(isReplaying, REPLAY_COVER_DELAY_MS)
  const isLoading =
    !initError && (isInitializing || replayCovered || isResuming || ptyState === 'starting')

  const terminalReady =
    isActive &&
    !isLoading &&
    !computerOffline &&
    !initError &&
    ptyState !== 'dead' &&
    ptyState !== 'error'
  useEffect(() => {
    if (!terminalReady || !terminalRef.current) return
    return reportTaskOpenAfterPaint(trpcClient, sessionId, 'terminal')
  }, [terminalReady, trpcClient, sessionId])

  const handleSearchClose = useCallback(() => {
    setSearchOpen(false)
    const addon = searchAddonRef.current
    if (addon) {
      try {
        addon.clearDecorations()
      } catch {
        /* */
      }
    }
    terminalRef.current?.focus()
  }, [])

  // "Continue here" on a start refused because a chat of the task runs the
  // conversation (chat E): the chat's hand-off (A's `continueInTerminal`) stops
  // it and points this mode at the conversation, then the main tab restarts.
  const handoffChatMode = chatAgentIdForTerminal(mode)
  const continueHere = useMemo(
    () =>
      handoffChatMode && onRetry
        ? async () => {
            const taskId = taskIdFromSessionId(sessionId)
            await trpcClient.chat.continueInTerminal.mutate({
              tabId: taskId,
              taskId,
              mode: handoffChatMode,
              cwd
            })
            onRetry()
          }
        : undefined,
    [handoffChatMode, onRetry, sessionId, trpcClient, cwd]
  )

  const handleRetry = useCallback(() => {
    setDeadExitCode(null)
    setDeadCrashOutput(null)
    setDeadReason(null)
    setDeadExitReason(null)
    setDeadExitDetail(null)
    setDoctorResults(null)
    onRetry?.()
  }, [onRetry])

  // "Start fresh" on a stale (auto-cleaned) session: clear the dead overlay and
  // ask the parent to start a brand-new session (clears the stored conversation
  // id + remounts). See issue #90.
  const handleStartFresh = useCallback(() => {
    setDeadExitCode(null)
    setDeadCrashOutput(null)
    setDeadReason(null)
    setDeadExitReason(null)
    setDeadExitDetail(null)
    setDoctorResults(null)
    onStartFreshRef.current?.()
  }, [])

  const handleDoctor = useCallback(async () => {
    setDoctorLoading(true)
    setDoctorResults(null)
    const results = await trpcClient.pty.validate
      .query({ mode, taskId: taskIdFromSessionId(sessionId) })
      .catch(() => [{ check: 'Validation', ok: false, detail: 'Failed to run checks' }])
    setDoctorResults(results)
    setDoctorLoading(false)
  }, [mode, sessionId, trpcClient])

  const showDeadOverlay =
    ptyState === 'dead' && !isInitializing && deadExitCode !== null && mode !== 'terminal'
  // Dead with NO exit: the hub holds no session for this tab (it restarted and has
  // not attached it, or an exit went unseen). Never a terminal that looks alive —
  // plain shells included. Attach offered when the computer still runs this tab's
  // session from before the restart (terminal unattached-sessions).
  const showNotAttached =
    ptyState === 'dead' &&
    !isInitializing &&
    deadExitCode === null &&
    !initError &&
    !computerOffline
  const remountPane = onRemount ?? onRetry
  const { unattachedHere, attaching, handleNotAttachedRestart, handleNotAttachedAttach } =
    useUnattachedSession(sessionId, showNotAttached, remountPane)

  // Stale-session case (issue #90): the CLI's stored conversation id was
  // auto-cleaned by the provider, so `--resume` failed. Show a friendly,
  // provider-named message + a single "Start fresh" action instead of the
  // generic exit-code overlay.
  const isStaleSession = deadReason === 'SESSION_NOT_FOUND'
  const isSessionInUse = deadReason === 'SESSION_IN_USE'
  const providerLabel = DETECTION_ENGINES.find((e) => e.type === mode)?.label ?? 'The agent'

  return (
    <div className="relative h-full w-full">
      {searchOpen && searchAddon && (
        <TerminalSearchBar
          searchAddon={searchAddon}
          onClose={handleSearchClose}
          focusToken={searchFocusToken}
        />
      )}
      <div
        tabIndex={0}
        className={`h-full w-full rounded-lg outline-none overflow-hidden transition-colors ${
          isDragOver ? 'ring-2 ring-info/50 ring-inset' : ''
        }`}
        style={{
          padding: '8px',
          backgroundColor: resolvedTerminalTheme.background ?? '#0a0a0a'
        }}
        onClick={() => terminalRef.current?.focus()}
      >
        {/* Hidden terminal: keep parsing output, stop painting it. A hidden tab is
            `visibility: hidden`, which still intersects the viewport, so xterm's
            IntersectionObserver never paused its renderer and every hidden terminal
            painted every output chunk — main-thread work that lands on a tab switch.
            `content-visibility: hidden` skips the subtree, so the observer reports
            it off-screen and xterm pauses (buffer, modes and scroll position stay
            live); on reveal xterm repaints the whole viewport. The host box keeps
            its size, so the ResizeObserver above never sees a resize. */}
        <div
          ref={containerRef}
          className="h-full w-full overflow-hidden"
          style={isActive ? undefined : HIDDEN_HOST_STYLE}
        />
        {isLoading && (
          <div
            className="absolute inset-0 z-10"
            style={{
              backgroundColor: resolvedTerminalTheme.background ?? '#0a0a0a'
            }}
          >
            <PulseGrid />
          </div>
        )}
        {startRefusedOffline && <TerminalComputerOffline notStarted />}
        {initError && !startRefusedOffline && (
          <TerminalStartError
            message={initError}
            code={initErrorCode}
            {...(continueHere ? { onContinueHere: continueHere } : {})}
            {...(onStartFresh ? { onStartFresh: handleStartFresh } : {})}
          />
        )}
        {computerOffline && !showDeadOverlay && <TerminalComputerOffline />}
        {showNotAttached && remountPane && (
          <TerminalDeadOverlay
            isStaleSession={false}
            providerLabel={providerLabel}
            deadCrashOutput={null}
            deadExitCode={null}
            deadExitReason={null}
            deadExitDetail={null}
            onStartFresh={handleStartFresh}
            onRetryClick={handleRetry}
            onDoctor={() => void handleDoctor()}
            doctorLoading={doctorLoading}
            doctorResults={doctorResults}
            notAttached={{
              onRestart: handleNotAttachedRestart,
              ...(unattachedHere ? { onAttach: handleNotAttachedAttach } : {}),
              attaching
            }}
          />
        )}
        {showDeadOverlay && (
          <TerminalDeadOverlay
            isStaleSession={isStaleSession}
            isSessionInUse={isSessionInUse}
            providerLabel={providerLabel}
            deadCrashOutput={deadCrashOutput}
            deadExitCode={deadExitCode}
            deadExitReason={deadExitReason}
            deadExitDetail={deadExitDetail}
            onRetry={onRetry}
            onStartFresh={handleStartFresh}
            onRetryClick={handleRetry}
            onDoctor={() => void handleDoctor()}
            doctorLoading={doctorLoading}
            doctorResults={doctorResults}
          />
        )}
      </div>
    </div>
  )
})
