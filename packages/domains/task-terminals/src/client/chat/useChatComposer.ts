import {
  useCallback,
  useEffect,
  useInsertionEffect,
  useMemo,
  useEffectEvent,
  useRef,
  useState,
  type SetStateAction
} from 'react'
import { toast, useStableCallback, type AgentModel } from '@slayzone/ui'
import {
  attachmentEncodedBytes,
  chatCapabilitiesForMode,
  conversationBudgetError,
  isValidModelForMode,
  modelLabelForMode,
  modelsForMode,
  userMessageAttachments,
  userMessageText,
  type ChatAttachment,
  type ChatModelsView,
  type CliCommandList,
  type StopResult,
  type UserContentBlock
} from '@slayzone/terminal-contracts'
import { useTRPCClient } from '../trpc'
import { useChatQueue } from './useChatQueue'
import { useAutocomplete } from './autocomplete/useAutocomplete'
import { createSkillsSource } from './autocomplete/sources/skills'
import { createCommandsSource } from './autocomplete/sources/commands'
import { createCliCustomCommandsSource } from './autocomplete/sources/cli-custom-commands'
import { createAgentsSource } from './autocomplete/sources/agents'
import { createBuiltinsSource } from './autocomplete/sources/builtins'
import { availableBuiltins, builtinArgumentHint } from './autocomplete/builtins-registry'
import { createFilesSource } from './autocomplete/sources/files'
import { createRefsSource } from './autocomplete/sources/refs'
import { useRefSuggester } from '@slayzone/refs/client'
import { cliCommandItems, createCliCommandsSource } from './autocomplete/sources/cli-commands'
import { usePromptHistory } from './usePromptHistory'
import { useChatDraftPersistence } from './composer-state/useChatDraftPersistence'
import { usePaneAutoFocus } from '../pane-auto-focus'
import {
  HISTORY_IDLE,
  historyStep,
  historyStepAttachments,
  isBrowsingHistory,
  type HistoryNav
} from './prompt-history'
import type {
  AutocompleteSource,
  ChatActions,
  ChatListApi,
  NavigateActions
} from './autocomplete/types'

/** Claude's effort levels (`/effort` when the model lists none of its own). */

export interface UseChatComposerOpts {
  tabId: string
  taskId: string
  mode: string
  cwd: string
  providerFlagsOverride?: string | null
  isActive: boolean
  /** Text alone as a string; files (and text) as content blocks. */
  sendMessage: (input: string | UserContentBlock[]) => Promise<void>
  inFlight: boolean
  /** Identifies the open turn (`turnsClosed`): Stop reads as stopping until it moves on. */
  turnId: number
  sessionEnded: boolean
  /** Stop; a popped message comes back whole (`id`, `content`, `text`). */
  abortAndPop: () => Promise<StopResult>
  chatApi: ChatActions
  navigate: NavigateActions
  getArtifactFilePath: (id: string) => Promise<string | null>
  scrollToBottom: () => void
  handleEffortChange: (next: string) => Promise<void>
  /** The models the pickers offer (`chat.getModels`): `/effort` checks the level against them. */
  models: ChatModelsView
  /** The chat's current model ('' / null: none chosen). */
  chatModel: string | null
  handleModelChange: (next: AgentModel) => Promise<void>
  /** The chat CLI's slash commands (live or last known); null when unknown / not offered. */
  cliCommands: CliCommandList | null
  /** Encoded bytes of the files the conversation already carries (its attachment budget). */
  attachmentsUsedBytes?: number
  /**
   * Stop the running turn WITHOUT dropping the queue (so the next queued
   * message goes next). Provided → queued messages get "Stop & send".
   */
  interruptTurn?: () => Promise<void>
  /**
   * The agent can take a queued message into its running turn now: a turn runs
   * and no prompt waits. With the provider's `steerQueued` → queued messages get
   * "Send now".
   */
  steerAvailable?: boolean
  /**
   * `/btw <question>`: a side question — asked at once, mid-turn too, never sent
   * or queued (`ChatCapabilities.sideQuestions`). Absent: `/btw` is plain text.
   */
  onSideQuestion?: (question: string) => void
  /**
   * A picked / pasted / dropped file is still being checked or uploaded. A send
   * pressed meanwhile waits (`sendWaiting`) and goes out once every file is in.
   */
  attaching?: boolean
}
function queueFailureMessage(err: unknown): string {
  return `Could not queue the message: ${err instanceof Error ? err.message : String(err)}`
}

/** The message `sendMessage(input)` puts on the wire: plain text goes as one text block. */
function sentContent(input: string | UserContentBlock[]): UserContentBlock[] {
  return typeof input === 'string' ? [{ type: 'text', text: input }] : input
}

/** Same message: the same text and the same files, in the same order. */
function sameMessage(a: UserContentBlock[], b: UserContentBlock[]): boolean {
  const filesA = userMessageAttachments(a)
  const filesB = userMessageAttachments(b)
  return (
    userMessageText(a) === userMessageText(b) &&
    filesA.length === filesB.length &&
    filesA.every((file, i) => file.artifactId === filesB[i].artifactId)
  )
}

/** What the composer sent itself: the raw input, and the message that went out for it. */
interface SentSnapshot {
  text: string
  attachments: ChatAttachment[]
  content: UserContentBlock[]
}

/**
 * Owns the chat composer: the draft + attachment state, the autocomplete it
 * feeds, the "Up next" queue, and the full submit/stop pipeline.
 *
 * Why these live together: `useAutocomplete` reads `draft`/`cursorPos` and
 * mutates via `setDraft`, while `handleSend`/`onKeyDown` read back from the
 * autocomplete (transformSubmit, bumpUsageFromMessage, handleKeyDown). The
 * chain is draft-state → queue → autocomplete → send/key handlers, so keeping
 * it in one hook avoids handing the autocomplete object back into its own
 * creator. The component just consumes the returned values + callbacks.
 *
 * `bumpUsageRef` is forward-declared so the queue's drain callback can bump
 * autocomplete usage counts with the raw `original` text; it's wired to
 * `autocomplete.bumpUsageFromMessage` once that hook has run.
 */
export function useChatComposer({
  tabId,
  taskId,
  mode,
  cwd,
  providerFlagsOverride,
  isActive,
  sendMessage,
  inFlight,
  turnId,
  sessionEnded,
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
  attachmentsUsedBytes = 0,
  interruptTurn,
  steerAvailable = false,
  onSideQuestion,
  attaching = false
}: UseChatComposerOpts) {
  const trpcClient = useTRPCClient()
  const capabilities = chatCapabilitiesForMode(mode)
  const draftVersion = useRef(0)
  const draftSnapshot = useRef<{ text: string; attachments: ChatAttachment[] }>({
    text: '',
    attachments: []
  })
  const [draft, setDraftState] = useState('')
  const [cursorPos, setCursorPos] = useState(0)
  // Anything (typing, Stop's restore, Reset, a history pick, a send) set the
  // draft: a saved draft that arrives later must not overwrite it.
  const [touched, setTouched] = useState(false)
  const setDraft = useStableCallback((next: SetStateAction<string>) => {
    draftVersion.current++
    setTouched(true)
    const value = typeof next === 'function' ? next(draftSnapshot.current.text) : next
    draftSnapshot.current = { ...draftSnapshot.current, text: value }
    setDraftState(value)
  })
  // Prompt history (↑/↓ recall, Ctrl+R search) — modes with `promptHistory` only.
  const {
    entries: historyEntries,
    record: recordHistory,
    attachmentsOf: historyAttachmentsOf
  } = usePromptHistory({
    taskId,
    enabled: capabilities.promptHistory
  })
  const [historyNav, setHistoryNav] = useState<HistoryNav>(HISTORY_IDLE)
  // A send pressed while a file was still attaching: it goes out once `attaching`
  // clears (the effect below), with the same `/` pick and "now" it was pressed with.
  const [waitingSend, setWaitingSend] = useState<{ text?: string; now: boolean } | null>(null)
  // The files the composer held when ↑ started browsing: back once ↑/↓ leaves
  // an entry that brought its own (a cleared draft's). Handlers only.
  const historyStashFiles = useRef<ChatAttachment[]>([])
  const [historySearchOpen, setHistorySearchOpen] = useState(false)
  const browsingHistory = isBrowsingHistory(historyNav, draft, historyEntries)
  // Forward-declared like bumpUsageRef: the autocomplete sends a picked command
  // through `handleSend`, which is defined after (and reads) the autocomplete.
  const submitRef = useRef<(text: string) => void>(() => {
    // Placeholder until the insertion effect below wires `handleSend`.
  })
  const submitFromMenu = useStableCallback((text: string) => submitRef.current(text))
  // Forward-declared ref — wired to autocomplete.bumpUsageFromMessage further
  // down once the autocomplete hook has run. The drain callback closes over
  // this ref, so the assignment lands before the first onDrained fires.
  const bumpUsageRef = useRef<(text: string) => Promise<void> | void>(() => {
    // Placeholder until the assignment below swaps in the real bump. A drain that
    // somehow fires first has no usage counts to bump yet anyway.
  })
  /**
   * "Up next" queue lives in SQLite (table `chat_queue`) — survives reload,
   * sync's across windows, drained main-side on session→idle. Hook is a
   * subscriber + thin RPC facade. `onDrained` fires after the main process
   * pops + dispatches; carry the raw `original` text into the autocomplete
   * usage hook so /-token tiebreak counts bump exactly as the pre-backend
   * implementation did.
   */
  const {
    items: queuedMessages,
    pending: pendingQueuedMessages = [],
    retryPending: retryPendingQueue,
    dismissPending: dismissPendingQueue,
    push: pushQueue,
    remove: removeQueue,
    clear: clearQueue,
    update: updateQueue,
    move: moveQueue,
    hold: holdQueue,
    release: releaseQueue,
    steer: steerQueue
  } = useChatQueue(
    tabId,
    useStableCallback((original: string) => {
      void bumpUsageRef.current(original)
    }),
    mode
  )
  const [attachments, setAttachmentsState] = useState<ChatAttachment[]>([])
  const setAttachments = useStableCallback((next: SetStateAction<ChatAttachment[]>) => {
    draftVersion.current++
    setTouched(true)
    const value = typeof next === 'function' ? next(draftSnapshot.current.attachments) : next
    draftSnapshot.current = { ...draftSnapshot.current, attachments: value }
    setAttachmentsState(value)
  })
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const clearDraft = useStableCallback(() => {
    setHistoryNav(HISTORY_IDLE)
    setDraft('')
    setAttachments([])
    setCursorPos(0)
    textareaRef.current?.focus()
  })
  // Undo of an Esc Esc clear: the text and files come back exactly. Anything
  // written since stays — the cleared text goes after it, its files after the new.
  const restoreDiscardedDraft = useStableCallback((text: string, files: ChatAttachment[]) => {
    setHistoryNav(HISTORY_IDLE)
    if (text)
      setDraft((prev) => (!prev.trim() ? text : prev === text ? prev : `${prev}\n\n${text}`))
    if (files.length > 0)
      setAttachments((prev) => [
        ...prev,
        ...files.filter((file) => !prev.some((p) => p.artifactId === file.artifactId))
      ])
    setCursorPos(draftSnapshot.current.text.length)
    textareaRef.current?.focus()
  })
  // Esc Esc with a nonempty composer (TUI parity) clears it — recoverably: the
  // text goes into the prompt history with its files (↑ brings both back), and
  // the toast's Undo restores them. A send's clear (`clearDraft`) keeps neither.
  const discardDraft = useStableCallback(() => {
    const { text, attachments: files } = draftSnapshot.current
    clearDraft()
    const hasText = text.trim() !== ''
    if (!hasText && files.length === 0) return
    if (hasText) recordHistory(text, files)
    toast(
      hasText && capabilities.promptHistory ? 'Draft cleared. ↑ brings it back.' : 'Draft cleared.',
      { action: { label: 'Undo', onClick: () => restoreDiscardedDraft(text, files) } }
    )
  })
  // "Send now": the agent takes it after its current step; it stays
  // listed ("With agent…") until then. A refusal (the turn just ended…) says why.
  // A request that fails (an older computer has no such method) says so too.
  const steerQueued = useStableCallback(async (id: string): Promise<void> => {
    const reason = await steerQueue(id).then(
      (result) => (result.ok ? null : result.reason),
      (err: unknown) => (err instanceof Error ? err.message : String(err))
    )
    if (reason !== null) toast(`Could not send it now: ${reason}`)
  })
  // The queued row's "Send now", for a message just queued: it waits for the
  // hub's copy (steer reads the hub's queue). One the agent can't take now stays
  // queued, and says why; a failed delivery says so on its row.
  const sendQueuedIntoTurn = useStableCallback(
    async (queued: { id: string; delivered: Promise<void> }): Promise<void> => {
      if (!capabilities.steerQueued) {
        toast("Queued: this agent can't take a message mid-turn.")
        return
      }
      if (!steerAvailable) {
        toast("Queued: the agent is waiting for your answer, so it can't take a message now.")
        return
      }
      const delivered = await queued.delivered.then(
        () => true,
        () => false
      )
      if (delivered) await steerQueued(queued.id)
    }
  )
  /** `now` (Cmd+Shift+Enter mid-turn): into the running turn once the hub has it. */
  const queueDraft = useStableCallback(
    async (send: string, original: string, content?: UserContentBlock[], now = false) => {
      const version = draftVersion.current
      const push = content
        ? () => pushQueue(send, original, content)
        : () => pushQueue(send, original)
      try {
        const queued = await push()
        if (draftVersion.current === version) clearDraft()
        if (now) void sendQueuedIntoTurn(queued)
      } catch (err) {
        toast(queueFailureMessage(err))
      }
    }
  )
  const retryQueuedSubmission = useStableCallback(async (id: string) => {
    const entry = pendingQueuedMessages.find((item) => item.id === id)
    const version = draftVersion.current
    const same =
      entry?.expectedMode === mode &&
      entry?.original === draft.trim() &&
      JSON.stringify(userMessageAttachments(entry.content)) === JSON.stringify(attachments)
    if (!retryPendingQueue) return
    try {
      await retryPendingQueue(id)
      if (same) {
        if (draftVersion.current === version) clearDraft()
      }
    } catch {
      /* The pending row retains the exact text/files and error. */
    }
  })

  // The tab's draft survives remounts and reloads (`restoreComposerState`).
  const persistence = useChatDraftPersistence({
    tabId,
    mode,
    enabled: capabilities.restoreComposerState,
    text: draft,
    attachments,
    paused: browsingHistory
  })
  const recoverLegacyDraft = useStableCallback(() => {
    const recovered = persistence.recoverLegacy({ text: draft, attachments })
    if (!recovered) {
      toast.error('Draft no longer available on this device.')
      return
    }
    setHistoryNav(HISTORY_IDLE)
    setDraft(recovered.text)
    setAttachments(recovered.attachments)
    setCursorPos(recovered.text.length)
    textareaRef.current?.focus()
  })
  const recoverDraftConflict = useStableCallback(() => {
    const recovered = persistence.recoverConflict({ text: draft, attachments })
    if (!recovered) {
      toast.error('Could not save the recovered draft on this device.')
      return
    }
    setHistoryNav(HISTORY_IDLE)
    setDraft(recovered.text)
    setAttachments(recovered.attachments)
    setCursorPos(recovered.text.length)
    textareaRef.current?.focus()
  })
  const dismissDraftConflict = useStableCallback(() => {
    if (!persistence.dismissConflict({ text: draft, attachments }))
      toast.error('Could not save the current draft on this device.')
  })
  // Restore once, as soon as the saved draft is known — adjusted during render,
  // so the first painted frame already shows it.
  const [restored, setRestored] = useState(false)
  if (!restored && persistence.loaded) {
    const saved = capabilities.restoreComposerState && !touched ? persistence.saved : null
    setRestored(true)
    if (saved) {
      setDraftState(saved.text)
      setAttachmentsState(saved.attachments)
      setCursorPos(saved.text.length)
    }
  }
  // Snapshot of the last message this composer sent straight to the wire: its
  // raw input + attachments, and the content that went out. Stop/Esc restores
  // the chips + clean text (no inline image markdown, no expanded template)
  // from it — but only when the popped message IS that one (same content): the
  // hub may have sent a queued message, a retry, or another device's since.
  // Queued submits don't set it.
  const lastSentRef = useRef<SentSnapshot | null>(null)

  // Auto-focus composer when this task tab becomes active (mount-while-active
  // or inactive→active transition). Tab content stays mounted with display:none
  // when inactive, so a mount-only autoFocus would miss tab switches.
  // Not where the panes keep off focus until asked (SuperSlay, pane-auto-focus).
  const paneAutoFocus = usePaneAutoFocus()
  const mayAutoFocus = useEffectEvent(() => paneAutoFocus)
  useEffect(() => {
    if (isActive && mayAutoFocus()) textareaRef.current?.focus()
  }, [isActive])

  // Project-metadata facade for the autocomplete sources. tRPC client is a stable
  // context singleton, so this object identity is fixed across renders.
  const listApi = useMemo<ChatListApi>(
    () => ({
      listSkills: (cwd) => trpcClient.chat.listSkills.query({ cwd, taskId, tabId }),
      listCommands: (cwd, opts) =>
        trpcClient.chat.listCommands.query({ cwd, taskId, tabId, ...opts }),
      listAgents: (cwd) => trpcClient.chat.listAgents.query({ cwd, taskId, tabId }),
      listFiles: (cwd, query, limit) =>
        trpcClient.chat.listFiles.query({ cwd, taskId, tabId, query, limit })
    }),
    [trpcClient, taskId, tabId]
  )

  // Send a prompt the way the composer does: behind a running turn it waits in
  // the queue (FIFO, survives reload), otherwise it goes now. Commands that send
  // a prompt (custom commands, /init, /review) use this — they used to skip the
  // queue and could land in the middle of a turn.
  const submitPrompt = useStableCallback(async (toSend: string, original: string) => {
    if (inFlight || queuedMessages.length > 0 || pendingQueuedMessages.length > 0) {
      await pushQueue(toSend, original)
      return
    }
    await sendMessage(toSend)
  })

  // The CLI's own commands — only where the provider runs slash commands itself.
  const cliList = capabilities.nativeSlashCommands ? cliCommands : null
  // TUI parity: right after a parked `/name ` the command's argument hint shows
  // as ghost text (an app builtin's own, else the CLI's `initialize` reply).
  const builtinsOpts = useMemo(
    () => ({
      cliCommandNames: new Set(cliCommandItems(cliList).map((c) => c.name)),
      capabilities,
      // `/effort`'s description, hint and toast: the levels handleSend checks against.
      effortLevels: models.effortChoices(chatModel)
    }),
    [cliList, capabilities, models, chatModel]
  )
  const parked = /^\/(\S+) $/.exec(draft)
  const argumentHint =
    parked && cursorPos === draft.length
      ? builtinArgumentHint(availableBuiltins(builtinsOpts), parked[1]) ||
        cliList?.details?.[parked[1]]?.argumentHint ||
        null
      : null
  // One memo per source: a source keeps its identity — and so its fetched items
  // (useAutocomplete fetches per source) — while only another source's inputs
  // change, e.g. when the models or the CLI snapshot land.
  const filesSource = useMemo(() => createFilesSource(listApi), [listApi])
  // `@` also offers tasks, projects and views (the app's `RefSuggestContext`), above
  // the files. Read at filter time, so the source keeps its identity.
  const refSuggester = useRefSuggester()
  const suggestRefs = useStableCallback((query: string, limit: number) =>
    refSuggester ? refSuggester(query, limit) : []
  )
  const refsSource = useMemo(() => createRefsSource(() => suggestRefs), [suggestRefs])
  const nativeSlashCommands = capabilities.nativeSlashCommands
  const commandsSource = useMemo(
    () =>
      // A CLI that runs slash commands expands custom-command templates itself:
      // send the typed `/name args`. Otherwise expand them here.
      nativeSlashCommands
        ? createCliCustomCommandsSource(listApi, cliList)
        : createCommandsSource((text) => submitPrompt(text, text).then(() => true), listApi),
    [nativeSlashCommands, listApi, cliList, submitPrompt]
  )
  const agentsSource = useMemo(() => createAgentsSource(listApi), [listApi])
  const builtinsSource = useMemo(() => createBuiltinsSource(builtinsOpts), [builtinsOpts])
  const skillsSource = useMemo(() => createSkillsSource(listApi), [listApi])
  const cliCommandsSource = useMemo(() => createCliCommandsSource(cliList), [cliList])
  const sources = useMemo(
    () =>
      [
        refsSource,
        filesSource,
        commandsSource,
        agentsSource,
        builtinsSource,
        skillsSource,
        cliCommandsSource
      ] as AutocompleteSource[],
    [
      refsSource,
      filesSource,
      commandsSource,
      agentsSource,
      builtinsSource,
      skillsSource,
      cliCommandsSource
    ]
  )

  const autocomplete = useAutocomplete({
    // A hidden tab's composer loads its menus when the tab is first shown.
    enabled: isActive,
    sources,
    draft,
    setDraft,
    cursorPos,
    fetchCtx: { cwd },
    context: { taskId, tabId },
    acceptCtx: {
      session: { tabId, taskId, mode, cwd, providerFlagsOverride: providerFlagsOverride ?? null },
      chat: chatApi,
      navigate,
      toast: (msg) => toast(msg),
      submit: (text) => submitPrompt(text, text)
    },
    enterPolicy: capabilities.nativeSlashCommands ? 'native-commands' : 'accept-selected',
    submit: submitFromMenu,
    // A recalled `/command` prompt must not reopen the menu and steal ↑/↓.
    suppressed: browsingHistory
  })

  // Autosize textarea. Height follows scrollHeight up to 240px; no artificial min —
  // an empty draft renders as a single-line input.
  // Width changes re-wrap the text (and the placeholder), so re-measure on resize too —
  // else a height measured in a narrow pane sticks after the pane widens.
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const fit = (): void => {
      el.style.height = '0px'
      el.style.height = `${Math.min(el.scrollHeight, 240)}px`
    }
    fit()
    // Absent only in jsdom, where nothing has a width anyway.
    if (typeof ResizeObserver === 'undefined') return
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [draft])

  // `textOverride`: a command the `/` menu resolved on Enter (sent instead of the draft).
  // `now` (Cmd+Shift+Enter): mid-turn, straight into the running turn — queued,
  // then taken by the agent after its current step — not after the queue.
  // `settled`: the files just finished attaching (`attachmentsSettled`) — this
  // render's `attaching` is still the old `true`.
  const handleSend = useCallback(
    async (
      textOverride?: string,
      { now = false, settled = false }: { now?: boolean; settled?: boolean } = {}
    ) => {
      const text = (textOverride ?? draftSnapshot.current.text).trim()
      const attachments = draftSnapshot.current.attachments
      // Every press settles a waiting send: it goes now, or waits again just below.
      setWaitingSend(null)
      if (sessionEnded) return
      // Covers the button, Enter, queueing and `/` picks: the send waits for the
      // files (checked before "empty": a file alone is a message once it is in).
      if (attaching && !settled) {
        setWaitingSend({ ...(textOverride !== undefined ? { text: textOverride } : {}), now })
        return
      }
      if (!text && attachments.length === 0) return
      setHistoryNav(HISTORY_IDLE)
      if (text) recordHistory(text)

      // Builtin `/effort <level>` — write enum to provider_config; setEffort
      // handler kill+respawns. Mirrors the AgentEffortPill path; both UIs go
      // through the same canonical field, no flag-string mutation.
      const effortMatch = /^\/effort\s+(\S+)\s*$/.exec(text)
      if (effortMatch) {
        const effort = models.effortCommand(chatModel, effortMatch[1])
        if (!effort.ok) {
          toast(effort.message)
          return
        }
        setDraft('')
        await handleEffortChange(effort.level)
        toast(`Effort set to ${effort.level}`)
        return
      }

      // Builtin `/model <id>` — where the CLI runs slash commands itself, its own
      // /model would switch only the running process (the pill and the next
      // respawn's --model would not follow). Route through the model pill's path.
      const modelMatch = capabilities.nativeSlashCommands ? /^\/model\s+(\S+)\s*$/.exec(text) : null
      if (modelMatch) {
        const id = modelMatch[1]
        if (!isValidModelForMode(mode, id)) {
          toast(
            `Unknown model "${id}". Use: ${modelsForMode(mode)
              .map((m) => m.id)
              .join(', ')}`
          )
          return
        }
        setDraft('')
        await handleModelChange(id)
        toast(`Model set to ${modelLabelForMode(mode, id)}`)
        return
      }

      // Builtin `/btw <question>` — a side question: answered aside from the
      // conversation, so it is neither sent nor queued, and a running turn stays.
      // Attached files stay in the composer (the question carries text only).
      const btwMatch = onSideQuestion ? /^\/btw(?:\s+([\s\S]*))?$/.exec(text) : null
      if (btwMatch && onSideQuestion) {
        const question = (btwMatch[1] ?? '').trim()
        if (!question) {
          toast('Type a question after /btw')
          return
        }
        setDraft('')
        onSideQuestion(question)
        return
      }

      // Allow sources (e.g. commands) to transform `/cmdname args` into expanded template.
      const transform = autocomplete.transformSubmit(text)
      let toSend = transform?.send ?? text

      if (capabilities.attachments === 'blocks') {
        // Files travel as references (the server reads them at write time). The
        // typed text goes LAST: Claude Code reads the last text block as the
        // input, so a `/command` there still runs with the files attached.
        const files = attachments
        if (files.length > 0) {
          let used = attachmentsUsedBytes
          for (const q of queuedMessages) {
            for (const a of userMessageAttachments(q.content ?? []))
              used += attachmentEncodedBytes(a)
          }
          const overBudget = conversationBudgetError(used, files)
          if (overBudget) {
            toast(overBudget)
            return
          }
        }
        const content: UserContentBlock[] = [
          ...files.map((attachment) => ({ type: 'attachment' as const, attachment })),
          ...(toSend ? [{ type: 'text' as const, text: toSend }] : [])
        ]
        // Clear BEFORE anything is awaited: the draft is saved per tab, and a
        // save in between would bring the sent text back.
        if (inFlight || queuedMessages.length > 0 || pendingQueuedMessages.length > 0) {
          await queueDraft(toSend, text, files.length > 0 ? content : undefined, now && inFlight)
          return
        }
        setDraft('')
        setAttachments([])
        void scrollToBottom()
        const input = files.length > 0 ? content : toSend
        lastSentRef.current = { text, attachments: [...files], content: sentContent(input) }
        await sendMessage(input)
        void bumpUsageRef.current(text)
        return
      }

      // Materialize image attachments to abs filesystem paths and prepend to message.
      if (attachments.length > 0) {
        const resolved = await Promise.all(
          attachments.map(async (a) => {
            const p = await getArtifactFilePath(a.artifactId)
            return { ref: a, path: p }
          })
        )
        const missing = resolved.filter((r) => r.path === null)
        if (missing.length > 0) {
          toast(
            `${missing.length} image${missing.length === 1 ? '' : 's'} no longer available — skipping`
          )
        }
        const imageRefs = resolved
          .filter((r): r is { ref: ChatAttachment; path: string } => r.path !== null)
          .map((r) => `![${r.ref.name}](${r.path})`)
          .join('\n')
        // Join only what is there: no attachment left means just the text (it
        // used to start with a blank line).
        toSend = [imageRefs, toSend].filter(Boolean).join('\n\n')
      }

      // Capture raw input + attachments BEFORE clearing — used by Stop/Esc to
      // restore them if the turn is popped. Skip when queueing: lastSentRef must
      // remain aligned with the in-flight turn, not the queued one.
      const snapshot: SentSnapshot = {
        text,
        attachments: [...attachments],
        content: sentContent(toSend)
      }
      if (inFlight || queuedMessages.length > 0 || pendingQueuedMessages.length > 0) {
        await queueDraft(toSend, text, undefined, now && inFlight)
        return
      }
      setDraft('')
      setAttachments([])
      void scrollToBottom()
      if (!toSend) return
      // Queue when a turn is in flight OR a queue already exists (preserve FIFO
      // even after reload — the renderer's `inFlight` mirror could be `false`
      // while persisted queue items still need to flush in order). Backend
      // drainer pops on session→idle.
      lastSentRef.current = snapshot
      await sendMessage(toSend)
      // Bump usage from the ORIGINAL `text` — slash tokens may not survive template
      // expansion. Only fires after sendMessage resolves (closest signal we have to
      // a successful send; sendMessage doesn't throw on failure). Read fn via ref
      // so we don't add `autocomplete` to deps — its returned object is a fresh
      // ref each render and would over-fire dependent effects.
      void bumpUsageRef.current(text)
    },
    [
      getArtifactFilePath,
      inFlight,
      sessionEnded,
      sendMessage,
      autocomplete,
      scrollToBottom,
      handleEffortChange,
      models,
      chatModel,
      handleModelChange,
      capabilities.nativeSlashCommands,
      capabilities.attachments,
      attachmentsUsedBytes,
      queuedMessages,
      pendingQueuedMessages,
      queueDraft,
      mode,
      recordHistory,
      setDraft,
      setAttachments,
      onSideQuestion,
      attaching
    ]
  )

  // Wire the forward-declared bumpUsageRef now that autocomplete is in scope.
  // `autocomplete` is a fresh object every render (useAutocomplete returns
  // an object literal); reading via ref keeps the backend drain callback
  // stable so onDrained subscribers don't churn. Written in an insertion effect
  // (not during render) — every reader (drain events, post-send bump) runs
  // after commit, so it always sees this commit's function.
  const bumpUsageFromMessage = autocomplete.bumpUsageFromMessage
  useInsertionEffect(() => {
    draftSnapshot.current = { text: draft, attachments }
    bumpUsageRef.current = bumpUsageFromMessage
    submitRef.current = (text) => {
      void handleSend(text)
    }
  })

  // The last file is in (`useChatAttachments` → `onSettled`, right after
  // `onAdded`): a waiting send goes out. `setAttachments` already wrote the
  // files to `draftSnapshot`, which `handleSend` reads.
  const attachmentsSettled = useStableCallback(() => {
    if (!waitingSend) return
    void handleSend(waitingSend.text, { now: waitingSend.now, settled: true })
  })

  const cancelWaitingSend = useStableCallback(() => setWaitingSend(null))
  // A file failed while a send waited: hold the message — it would go out
  // without a file the user meant to send.
  const attachFailed = useStableCallback(() => {
    if (!waitingSend) return
    setWaitingSend(null)
    toast('Not sent: a file could not be attached. Send again to go without it.')
  })

  // Stop button + Esc shared path. Clears the queue (intentional: queued msgs
  // are abandoned alongside the in-flight turn — the main side wipes
  // chat_queue inside chat:abortAndPop too, this client-side clear is a
  // belt-and-suspenders for instant UI feedback before the broadcast lands).
  // Aborts the turn on the main side and — if no progress had arrived —
  // restores the popped message (text + attachments) to the composer for
  // editing. Skips restore when the user has already started typing again
  // (draft non-empty). The result carries the popped message whole (`id`,
  // `content` with its attachment blocks), not only its text.
  //
  // Stop shows at once (TUI parity): the turn reads as stopping from the press
  // until it closes (`turnId` moves on) — the round trip to the agent can take
  // seconds on a busy machine. Presses while the request runs send nothing more;
  // one after it settled, with the turn still open, asks again.
  const [stopTurnId, setStopTurnId] = useState<number | null>(null)
  const stopRequestRef = useRef(false)
  const stopping = inFlight && stopTurnId === turnId
  const handleStop = useCallback(async () => {
    if (stopRequestRef.current) return
    stopRequestRef.current = true
    setStopTurnId(turnId)
    void clearQueue()
    const result = await abortAndPop().then(
      (r) => {
        stopRequestRef.current = false
        return r
      },
      (err: unknown) => {
        stopRequestRef.current = false
        setStopTurnId(null)
        throw err
      }
    )
    if (!result.popped) return
    if (draft.trim() !== '') return
    // The popped message is what comes back — the one Stop withdrew, which may
    // not be the one sent from here (a queued message the hub sent next, a
    // retry, a timeline button, another device). The local snapshot stands in
    // only when it IS that message: it keeps the raw input. Spent either way.
    const snap = lastSentRef.current
    lastSentRef.current = null
    const content = result.content ?? (result.text ? sentContent(result.text) : [])
    const restore =
      snap && sameMessage(snap.content, content)
        ? snap
        : {
            text: result.text ?? userMessageText(content),
            attachments: userMessageAttachments(content)
          }
    if (restore.text) setDraft(restore.text)
    // Files already in the composer stay; the message's join them.
    if (restore.attachments.length > 0)
      setAttachments((prev) => [
        ...prev,
        ...restore.attachments.filter((file) => !prev.some((p) => p.artifactId === file.artifactId))
      ])
    textareaRef.current?.focus()
  }, [abortAndPop, draft, clearQueue, setDraft, setAttachments, turnId])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Ctrl+R (physical Ctrl, also on macOS) searches the prompt history.
      // Windows/Linux: the app's reload-browser shortcut (mod+r) takes Ctrl+R first.
      if (
        capabilities.promptHistory &&
        e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'r'
      ) {
        e.preventDefault()
        setHistorySearchOpen(true)
        return
      }
      if (autocomplete.handleKeyDown(e)) return
      if (
        capabilities.promptHistory &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
        !e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const el = e.currentTarget
        const step = historyStep({
          nav: historyNav,
          key: e.key === 'ArrowUp' ? 'up' : 'down',
          draft,
          caretAtStart: el.selectionStart === 0 && el.selectionEnd === 0,
          entries: historyEntries
        })
        if (step) {
          e.preventDefault()
          if (!browsingHistory) historyStashFiles.current = attachments
          const files = historyStepAttachments({
            leaving: browsingHistory ? historyEntries[historyNav.index] : null,
            arriving: step.nav.index >= 0 ? step.draft : null,
            current: attachments,
            stash: historyStashFiles.current,
            attachmentsOf: historyAttachmentsOf
          })
          setHistoryNav(step.nav)
          setDraft(step.draft)
          if (files !== attachments) setAttachments(files)
          setCursorPos(step.draft.length)
          return
        }
      }
      // Cmd+Shift+Enter (Ctrl+Shift+Enter): send now — into a running turn too.
      if (e.key === 'Enter' && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey) {
        e.preventDefault()
        void handleSend(undefined, { now: true })
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        void handleSend()
      }
    },
    [
      handleSend,
      autocomplete,
      capabilities.promptHistory,
      historyNav,
      draft,
      historyEntries,
      setDraft,
      browsingHistory,
      attachments,
      historyAttachmentsOf,
      setAttachments
    ]
  )

  // A command run from elsewhere (the palette's Compact): sent — or queued behind
  // a running turn — without touching the draft the user is writing.
  const sendCommand = useStableCallback(async (text: string): Promise<void> => {
    if (sessionEnded) return
    void scrollToBottom()
    if (inFlight || queuedMessages.length > 0 || pendingQueuedMessages.length > 0) {
      await pushQueue(text, text)
      return
    }
    lastSentRef.current = { text, attachments: [], content: sentContent(text) }
    await sendMessage(text)
  })

  // A suggestion badge's prompt: sent the way a submit sends it — behind a running
  // turn or a queue it waits in the queue, a custom `/command` expands, it lands in
  // the ↑ history — without touching the draft the user is writing.
  const sendSuggestion = useStableCallback(async (prompt: string): Promise<void> => {
    const text = prompt.trim()
    if (sessionEnded || !text) return
    recordHistory(text)
    const toSend = autocomplete.transformSubmit(text)?.send ?? text
    void scrollToBottom()
    if (inFlight || queuedMessages.length > 0 || pendingQueuedMessages.length > 0) {
      await pushQueue(toSend, text).catch((err: unknown) => toast(queueFailureMessage(err)))
      return
    }
    lastSentRef.current = { text, attachments: [], content: sentContent(toSend) }
    await sendMessage(toSend)
    void bumpUsageRef.current(text)
  })

  // Editing a queued message: its files first, its text last (as a send).
  const saveQueued = useStableCallback(
    (id: string, text: string, files: ChatAttachment[]): Promise<boolean> =>
      updateQueue(id, text, text, [
        ...files.map((attachment) => ({ type: 'attachment' as const, attachment })),
        ...(text ? [{ type: 'text' as const, text }] : [])
      ])
  )
  // An edit whose message went out meanwhile: into the composer, never lost.
  const restoreQueuedEdit = useStableCallback((text: string, files: ChatAttachment[]) => {
    setDraft((prev) => (prev.trim() ? `${prev}\n\n${text}` : text))
    if (files.length > 0) setAttachments((prev) => [...prev, ...files])
  })
  // "Stop & send" = this one first, then stop the turn: the queue drains it next.
  const sendQueuedNow = useStableCallback(async (id: string): Promise<void> => {
    if (!interruptTurn) return
    await moveQueue(id, 0)
    await interruptTurn()
  })
  const queueApi = {
    editable: capabilities.editableQueue,
    withdrawSteered: capabilities.withdrawSteered,
    // Saved on this device, not confirmed by the hub yet: rows at the end of the list.
    pending: pendingQueuedMessages,
    onRetryPending: retryQueuedSubmission,
    ...(dismissPendingQueue ? { onDismissPending: dismissPendingQueue } : {}),
    ...(capabilities.steerQueued && steerAvailable
      ? { onSteer: (id: string) => void steerQueued(id) }
      : {}),
    onMove: moveQueue,
    onHold: holdQueue,
    onRelease: releaseQueue,
    onSave: saveQueued,
    onSaveGone: restoreQueuedEdit,
    ...(interruptTurn ? { onSendNow: (id: string) => void sendQueuedNow(id) } : {})
  }

  // Ctrl+R search → the picked prompt goes into the composer for editing (not sent).
  // A cleared draft's entry brings its files back too.
  const pickHistoryPrompt = useCallback(
    (text: string) => {
      setHistorySearchOpen(false)
      setHistoryNav(HISTORY_IDLE)
      setDraft(text)
      const files = historyAttachmentsOf(text)
      if (files) setAttachments(files)
      setCursorPos(text.length)
      textareaRef.current?.focus()
    },
    [setDraft, setAttachments, historyAttachmentsOf]
  )
  const closeHistorySearch = useCallback(() => {
    setHistorySearchOpen(false)
    textareaRef.current?.focus()
  }, [])

  return {
    draft,
    retryDraftSave: persistence.retry,
    legacyDraftAvailable: persistence.legacyAvailable,
    draftConflictAvailable: persistence.conflictAvailable,
    recoverDraftConflict,
    dismissDraftConflict,
    recoverLegacyDraft,
    setDraft,
    clearDraft,
    discardDraft,
    setCursorPos,
    attachments,
    setAttachments,
    queuedMessages,
    pendingQueuedMessages,
    retryQueuedSubmission,
    dismissQueuedSubmission: dismissPendingQueue,
    removeQueue,
    clearQueue,
    queueApi,
    autocomplete,
    handleSend,
    /** A send was pressed while a file was attaching; it goes out once they are in. */
    sendWaiting: waitingSend !== null,
    cancelWaitingSend,
    attachFailed,
    attachmentsSettled,
    handleStop,
    stopping,
    sendCommand,
    sendSuggestion,
    onKeyDown,
    textareaRef,
    argumentHint,
    historySearch: {
      open: historySearchOpen,
      entries: historyEntries,
      pick: pickHistoryPrompt,
      close: closeHistorySearch
    }
  }
}
