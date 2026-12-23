import { reportTaskOpenAfterPaint } from '@slayzone/terminal/chat-open-timing'
import { chatHistoryDisplayFor } from '@slayzone/terminal/chat-activity'
import { activitySettingsOf } from './activity-settings'
import {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import {
  ChatRestorationBoundary,
  useChatHistoryReadiness,
  useChatWait,
  useChatRestorationQueuedMs,
  useChatHistoryTracker
} from './chat-restoration'
import { CornerDownLeft } from 'lucide-react'
import {
  useChatAvailability,
  useResumeHibernatedChat
} from '@slayzone/terminal/client/chat-availability'
import { ChatStorageNotice } from './ChatStorageNotice'
import { ChatOpenFailure } from './ChatOpenFailure'
import { advanceOpenRetry, chatOpenWaiting, type OpenRetry } from './chat-open-waiting'
import { useAutoRetryOpen } from './useAutoRetryOpen'
import { ChatMovingNotice } from './ChatMovingNotice'
import { useChatTaskMove, type ChatTaskMove } from './task-move-context'
import { openChatLink } from './chat-link'
import { useRefOpener } from '@slayzone/refs/client'
import { useTRPCClient } from '../trpc'
import { useAnswerThreads } from './useAnswerThreads'
import { useSideQuestions } from './side-questions/useSideQuestions'
import { SideQuestionCard } from './side-questions/SideQuestionCard'
import { ChatThreadsPanel } from './ChatThreadsPanel'
import {
  toast,
  useAppearance,
  safeClipboardWriteText,
  useStableCallback,
  usePaletteContribution,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  cn
} from '@slayzone/ui'
import { CHAT_PANEL_GUTTER_CLASS } from './chat-layout'
import { chatTypeScaleStyle } from './chat-type-scale'
import {
  hasPendingPrompt,
  dockPrompts,
  isAwaitingUserQuestion,
  BackgroundJobsBanner,
  LiveBlockStore,
  LiveBlockStoreContext,
  selectUsageSummary,
  selectBackgroundJobs,
  selectBackgroundSubAgents,
  selectSchedules,
  type BackgroundSubAgent,
  selectCodexPlanReview,
  useChatSession,
  useSessionStateRaw,
  useShowLatest
} from '@slayzone/terminal/client'
import {
  chatCapabilitiesForMode,
  chatComputerCanStart,
  chatProviderForMode,
  DEFAULT_CHAT_EFFORT,
  nearestOfferedEffort,
  visibleComposerSuggestions
} from '@slayzone/terminal-contracts'
import type { AgentState } from '@slayzone/terminal-contracts'
import { useArtifactUpload } from '@slayzone/editor/hooks'
import { useChatAttachments } from './attachments/useChatAttachments'
import { useChatScrollMemory } from './composer-state/useChatScrollMemory'
import { ChatViewContext } from './ChatViewContext'
import { RowUiStateContext, RowUiStateStore, collapseAllRows } from './row-ui-state'
import { ComposerSubAgents } from './ComposerSubAgents'
import { ComposerFolderMove } from './ComposerFolderMove'
import { ComposerSchedules } from './ComposerSchedules'
import { flashRow, TimelineRevealContext, useRevealTimelineItem } from './timeline-reveal'
import { useChatMode } from './useChatMode'
import { useChatSettingsGeneration } from './useChatSettingsGeneration'
import { useChatDefaults } from './useChatDefaults'
import { useChatModel } from './useChatModel'
import { useChatModels } from './useChatModels'
import { useChatEffort } from './useChatEffort'
import { useChatCollaboration } from './useChatCollaboration'
import { useChatFastMode } from './useChatFastMode'
import { useFollowBottom } from './useFollowBottom'
import { useShowLatestOnReveal } from './useShowLatestOnReveal'
import { useChatActions } from './useChatActions'
import { useChatComposer } from './useChatComposer'
import { useChatDisplay } from './useChatDisplay'
import { useChatLifecycle } from './useChatLifecycle'
import { useChatPanelKeyboard } from './useChatPanelKeyboard'
import { useTurnOutline } from './useTurnOutline'
import { turnOutlinePaletteCommands } from './turn-outline-palette'
import { pinnedMessagePaletteCommands } from './pinned-palette'
import { usePinnedMessages } from './usePinnedMessages'
import { useVoiceMode, VoiceModeButton, VoiceSettingsPopover } from '@slayzone/voice/client'
import { PinnedMessagesPopover } from './PinnedMessagesPopover'
import { useCliCommandSnapshot } from './useCliCommandSnapshot'
import { ChatTimeline } from './ChatTimeline'
import { ChatComposer } from './ChatComposer'
import { PromptDock, type PromptKeyHandler } from './prompts/PromptDock'
import { ComposerSuggestionBadges } from './composer-suggestions/ComposerSuggestionBadges'
import { useComposerSuggestions } from './composer-suggestions/useComposerSuggestions'
import { CodexPlanPrompt } from './CodexPlanPrompt'
import { ChatBlobReaderContext, CommandTaskContext } from './tool-cards'
import { useCommandTaskActions, useStopSubAgent } from './tool-cards/command-task-hooks'
import { useConversationActions } from './useConversationActions'
import { RewindDialog } from './RewindDialog'
import { RewindPicker, type RewindPickerKind } from './RewindPicker'
import { chatPaletteCommands, compactAction } from './palette/chat-palette-commands'
import { ToolFocusContext, ToolFocusStore } from './tool-cards/tool-focus'
import { FilesChangedPanel } from './files-changed/FilesChangedPanel'
import {
  activeUserRows,
  attachmentBytesOf,
  historySummary,
  sessionFileCount
} from './history-summary'
import { appendToDraft, formatDiffComment, type DiffLineComment } from './diff-comments/format'

export interface ChatPanelHandle {
  focus: () => void
}

export interface ChatPanelProps {
  isThread?: boolean
  onReturnAnswer?: (text: string) => void
  onQuoteReply?: (text: string) => void
  tabId: string
  taskId: string
  mode: string
  cwd: string
  isActive?: boolean
  prefetchOnly?: boolean
  providerFlagsOverride?: string | null
  permissionNotice?: string | null
  /** Cmd+Click on a URL → in-app slay browser. Cmd+Shift+Click always external. */
  onOpenUrl?: (url: string) => void
  /** Cmd+Click on a file:line:col reference → editor pane. */
  onOpenFile?: (filePath: string, options?: { position?: { line: number; col?: number } }) => void
  onOpenArtifact?: (artifactId: string) => void
  /** A `slayzone://task/<id>` link in a message (full id or unique prefix). */
  onOpenTask?: (taskRef: string) => void
  /** The task's worktree folder is gone: unlink it and start the agent anew (the card's button). */
  onUnlinkWorktree?: () => Promise<void>
  /** The task has a worktree: unlink it, restarting nothing (the folder-move card's Unlink). */
  onUnlinkWorktreeKeepAgent?: () => Promise<void>
  /**
   * From `terminal_tabs.agent_state`: how this tab's agent last ended. With the
   * startup mode it decides whether chat.start runs after hydrate (see
   * `useChatLifecycle`), e.g. so a warm session restores on reboot without the
   * user typing first. `running` is kept across shutdown, so it doubles as crash
   * recovery.
   */
  agentState?: AgentState
  /** The task's main tab (the startup mode applies to it). */
  isMain?: boolean
  isTemporary?: boolean
  /** This chat's own text size, px; unset follows the `chat_font_size` setting. */
  fontSize?: number
  /** "Continue in terminal": hand the conversation to the terminal agent (main tab). */
  onHandoff?: () => void
  /** Open the task's sessions sidebar (the palette's "Sessions…"). */
  onShowSessions?: () => void
  /**
   * The main tab's input API — same contract a terminal pane hands up, so the
   * task's Cmd+I / Cmd+Shift+I (title / description), screenshot paths and
   * focus requests reach a chat agent too. Text lands in the draft, never sent.
   */
  onReady?: (api: {
    sendInput: (text: string) => Promise<void>
    write: (data: string) => Promise<boolean>
    focus: () => void
    clearBuffer: () => Promise<void>
  }) => void
}

export const ChatPanel = forwardRef<ChatPanelHandle, ChatPanelProps>(
  function ScheduledChatPanel(props, ref) {
    const client = useTRPCClient()
    const computerReadiness = useChatHistoryReadiness(props.tabId)
    const wait = useChatWait(props.tabId)
    return (
      <ChatRestorationBoundary
        client={client}
        taskId={props.taskId}
        tabId={props.tabId}
        active={props.isActive ?? true}
        computerReadiness={computerReadiness}
        wait={wait}
      >
        <ChatPanelBody {...props} ref={ref} />
      </ChatRestorationBoundary>
    )
  }
)

const ChatPanelBody = forwardRef<ChatPanelHandle, ChatPanelProps>(
  function ChatPanelView(props, ref) {
    const trpcClient = useTRPCClient()
    const trackHistory = useChatHistoryTracker()
    const restoreQueuedMs = useChatRestorationQueuedMs()
    const {
      tabId,
      taskId,
      mode,
      cwd,
      isActive = true,
      prefetchOnly = false,
      providerFlagsOverride,
      permissionNotice: overrideNotice,
      onOpenUrl,
      onOpenFile,
      onOpenArtifact,
      onOpenTask,
      onUnlinkWorktree,
      onUnlinkWorktreeKeepAgent,
      agentState,
      isMain,
      isTemporary,
      onHandoff,
      onShowSessions,
      onReady,
      fontSize: fontSizeOverride
    } = props
    const appearance = useAppearance()
    const displaySettings = chatHistoryDisplayFor(activitySettingsOf(appearance))
    const taskMove = useChatTaskMove()
    const {
      state,
      timeline,
      inFlight,
      hydrating,
      loading,
      loads,
      reconnecting,
      hubReconnecting,
      loadError,
      hydrateError,
      moving,
      reload,
      paging,
      loadPages,
      unloadPages,
      searchPages,
      permissionMode,
      prompts,
      submittingPrompts,
      sendMessage,
      subscribeEvents,
      retryMessage,
      sendToolResult,
      respondPermission,
      interrupt,
      abortAndPop,
      rewindPreview,
      rewind,
      fork,
      takeOver,
      readBlob,
      readToolDetail,
      readTextDetail,
      reset: resetTimeline
    } = useChatSession({
      tabId,
      taskId,
      mode,
      cwd,
      providerFlagsOverride,
      taskMoving: taskMove?.to ?? null,
      trackHistory,
      restoreQueuedMs,
      display: Object.keys(displaySettings).length ? displaySettings : undefined
    })
    // Conversation mode: hands-free voice over this chat's own send + event stream.
    const voice = useVoiceMode({ tabId, sendMessage, subscribeEvents })
    // The whole history's summary: rows here, and for pages not loaded (paged
    // history) what the hub sent — the outline, rewind, files count and budget.
    const historyOfSession = useMemo(() => historySummary(timeline, paging), [timeline, paging])

    const fontSize = fontSizeOverride ?? appearance.chatFontSize
    const finalOnly = false
    const showLastMessageTools = false

    // One settings subscription for the panel; its five pills re-read together.
    const settingsGeneration = useChatSettingsGeneration(taskId)
    const { chatMode, handleModeChange, autoCapability } = useChatMode({
      taskId,
      mode,
      tabId,
      cwd,
      livePermissionMode: permissionMode,
      settingsGeneration
    })
    const chatDefaults = useChatDefaults(mode)
    const { chatModel, modelChanging, handleModelChange } = useChatModel({
      taskId,
      mode,
      tabId,
      cwd,
      settingsGeneration
    })
    const models = useChatModels({ taskId, mode, sessionKey: state.sessionId })
    const effortLevels = chatModel ? models.effortLevels(chatModel) : undefined
    const {
      chatEffort: savedEffort,
      effortChanging,
      handleEffortChange
    } = useChatEffort({
      taskId,
      mode,
      tabId,
      cwd,
      settingsGeneration,
      chatModel
    })
    // The level that runs: the chosen one, else the CLI's own (its settings /
    // config.toml); on a model without it, the nearest lower one it offers —
    // what Codex is sent (`turnEffort`).
    const runningEffort = savedEffort ?? state.cliEffort ?? DEFAULT_CHAT_EFFORT
    const chatEffort = effortLevels
      ? (nearestOfferedEffort(
          runningEffort,
          effortLevels.map((l) => l.id)
        ) ?? runningEffort)
      : runningEffort
    const {
      chatCollaboration,
      collaborationChanging,
      handleCollaborationChange,
      syncCollaboration
    } = useChatCollaboration({
      taskId,
      mode,
      tabId,
      cwd,
      settingsGeneration
    })
    const backgroundJobs = selectBackgroundJobs(state)
    const backgroundSubAgents = selectBackgroundSubAgents(state)
    const schedules = selectSchedules(state)
    const codexPlanReview = useMemo(
      () => (mode === 'codex-chat' ? selectCodexPlanReview(timeline, chatCollaboration) : null),
      [mode, timeline, chatCollaboration]
    )
    const { chatFastMode, fastModeChanging, handleFastModeChange } = useChatFastMode({
      taskId,
      mode,
      tabId,
      cwd,
      settingsGeneration
    })
    const promptCards = chatCapabilitiesForMode(mode).promptCards
    // The prompt dock's key handler, consulted first by the panel's keys.
    const promptKeysRef = useRef<PromptKeyHandler | null>(null)
    const [collapseSignal, setCollapseSignal] = useState(0)
    const follow = useFollowBottom(appearance.chatAutoScroll)
    const { scrollRef, contentRef, isAtBottom, scrollToBottom, captureAnchor } = follow
    // What rows have expanded, kept while they are scrolled out of view.
    const [rowUiState] = useState(() => new RowUiStateStore())
    const panelRef = useRef<HTMLDivElement>(null)

    const { chatApi, navigate } = useChatActions()
    const openRef = useRefOpener()

    const cliCommands = useCliCommandSnapshot({
      taskId,
      mode,
      live: state.cliCommands,
      liveDetails: state.cliCommandDetails,
      enabled: chatCapabilitiesForMode(mode).nativeSlashCommands
    })

    const { getFilePath: getArtifactFilePath } = useArtifactUpload(taskId, {
      folderName: 'Uploads'
    })

    // `/btw`: side questions, answered aside — never part of the conversation.
    const sideQuestions = useSideQuestions({ tabId, taskId, mode, cwd, providerFlagsOverride })

    // Before the composer: a send pressed while a file uploads waits for it.
    // `onAdded` / `onFailed` / `onSettled` run later (after an upload), so reading `composer`
    // there is safe.
    const attachmentsApi = useChatAttachments({
      taskId,
      tabId,
      mode,
      onAdded: (added) => {
        composer.setAttachments((prev) => [...prev, ...added])
        composer.textareaRef.current?.focus()
      },
      onFailed: () => composer.attachFailed(),
      onSettled: () => composer.attachmentsSettled()
    })

    const composer = useChatComposer({
      tabId,
      taskId,
      mode,
      cwd,
      providerFlagsOverride,
      isActive,
      sendMessage,
      inFlight,
      turnId: state.turnsClosed,
      sessionEnded: state.sessionEnded,
      abortAndPop,
      chatApi,
      navigate,
      getArtifactFilePath,
      scrollToBottom,
      handleEffortChange,
      models,
      chatModel,
      handleModelChange,
      cliCommands,
      attachmentsUsedBytes: attachmentBytesOf(historyOfSession),
      // "Stop & send" on a queued message: a live interrupt keeps the queue, which
      // then drains that message next (`chat.interrupt` → stopTurn, no restore).
      ...(chatCapabilitiesForMode(mode).liveInterrupt ? { interruptTurn: interrupt } : {}),
      // "Send now": a turn runs and no prompt waits for an answer.
      steerAvailable:
        inFlight && !(promptCards ? hasPendingPrompt(state) : isAwaitingUserQuestion(state)),
      ...(chatCapabilitiesForMode(mode).sideQuestions ? { onSideQuestion: sideQuestions.ask } : {}),
      attaching: attachmentsApi.pending.length > 0
    })

    const storage = useChatAvailability({
      tabId,
      active: isActive,
      historyReady: !loading && !loadError,
      onReady: useStableCallback(() => {
        reload()
        composer.retryDraftSave()
      })
    })
    // The user's Retry, from the click through the load it starts.
    const [openRetry, setOpenRetry] = useState<OpenRetry>(null)
    const nextOpenRetry = advanceOpenRetry(openRetry, loading)
    if (nextOpenRetry !== openRetry) setOpenRetry(nextOpenRetry)
    const retryOpen = useStableCallback(() => {
      setOpenRetry('asked')
      return storage.retry()
    })
    // A failed open tries again by itself (the failure and Retry stay on screen). Not
    // while the hub socket is down: its reconnect reopens the chat.
    useAutoRetryOpen({
      active: isActive && !hubReconnecting,
      failed: (loadError ?? hydrateError ?? storage.error) != null,
      loading,
      retry: () => void storage.retry()
    })

    useImperativeHandle(ref, () => ({
      focus: () => composer.textareaRef.current?.focus()
    }))

    // Text from outside the composer (inject title / description, a screenshot
    // path) replaces the selection — caret after it, focused — like typing it.
    const insertIntoDraft = useStableCallback((text: string): void => {
      const el = composer.textareaRef.current
      const value = el?.value ?? composer.draft
      const start = el?.selectionStart ?? value.length
      const end = el?.selectionEnd ?? value.length
      const caret = start + text.length
      composer.setDraft(value.slice(0, start) + text + value.slice(end))
      requestAnimationFrame(() => {
        const node = composer.textareaRef.current
        if (!node) return
        node.focus()
        node.setSelectionRange(caret, caret)
        composer.setCursorPos(caret)
      })
    })
    const announceReady = useStableCallback((): void => {
      onReady?.({
        sendInput: async (text) => insertIntoDraft(text),
        write: async (data) => {
          insertIntoDraft(data)
          return true
        },
        focus: () => composer.textareaRef.current?.focus(),
        clearBuffer: async () => {
          // A chat has no scrollback buffer to clear.
        }
      })
    })
    useEffect(() => {
      announceReady()
    }, [announceReady])

    const display = useChatDisplay({
      timeline,
      finalOnly,
      showLastMessageTools,
      groupActivity: true,
      messagesOutsideActivities: appearance.chatShowMessagesOutsideActivities,
      inFlight,
      showThinking: true,
      searchThinking: appearance.chatShowThinking,
      readTextDetail,
      follow,
      paging,
      loadPages,
      searchPages,
      summary: historyOfSession,
      unloadPages,
      cwd
    })
    const activeUsers = useMemo(
      () => activeUserRows(display.summary, display.conversationFolded),
      [display.summary, display.conversationFolded]
    )
    const { search } = display
    // The user turns: Cmd+K "Go to turn…" and the keys that jump to the previous / next one.
    const turnOutline = useTurnOutline({
      items: display.displayedTimeline,
      itemKey: display.itemKey,
      virtual: display.virtual,
      summary: display.summary,
      folded: display.folded,
      rowOf: display.rowOf,
      reveal: display.revealItem
    })
    // Pinned messages of the conversation on screen: the rows' pin buttons, the
    // footer list, Cmd+K "Go to pinned message…" and previous / next pin.
    const pinned = usePinnedMessages({
      target: { tabId, taskId, mode, cwd, providerFlagsOverride },
      conversationId: state.sessionId || null,
      readTextDetail,
      timeline: display
    })

    // Files changed (chat E, plan 4.3): the panel beside the chat, opened at a file
    // or at the top; `seq` re-scrolls when the same file is asked for again.
    const filesCapable = chatCapabilitiesForMode(mode).filesChanged
    const [filesPanel, setFilesPanel] = useState<{
      path?: string
      captureId?: string
      seq: number
    } | null>(null)
    const openFilesPanel = useStableCallback((path?: string, captureId?: string): void => {
      setFilesPanel((prev) => ({
        ...(path ? { path } : {}),
        ...(captureId ? { captureId } : {}),
        seq: (prev?.seq ?? 0) + 1
      }))
    })
    const filesCount = useMemo(
      () => (filesCapable ? sessionFileCount(display.summary, display.conversationFolded) : 0),
      [filesCapable, display.summary, display.conversationFolded]
    )
    // Paged history: the panel shows every file change — the pages holding
    // them load (held while it is open).
    const filesPanelOpen = filesPanel !== null
    const { summary: historySummaryNow, conversationFolded, pinPages } = display
    useEffect(() => {
      if (!filesPanelOpen || !paging) {
        pinPages('files', null)
        return
      }
      const pages = new Set<number>()
      for (const f of historySummaryNow.files) {
        if (!conversationFolded.has(f.row)) pages.add(Math.floor(f.row / paging.pageRows))
      }
      const wanted = [...pages].filter((p) => p < paging.sealed)
      pinPages('files', wanted)
      loadPages(wanted)
    }, [filesPanelOpen, paging, historySummaryNow, conversationFolded, pinPages, loadPages])
    // Cards asked to show themselves (a files-changed row's file).
    const [toolFocus] = useState(() => new ToolFocusStore())

    // A comment on a diff line (chat E, plan 4.4) goes to the end of the draft
    // as text; the composer takes focus with the caret after it.
    const diffComments = chatCapabilitiesForMode(mode).diffComments
    const addDiffComment = useStableCallback((comment: DiffLineComment): void => {
      composer.setDraft((prev) => appendToDraft(prev, formatDiffComment(comment, cwd)))
      requestAnimationFrame(() => {
        const el = composer.textareaRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
        composer.setCursorPos(el.value.length)
      })
    })

    // Edit & resend / rewind / fork on past messages; edit puts the text back
    // into the composer (the same draft Stop restores).
    const conversation = useConversationActions({
      mode,
      activeUsers,
      rewindPreview,
      rewind,
      fork,
      prefill: (text, attachments) => {
        composer.setAttachments(attachments ?? [])
        composer.setDraft(text)
        composer.textareaRef.current?.focus()
      }
    })

    // A host showing each agent at its latest (Slay Mode): its key of the current show.
    const showLatestKey = useShowLatest()
    // Where the timeline was scrolled survives remounts and reloads (per tab).
    useChatScrollMemory({
      tabId,
      mode,
      enabled: chatCapabilitiesForMode(mode).restoreComposerState,
      ready: !hydrating,
      loads,
      scrollRef,
      captureAnchor,
      restoreAnchor: display.restoreAnchor,
      revealKey: display.revealAnchor,
      onViewTaken: follow.onViewTaken,
      openAtLatest: showLatestKey !== null
    })
    // ...and each show of the chat there goes to the newest message.
    useShowLatestOnReveal({
      shown: isActive,
      showLatestKey,
      scrollRef,
      scrollToBottom,
      followBottom: follow.followBottom
    })

    const copySessionId = useCallback(() => {
      if (!state.sessionId) return
      void safeClipboardWriteText(state.sessionId)
    }, [state.sessionId])

    const {
      resetting,
      restarting,
      displaySessionEnded,
      handleReset: resetImmediately,
      handleRestart
    } = useChatLifecycle({
      tabId,
      taskId,
      mode,
      cwd,
      providerFlagsOverride,
      agentState,
      isMain,
      isTemporary,
      shown: isActive,
      prefetchOnly,
      computerReady: storage.status !== null && chatComputerCanStart(storage.status.state),
      chatApi,
      inFlight,
      // A finished load, not a history kept from an earlier panel: the start it
      // decides carries what the load read (the conversation id).
      hydrating: loading,
      loadFailed: (loadError ?? hydrateError) != null,
      state,
      resetTimeline,
      // Reset clears the composer: its text and its attached files.
      setDraft: (value: string) => {
        composer.setDraft(value)
        composer.setAttachments([])
      },
      clearQueue: composer.clearQueue
    })
    const liveAgentState = useSessionStateRaw(`${taskId}:${tabId}`)
    const hibernated =
      liveAgentState === 'hibernated' ||
      (liveAgentState === undefined && storage.status?.hibernated === true)
    useResumeHibernatedChat({
      tabId,
      active: isActive,
      ready: !loading && !loadError && !hydrateError && storage.status?.state === 'ready',
      hibernated,
      resume: () => {
        void chatApi
          .start({ tabId, taskId, mode, cwd, providerFlagsOverride, reason: 'user' })
          .catch(() => undefined)
      }
    })
    const [resetConfirmOpen, setResetConfirmOpen] = useState(false)
    const handleReset = useCallback(() => {
      if (!resetting) setResetConfirmOpen(true)
    }, [resetting, setResetConfirmOpen])

    // Esc Esc / the palette's "Rewind…": the TUI's message list (chat E, plan 4.6).
    // Edit & resend puts the message back into the composer, so it waits for an
    // empty one — typed text is never replaced.
    const [pickerKind, setPickerKind] = useState<RewindPickerKind | null>(null)
    const openRewind = useStableCallback((kind: RewindPickerKind): void => {
      if (kind === 'edit' && composer.draft.trim() !== '') {
        toast('Rewinding puts the message back into the message box: empty it first.')
        return
      }
      if (conversation.view.activeIds.size === 0) {
        toast('Nothing to rewind yet.')
        return
      }
      setPickerKind(kind)
    })

    useChatPanelKeyboard({
      panelRef,
      scrollRef,
      search,
      inFlight,
      chatMode,
      handleModeChange,
      autoCapability,
      autocomplete: composer.autocomplete,
      handleStop: composer.handleStop,
      mode,
      promptKeysRef,
      ...(sideQuestions.open ? { onDismissSideQuestion: sideQuestions.dismiss } : {}),
      composerRef: composer.textareaRef,
      draftEmpty: composer.draft === '' && composer.attachments.length === 0,
      onClearDraft: composer.discardDraft,
      ...(conversation.view.canRewind ? { onDoubleEscape: () => openRewind('edit') } : {}),
      jumpTurn: turnOutline.jump,
      scrollToBottom,
      unstick: () => {
        follow.takeView()
        follow.unstick()
      }
    })

    // The chat's page in the app's Cmd+K palette while this tab is the active one
    // (the focused tab wins when a split shows two).
    // Compiler-memoized: identity changes only when an input does.
    const compact = compactAction(chatCapabilitiesForMode(mode), (text) => {
      void composer.sendCommand(text)
    })
    const paletteCommands = chatPaletteCommands({
      mode,
      inFlight,
      canRewind: conversation.view.canRewind,
      canFork: conversation.view.canFork,
      openRewind,
      ...(compact ? { compact } : {}),
      ...(onShowSessions ? { showSessions: onShowSessions } : {}),
      ...(chatModel && !inFlight && !modelChanging
        ? {
            model: {
              current: chatModel,
              options: models.models,
              change: (id) => void handleModelChange(id)
            }
          }
        : {}),
      ...(!inFlight
        ? {
            permissionMode: {
              current: chatMode,
              change: (next) => {
                handleModeChange(next).catch(() => {
                  /* toast already shown by hook */
                })
              },
              autoAvailable: autoCapability.optedIn
            }
          }
        : {}),
      ...(chatModel && models.supportsEffort(chatModel) && !inFlight && !effortChanging
        ? {
            effort: {
              current: chatEffort,
              ...(effortLevels ? { options: effortLevels } : {}),
              change: (next) => void handleEffortChange(next)
            }
          }
        : {}),
      ...(onHandoff && state.sessionId ? { handoff: onHandoff } : {}),
      ...(filesCapable
        ? { filesChanged: { count: filesCount, open: () => openFilesPanel() } }
        : {}),
      find: search.requestOpen,
      collapseAll: () => {
        // Rows scrolled out of view are closed too, when they come back.
        collapseAllRows(rowUiState, display.displayedTimeline, display.itemKey, timeline.length)
        setCollapseSignal((n) => n + 1)
      },
      copyLastResponse: display.copyLastResponse,
      copyConversation: display.copyAllMessages,
      ...(inFlight ? { stop: () => void composer.handleStop() } : {}),
      reset: () => void handleReset(),
      // The turn outline: go to a turn, previous / next turn.
      extra: [
        ...turnOutlinePaletteCommands({
          turns: turnOutline.turns,
          reveal: display.revealItem,
          jump: turnOutline.jump
        }),
        ...pinnedMessagePaletteCommands({
          pins: pinned.pins,
          go: pinned.go,
          jump: pinned.jump
        })
      ]
    })
    const palette = usePaletteContribution(
      taskId,
      paletteCommands,
      chatCapabilitiesForMode(mode).commandPalette && isActive
    )

    // Adapt the `(path, { position })` signature used by host wiring to the flat
    // `(path, line, col)` shape LinkifiedText expects.
    const handleOpenFile = useMemo(() => {
      if (!onOpenFile) return undefined
      return (path: string, line?: number, col?: number) => {
        onOpenFile(path, line != null ? { position: { line, col } } : undefined)
      }
    }, [onOpenFile])

    const quoteReply = useStableCallback((text: string): void => {
      if (props.onQuoteReply) {
        props.onQuoteReply(text)
        return
      }
      composer.setDraft((prev) =>
        appendToDraft(
          prev,
          text
            .split('\n')
            .map((line) => `> ${line}`)
            .join('\n')
        )
      )
      requestAnimationFrame(() => {
        const el = composer.textareaRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
        composer.setCursorPos(el.value.length)
      })
    })

    const threadApi = useAnswerThreads(
      { tabId, taskId, mode, cwd, providerFlagsOverride },
      !props.isThread && chatCapabilitiesForMode(mode).fork,
      state.sessionId
    )
    const [returnDraft, setReturnDraft] = useState<{ threadId: string; text: string } | null>(null)
    const [returnSending, setReturnSending] = useState(false)
    const sendThreadAnswer = useStableCallback(async (): Promise<void> => {
      const thread = threadApi.threads.find((thread) => thread.id === returnDraft?.threadId)
      if (!returnDraft?.text.trim() || !thread || returnSending) return
      if (thread.parentConversationId !== state.sessionId) {
        toast('Return to the source conversation before sending this answer.')
        return
      }
      setReturnSending(true)
      const text = `Answer from thread “${thread.title}”:\n\n${returnDraft.text.trim()}\n\n[Open thread](#chat-thread:${thread.id})`
      await trpcClient.chat.queue.push
        .mutate({
          tabId,
          send: text,
          original: text,
          expectedConversationId: thread.parentConversationId
        })
        .then(
          () => {
            setReturnDraft(null)
            toast(
              inFlight ? 'Thread answer queued for main chat' : 'Thread answer sent to main chat'
            )
          },
          (err: unknown) => {
            toast(`Couldn't send answer: ${err instanceof Error ? err.message : String(err)}`)
          }
        )
        .then(() => setReturnSending(false))
    })

    const chatView = useMemo(
      () => ({
        collapseSignal,
        finalOnly,
        fileEditsOpenByDefault: appearance.chatFileEditsOpenByDefault,
        showMessageMeta: appearance.chatShowMessageMeta,
        expandArtifacts: appearance.chatExpandArtifacts,
        search: { query: search.query, caseSensitive: search.caseSensitive },
        provider: chatProviderForMode(mode),
        setChatMode: handleModeChange,
        sendMessage: (text: string) => {
          void sendMessage(text)
        },
        retryMessage: (id: string) => {
          void retryMessage(id)
        },
        restartAgent: () => {
          void handleRestart()
        },
        restartingAgent: restarting,
        ...(onUnlinkWorktree
          ? {
              unlinkWorktree: () => {
                onUnlinkWorktree().catch((err: unknown) =>
                  toast(
                    `Couldn't unlink the worktree: ${err instanceof Error ? err.message : String(err)}`
                  )
                )
              }
            }
          : {}),
        takeOver: () => {
          takeOver().catch((err: unknown) =>
            toast(`Couldn't continue here: ${err instanceof Error ? err.message : String(err)}`)
          )
        },
        quoteReply,
        threads: threadApi.view,
        pinnedMessages: pinned.view,
        sendToolResult,
        readToolDetail,
        readTextDetail,
        promptCards,
        prompts,
        submittingPrompts,
        respondPermission,
        autoModeAvailable: autoCapability.optedIn,
        permissionMode: chatMode,
        cwd,
        timeline,
        childIndex: state.childIndex,
        inFlight,
        onOpenUrl,
        onOpenFile: handleOpenFile,
        onOpenArtifact,
        taskId,
        conversation: conversation.view,
        branches: display.branches,
        history: display.history,
        ...(filesCapable ? { filesPanel: { open: openFilesPanel } } : {}),
        ...(diffComments ? { addDiffComment } : {})
      }),
      [
        collapseSignal,
        finalOnly,
        appearance.chatFileEditsOpenByDefault,
        appearance.chatShowMessageMeta,
        appearance.chatExpandArtifacts,
        search.query,
        search.caseSensitive,
        mode,
        handleModeChange,
        sendMessage,
        retryMessage,
        handleRestart,
        restarting,
        onUnlinkWorktree,
        takeOver,
        quoteReply,
        threadApi.view,
        pinned.view,
        sendToolResult,
        readToolDetail,
        readTextDetail,
        promptCards,
        prompts,
        submittingPrompts,
        respondPermission,
        autoCapability.optedIn,
        chatMode,
        cwd,
        timeline,
        state.childIndex,
        inFlight,
        onOpenUrl,
        handleOpenFile,
        onOpenArtifact,
        taskId,
        conversation.view,
        display.branches,
        display.history,
        filesCapable,
        openFilesPanel,
        diffComments,
        addDiffComment
      ]
    )

    const isEmpty =
      timeline.length === 0 || (timeline.length === 1 && timeline[0]?.kind === 'session-start')
    // The chat did not open: nothing can be sent, so the failure takes the
    // composer's place (the composer stays mounted, hidden, so a draft survives).
    const openError = loadError ?? hydrateError ?? storage.error
    // A failure on its way out waits instead: the hub socket is down (it reopens by
    // itself once back), or the user's Retry runs. A background reload keeps the
    // failure on screen (`chatOpenWaiting`).
    const openWaiting = chatOpenWaiting({ openError, hubReconnecting, retry: openRetry })
    // The task is moving: nothing opens or sends until the move ends, so the move
    // takes the composer's place, opened or not. The app's own view of the move
    // (`taskMove`) works against any hub; the hub's move code (`moving`) covers a
    // move this app does not watch. A hub socket that is down says so instead.
    const shownMove: ChatTaskMove | null =
      openWaiting === 'hub'
        ? null
        : (taskMove ??
          (moving && openError
            ? {
                to: moving,
                destination: null,
                step: null,
                progress: null,
                bytes: null,
                failed: null
              }
            : null))
    const composerBlocked = Boolean(openError) || shownMove !== null
    const chatReady =
      isActive &&
      !prefetchOnly &&
      !hydrating &&
      !composerBlocked &&
      !hubReconnecting &&
      (storage.status === null || chatComputerCanStart(storage.status.state))
    useEffect(() => {
      if (!chatReady) return
      return reportTaskOpenAfterPaint(trpcClient, `${taskId}:${tabId}`, 'chat')
    }, [chatReady, taskId, tabId, trpcClient])

    // Suggestion badges above the input: a click sends, so they show only while a
    // send would go now — not mid-turn, not while the composer is hidden or the
    // history loads, not while the agent waits for an answer (the prompt dock's own
    // pending list, or a plan to review). An open `/btw` card does not hide them.
    const configuredSuggestions = useComposerSuggestions(taskId)
    const suggestions = visibleComposerSuggestions(configuredSuggestions, {
      hasMessages: !isEmpty,
      busy: inFlight,
      blocked: composerBlocked || hydrating || displaySessionEnded || resetting || restarting,
      questionOpen: dockPrompts(promptCards, prompts).length > 0 || codexPlanReview !== null
    })
    const sendSuggestion = useStableCallback((prompt: string): void => {
      void composer.sendSuggestion(prompt)
      composer.textareaRef.current?.focus()
    })

    // What streams right now reaches only the rows that stream (plan 3.2): the
    // store's identity never changes, so providing it re-renders nothing, and a
    // delta notifies just the row subscribed to its key.
    const [liveStore] = useState(() => new LiveBlockStore())
    useLayoutEffect(() => {
      liveStore.publish(state.live)
    }, [liveStore, state.live])
    // Command cards poll their live output only while this tab is on screen.
    const commandTaskScope = useMemo(() => ({ tabId, active: isActive }), [tabId, isActive])

    return (
      <ChatViewContext.Provider value={chatView}>
        <TimelineRevealContext.Provider value={display.revealItem}>
          <RowUiStateContext.Provider value={rowUiState}>
            <LiveBlockStoreContext.Provider value={liveStore}>
              <CommandTaskContext.Provider value={commandTaskScope}>
                <ChatBlobReaderContext.Provider value={readBlob}>
                  <ToolFocusContext.Provider value={toolFocus}>
                    {/* The files-changed panel sits beside the chat; in a narrow pane it covers it. */}
                    <div className="@container relative flex h-full min-w-0 flex-1">
                      <div
                        ref={panelRef}
                        data-chat-panel
                        // Names whose chat this is: a thread's chat panel sits beside its main one.
                        data-chat-tab-id={tabId}
                        // Loads finished (each swapped a history in): diagnostics, e2e.
                        data-chat-loads={loads}
                        className={cn(
                          'relative flex flex-col h-full min-w-0 flex-1 bg-background',
                          CHAT_PANEL_GUTTER_CLASS
                        )}
                        style={chatTypeScaleStyle(fontSize)}
                        onFocus={palette.claim}
                        onDragEnter={attachmentsApi.onDragEnter}
                        onDragOver={attachmentsApi.onDragOver}
                        onDragLeave={attachmentsApi.onDragLeave}
                        onDrop={attachmentsApi.onDrop}
                        onMouseUp={(e) => {
                          // Click on panel background → focus composer. Skip if user clicked an
                          // interactive element (button/link/input) or completed a text selection.
                          const target = e.target as HTMLElement | null
                          if (!target) return
                          if (
                            target.closest(
                              'button, a, input, textarea, select, summary, [role="button"], [role="menuitem"], [contenteditable="true"]'
                            )
                          )
                            return
                          const sel = window.getSelection()
                          if (sel && !sel.isCollapsed) return
                          composer.textareaRef.current?.focus()
                        }}
                        onClickCapture={(e) => {
                          // Event-delegated link interception for markdown-rendered anchors.
                          // Skip LinkifiedText anchors — they own their click semantics via
                          // `data-linkified` and would otherwise double-fire (capture-phase parent
                          // before child onClick). Every other anchor's default is cancelled: a
                          // followed link replaces the whole app window (`chat-link.ts`).
                          // Web links mirror terminal modifier semantics (⌘ → in-app browser,
                          // ⌘⇧ / bare → external); files, artifacts and tasks open in-app.
                          const target = e.target as HTMLElement | null
                          const anchor = target?.closest('a[href]') as HTMLAnchorElement | null
                          if (!anchor) return
                          if (anchor.dataset.linkified === 'true') return
                          // A reference chip opens what it names itself (`@slayzone/refs`).
                          if (anchor.dataset.refOpens === 'self') return
                          e.preventDefault()
                          openChatLink(
                            {
                              href: anchor.getAttribute('href') ?? '',
                              citedPath: anchor.dataset.fileCitationPath,
                              base: anchor.closest<HTMLElement>('[data-link-base]')?.dataset
                                .linkBase,
                              mod: e.metaKey || e.ctrlKey,
                              shift: e.shiftKey
                            },
                            {
                              cwd,
                              openThread: (id) => {
                                const thread = threadApi.threads.find((t) => t.id === id)
                                if (thread) void threadApi.view?.open(thread)
                              },
                              openFile: (absPath, line, col) => {
                                if (handleOpenFile) handleOpenFile(absPath, line, col)
                                else navigate.openFile(absPath)
                              },
                              openArtifact: onOpenArtifact,
                              openTask: onOpenTask,
                              openRef: openRef ?? undefined,
                              openUrl: onOpenUrl,
                              openExternal: navigate.openExternal
                            }
                          )
                        }}
                      >
                        {/* Panel-wide drop overlay */}
                        {attachmentsApi.isDragging && (
                          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-primary/5 ring-2 ring-inset ring-primary/60 text-sm text-primary/80">
                            Drop files to attach
                          </div>
                        )}

                        {shownMove ? (
                          isEmpty && (
                            <ChatMovingNotice
                              move={shownMove}
                              placement="center"
                              error={openError}
                            />
                          )
                        ) : openError ? (
                          isEmpty && (
                            <ChatOpenFailure
                              status={storage.status}
                              error={openError}
                              placement="center"
                              reconnecting={openWaiting}
                              onRetry={retryOpen}
                            />
                          )
                        ) : (
                          <ChatStorageNotice status={storage.status} onRetry={storage.retry} />
                        )}
                        {hibernated && (
                          <p
                            role="status"
                            className="border-b px-4 py-2 text-xs text-muted-foreground"
                          >
                            Hibernated · resumes on open
                          </p>
                        )}
                        <ChatTimeline
                          overrideNotice={overrideNotice}
                          search={search}
                          state={state}
                          hydrating={hydrating}
                          isEmpty={isEmpty}
                          inFlight={inFlight}
                          reconnecting={
                            reconnecting ||
                            (storage.status !== null && !chatComputerCanStart(storage.status.state))
                          }
                          stopping={composer.stopping}
                          awaitingUser={
                            promptCards ? hasPendingPrompt(state) : isAwaitingUserQuestion(state)
                          }
                          appearance={appearance}
                          items={display.displayedTimeline}
                          activityTurns={display.activityTurns}
                          folded={display.folded}
                          virtual={display.virtual}
                          scrollRef={display.virtual.bindScroller}
                          itemKey={display.itemKey}
                          rowOf={display.rowOf}
                          contentRef={contentRef}
                          isAtBottom={isAtBottom}
                          scrollToBottom={scrollToBottom}
                          sendMessage={sendMessage}
                          copyLastResponse={display.copyLastResponse}
                          copyAllMessages={display.copyAllMessages}
                          copySessionId={copySessionId}
                          setCollapseSignal={setCollapseSignal}
                          handleReset={handleReset}
                          resetting={resetting}
                          {...(onHandoff && state.sessionId ? { onHandoff } : {})}
                        />

                        {codexPlanReview && (
                          <CodexPlanPrompt
                            key={codexPlanReview.planId}
                            review={codexPlanReview}
                            target={{ tabId, taskId, mode, cwd }}
                            onResolved={syncCollaboration}
                          />
                        )}
                        <PromptDock keysRef={promptKeysRef} autoFocus={isActive} />
                        {sideQuestions.open && (
                          <SideQuestionCard
                            exchanges={sideQuestions.exchanges}
                            onDismiss={sideQuestions.dismiss}
                          />
                        )}
                        <RewindDialog dialog={conversation.dialog} />
                        <AlertDialog
                          open={resetConfirmOpen}
                          onOpenChange={(open) => {
                            if (!open && !resetting) setResetConfirmOpen(false)
                          }}
                        >
                          <AlertDialogContent data-testid="chat-reset-dialog">
                            <AlertDialogHeader>
                              <AlertDialogTitle>Reset chat?</AlertDialogTitle>
                              <AlertDialogDescription>
                                Clear this chat’s message history and start a new conversation?
                                Files changed by the agent stay on disk.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel disabled={resetting}>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                disabled={resetting}
                                onClick={(event) => {
                                  event.preventDefault()
                                  void resetImmediately().finally(() => setResetConfirmOpen(false))
                                }}
                              >
                                {resetting ? 'Resetting…' : 'Reset chat'}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        <RewindPicker
                          kind={pickerKind}
                          activeUsers={activeUsers}
                          view={conversation.view}
                          onClose={() => setPickerKind(null)}
                        />

                        {props.onReturnAnswer && !inFlight && (
                          <div className="px-4 pt-2">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                              onClick={() => {
                                for (let i = timeline.length - 1; i >= 0; i--) {
                                  const item = timeline[i]
                                  if (item?.kind === 'text' && item.parentToolUseId == null) {
                                    props.onReturnAnswer?.(item.text)
                                    return
                                  }
                                }
                              }}
                            >
                              <CornerDownLeft className="size-3" />
                              Send to main
                            </button>
                          </div>
                        )}
                        {shownMove
                          ? !isEmpty && (
                              <ChatMovingNotice
                                move={shownMove}
                                placement="bottom"
                                error={openError}
                              />
                            )
                          : openError &&
                            !isEmpty && (
                              <ChatOpenFailure
                                status={storage.status}
                                error={openError}
                                placement="bottom"
                                reconnecting={openWaiting}
                                onRetry={retryOpen}
                              />
                            )}
                        <div
                          data-testid="chat-composer-slot"
                          // The first load's loader covers the panel; the composer stays
                          // usable above it (a draft can be typed while the history loads).
                          className={
                            composerBlocked ? 'hidden' : hydrating ? 'relative z-20' : 'contents'
                          }
                        >
                          <ChatComposer
                            promptKeysRef={promptKeysRef}
                            autoFocusPrompt={isActive}
                            notices={
                              <>
                                {composer.draftConflictAvailable && (
                                  <div
                                    role="status"
                                    className="mb-1.5 flex items-center justify-between gap-3 rounded-2xl border border-border/40 py-1.5 pl-4 pr-1.5 text-xs"
                                  >
                                    <p className="text-muted-foreground">
                                      Saved and local drafts differ. Keep both before saving.
                                    </p>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        className="rounded-full border border-border/60 px-3 py-1 hover:bg-accent"
                                        onClick={composer.recoverDraftConflict}
                                      >
                                        Keep both
                                      </button>
                                      <button
                                        type="button"
                                        title="Keep only the current draft"
                                        className="rounded-full px-3 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                                        onClick={composer.dismissDraftConflict}
                                      >
                                        Dismiss
                                      </button>
                                    </div>
                                  </div>
                                )}
                                {composer.legacyDraftAvailable && (
                                  <div
                                    role="status"
                                    className="mb-1.5 flex items-center justify-between gap-3 rounded-2xl border border-border/40 py-1.5 pl-4 pr-1.5 text-xs"
                                  >
                                    <p className="text-muted-foreground">
                                      Older unsaved draft on this device. Recover adds it to this
                                      chat.
                                    </p>
                                    <button
                                      type="button"
                                      className="shrink-0 rounded-full border border-border/60 px-3 py-1 hover:bg-accent"
                                      onClick={composer.recoverLegacyDraft}
                                    >
                                      Recover draft
                                    </button>
                                  </div>
                                )}
                                {/* Closest to the input: what a click sends. */}
                                <ComposerSuggestionBadges
                                  suggestions={suggestions}
                                  onPick={(s) => sendSuggestion(s.prompt)}
                                />
                              </>
                            }
                            footerTools={
                              <>
                                <PinnedMessagesPopover
                                  pins={pinned.pins}
                                  go={pinned.go}
                                  unpin={pinned.unpin}
                                  inBranchOf={pinned.inBranchOf}
                                />
                                {voice.supported && (
                                  <>
                                    <VoiceModeButton
                                      enabled={voice.enabled}
                                      status={voice.status}
                                      onToggle={voice.toggle}
                                      models={voice.models}
                                    />
                                    <VoiceSettingsPopover />
                                  </>
                                )}
                              </>
                            }
                            backgroundJobs={
                              backgroundJobs.length > 0 ||
                              backgroundSubAgents.length > 0 ||
                              schedules.length > 0 ||
                              state.pendingMove ? (
                                <>
                                  <ComposerFolderMove
                                    move={state.pendingMove}
                                    turn={inFlight}
                                    subAgents={backgroundSubAgents.length}
                                    jobs={backgroundJobs.length}
                                    schedules={schedules.length}
                                    onMoveNow={() =>
                                      trpcClient.chat.moveNow
                                        .mutate({ tabId })
                                        .catch((error: unknown) => {
                                          toast(
                                            `Could not move the agent: ${error instanceof Error ? error.message : String(error)}`
                                          )
                                        })
                                    }
                                    {...(onUnlinkWorktreeKeepAgent
                                      ? {
                                          worktree: {
                                            onUnlink: () =>
                                              onUnlinkWorktreeKeepAgent().catch(
                                                (error: unknown) => {
                                                  toast(
                                                    `Couldn't unlink the worktree: ${error instanceof Error ? error.message : String(error)}`
                                                  )
                                                }
                                              )
                                          }
                                        }
                                      : {})}
                                  />
                                  {/* Collapsed, side by side; an opened one takes the row. */}
                                  <div className="flex flex-wrap items-start gap-x-2">
                                    <ComposerBackgroundSubAgents
                                      agents={backgroundSubAgents}
                                      canStop={chatCapabilitiesForMode(mode).stopSubAgent}
                                    />
                                    <ComposerBackgroundJobs jobs={backgroundJobs} />
                                    <ComposerSchedules schedules={schedules} />
                                  </div>
                                </>
                              ) : null
                            }
                            compact={props.isThread}
                            hasPlanReview={!!codexPlanReview}
                            appearance={appearance}
                            finalOnly={finalOnly}
                            inFlight={inFlight}
                            mode={mode}
                            queuedMessages={composer.queuedMessages}
                            removeQueue={composer.removeQueue}
                            queueApi={composer.queueApi}
                            attachments={composer.attachments}
                            setAttachments={composer.setAttachments}
                            attachmentsApi={attachmentsApi}
                            autocomplete={composer.autocomplete}
                            textareaRef={composer.textareaRef}
                            draft={composer.draft}
                            setDraft={composer.setDraft}
                            argumentHint={composer.argumentHint}
                            setCursorPos={composer.setCursorPos}
                            onKeyDown={composer.onKeyDown}
                            handleSend={composer.handleSend}
                            sendWaiting={composer.sendWaiting}
                            cancelWaitingSend={composer.cancelWaitingSend}
                            handleStop={composer.handleStop}
                            stopping={composer.stopping}
                            historySearch={composer.historySearch}
                            usage={selectUsageSummary(state)}
                            displaySessionEnded={displaySessionEnded}
                            handleRestart={handleRestart}
                            restarting={restarting}
                            handleReset={handleReset}
                            resetting={resetting}
                            chatMode={chatMode}
                            handleModeChange={handleModeChange}
                            autoCapability={autoCapability}
                            chatDefaults={chatDefaults}
                            chatModel={chatModel}
                            models={models}
                            handleModelChange={handleModelChange}
                            modelChanging={modelChanging}
                            chatEffort={chatEffort}
                            handleEffortChange={handleEffortChange}
                            effortChanging={effortChanging}
                            chatCollaboration={chatCollaboration}
                            handleCollaborationChange={handleCollaborationChange}
                            collaborationChanging={collaborationChanging}
                            chatFastMode={chatFastMode}
                            handleFastModeChange={handleFastModeChange}
                            fastModeChanging={fastModeChanging}
                          />
                        </div>
                      </div>
                      {filesPanel && (
                        <FilesChangedPanel
                          timeline={timeline}
                          cwd={cwd}
                          {...(filesPanel.path ? { focusPath: filesPanel.path } : {})}
                          focusSeq={filesPanel.seq}
                          captureId={filesPanel.captureId}
                          onClose={() => {
                            setFilesPanel(null)
                            composer.textareaRef.current?.focus()
                          }}
                          className="absolute inset-0 z-30 @min-[56rem]:static @min-[56rem]:w-[45%] @min-[56rem]:max-w-[720px] @min-[56rem]:shrink-0 @min-[56rem]:border-l @min-[56rem]:border-border"
                        />
                      )}
                      {threadApi.panel && (
                        <ChatThreadsPanel
                          key={`${threadApi.panel.conversationId}:${threadApi.panel.sourceMessageId}:${threadApi.panel.answerId}`}
                          threads={threadApi.threads.filter(
                            (thread) =>
                              thread.answerId === threadApi.panel?.answerId &&
                              thread.sourceMessageId === threadApi.panel?.sourceMessageId
                          )}
                          activeId={threadApi.panel.activeId}
                          creating={threadApi.creating}
                          onSelect={threadApi.select}
                          onCreate={threadApi.create}
                          onClose={threadApi.close}
                          onCloseThread={(thread) => void threadApi.closeThread(thread)}
                          onReopenThread={(thread) => void threadApi.reopen(thread)}
                          renderThread={(thread, active) => (
                            <ChatPanel
                              tabId={thread.id}
                              taskId={taskId}
                              mode={mode}
                              cwd={cwd}
                              providerFlagsOverride={providerFlagsOverride}
                              isThread
                              fontSize={fontSize}
                              isActive={isActive && active}
                              onOpenUrl={onOpenUrl}
                              onOpenFile={onOpenFile}
                              onOpenArtifact={onOpenArtifact}
                              onOpenTask={onOpenTask}
                              onQuoteReply={quoteReply}
                              onReturnAnswer={(text) =>
                                setReturnDraft({ threadId: thread.id, text })
                              }
                            />
                          )}
                        />
                      )}
                      <AlertDialog
                        open={returnDraft !== null}
                        onOpenChange={(open) => {
                          if (!open && !returnSending) setReturnDraft(null)
                        }}
                      >
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Send answer to main</AlertDialogTitle>
                            <AlertDialogDescription>
                              Review the conclusion. A link to the thread is included.{' '}
                              {inFlight
                                ? 'Main is working; the answer will be queued.'
                                : 'The answer will be sent as the next message.'}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <textarea
                            aria-label="Thread conclusion"
                            value={returnDraft?.text ?? ''}
                            onChange={(e) =>
                              setReturnDraft((prev) =>
                                prev ? { ...prev, text: e.target.value } : null
                              )
                            }
                            className="min-h-36 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                          />
                          <AlertDialogFooter>
                            <AlertDialogCancel disabled={returnSending}>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              disabled={returnSending || !returnDraft?.text.trim()}
                              onClick={(e) => {
                                e.preventDefault()
                                void sendThreadAnswer()
                              }}
                            >
                              {returnSending
                                ? 'Sending…'
                                : inFlight
                                  ? 'Queue for main'
                                  : 'Send to main'}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </ToolFocusContext.Provider>
                </ChatBlobReaderContext.Provider>
              </CommandTaskContext.Provider>
            </LiveBlockStoreContext.Provider>
          </RowUiStateContext.Provider>
        </TimelineRevealContext.Provider>
      </ChatViewContext.Provider>
    )
  }
)

/** Composer-owned jobs use the same session scope as command cards. */
function ComposerBackgroundJobs(props: React.ComponentProps<typeof BackgroundJobsBanner>) {
  const commandTasks = useCommandTaskActions()
  return (
    <BackgroundJobsBanner
      {...props}
      onStop={(shell) => {
        if (shell.shellId) commandTasks.stop(shell.shellId)
      }}
    />
  )
}

/**
 * Sub-agents still running after their turn: one opens its own row in its turn
 * (scrolled to, its Sub-agents disclosure opened); Stop stops it alone.
 */
function ComposerBackgroundSubAgents({
  agents,
  canStop
}: {
  agents: readonly BackgroundSubAgent[]
  canStop: boolean
}) {
  const stopSubAgent = useStopSubAgent()
  const reveal = useRevealTimelineItem()
  const focus = useContext(ToolFocusContext)
  return (
    <ComposerSubAgents
      agents={agents}
      onOpen={(agent) => {
        const key = `sub-agent:${agent.toolUseId}`
        focus?.request(agent.toolUseId)
        reveal(key, { align: 'center', row: agent.row })
        flashRow(key)
      }}
      onStop={canStop ? (agent) => stopSubAgent(agent.toolUseId) : undefined}
    />
  )
}
