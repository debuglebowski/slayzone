import { useRef, type ReactNode, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { ArrowUp, Square, Filter, Paperclip, Loader2, Eraser } from 'lucide-react'
import { ChatDisplayOptions } from './ChatDisplayOptions'
import {
  cn,
  AgentModelPill,
  AgentEffortPill,
  AgentCollaborationPill,
  Popover,
  PopoverTrigger,
  PopoverContent,
  type AppearanceSettings,
  IconTip
} from '@slayzone/ui'
import {
  chatCapabilitiesForMode,
  chatProviderForMode,
  modeSupportsCollaboration,
  modeSupportsFastMode
} from '@slayzone/terminal-contracts'
import type {
  ChatAttachment,
  ChatModelsView,
  QueuedChatMessage
} from '@slayzone/terminal-contracts'
import type { UsageSummary } from '@slayzone/terminal/client'
import type { UseChatAttachmentsResult } from './attachments/useChatAttachments'
import { AttachmentChip } from './attachments/AttachmentChip'
import { ChatQueueList, type ChatQueueListProps } from './ChatQueueList'
import { AutocompleteMenu } from './autocomplete/AutocompleteMenu'
import { ContextMeter } from './ContextMeter'
import { PromptHistorySearch } from './PromptHistorySearch'
import type { useAutocomplete } from './autocomplete/useAutocomplete'
import type { useChatMode } from './useChatMode'
import type { useChatModel } from './useChatModel'
import type { useChatEffort } from './useChatEffort'
import type { useChatCollaboration } from './useChatCollaboration'
import type { useChatFastMode } from './useChatFastMode'
import type { useChatDefaults } from './useChatDefaults'
import { ChatPermissionMode } from './ChatPermissionMode'
import type { PromptKeyHandler } from './prompts/prompt-keys'
import {
  answerPlaceholder,
  QuestionComposerBlock,
  useQuestionComposer
} from './prompts/QuestionComposer'

type ModeApi = ReturnType<typeof useChatMode>
type ModelApi = ReturnType<typeof useChatModel>
type EffortApi = ReturnType<typeof useChatEffort>
type CollaborationApi = ReturnType<typeof useChatCollaboration>
type FastModeApi = ReturnType<typeof useChatFastMode>

export interface ChatComposerProps {
  backgroundJobs?: ReactNode
  /** Footer controls of the conversation (pinned messages), before the context meter. */
  footerTools?: ReactNode
  /** Banners above the input (draft recovery); rendered inside the composer column. */
  notices?: ReactNode
  /** The panel's prompt keys: a question answered in the composer registers its keys here. */
  promptKeysRef?: RefObject<PromptKeyHandler | null>
  /** A question that arrives takes focus (the active tab). */
  autoFocusPrompt?: boolean
  compact?: boolean
  hasPlanReview?: boolean
  appearance: AppearanceSettings
  finalOnly: boolean
  inFlight: boolean
  mode: string

  // Composer state + actions
  queuedMessages: QueuedChatMessage[]
  removeQueue: (id: string) => Promise<void>
  /** Edit / reorder / send-now for queued messages (see `ChatQueueList`). */
  queueApi: Omit<ChatQueueListProps, 'items' | 'onRemove'>
  attachments: ChatAttachment[]
  setAttachments: Dispatch<SetStateAction<ChatAttachment[]>>
  /** Picking, pasting and dropping files (see `useChatAttachments`). */
  attachmentsApi: UseChatAttachmentsResult
  autocomplete: ReturnType<typeof useAutocomplete>
  textareaRef: RefObject<HTMLTextAreaElement | null>
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  /** Ghost text after a parked `/name ` (the command's argument hint); null = none. */
  argumentHint?: string | null
  setCursorPos: Dispatch<SetStateAction<number>>
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  handleSend: () => void | Promise<void>
  /** A send was pressed while a file was attaching: it goes out once they are in. */
  sendWaiting?: boolean
  /** Take back the waiting send (the message stays in the composer). */
  cancelWaitingSend?: () => void
  handleStop: () => void | Promise<void>
  /** Stop was pressed and the turn has not closed yet: the button reads "Stopping…". */
  stopping?: boolean
  /** Ctrl+R prompt-history search state (see useChatComposer). */
  historySearch: {
    open: boolean
    entries: string[]
    pick: (text: string) => void
    close: () => void
  }
  /** Context size + session cost the provider reported; null → meter hidden. */
  usage: UsageSummary | null

  // Session lifecycle
  displaySessionEnded: boolean
  handleRestart: () => void | Promise<void>
  restarting: boolean
  handleReset: () => void | Promise<void>
  resetting: boolean

  // Mode / model / effort / collaboration / fast-mode pills
  chatMode: ModeApi['chatMode']
  handleModeChange: ModeApi['handleModeChange']
  autoCapability: ModeApi['autoCapability']
  /** The provider's default mode / model / effort (`useChatDefaults`). */
  chatDefaults?: ReturnType<typeof useChatDefaults>
  chatModel: ModelApi['chatModel']
  /** The models (and their effort levels) the provider offers (`useChatModels`). */
  models: ChatModelsView
  handleModelChange: ModelApi['handleModelChange']
  modelChanging: ModelApi['modelChanging']
  /** The effort that runs: the chosen one, else the CLI's own (ChatPanel). */
  chatEffort: string
  handleEffortChange: EffortApi['handleEffortChange']
  effortChanging: EffortApi['effortChanging']
  chatCollaboration: CollaborationApi['chatCollaboration']
  handleCollaborationChange: CollaborationApi['handleCollaborationChange']
  collaborationChanging: CollaborationApi['collaborationChanging']
  chatFastMode: FastModeApi['chatFastMode']
  handleFastModeChange: FastModeApi['handleFastModeChange']
  fastModeChanging: FastModeApi['fastModeChanging']
}

/**
 * The composer surface: queued "Up next" list, attachment pills, the autosizing
 * textarea with Stop/Send button, the mode/model/effort/collaboration pill
 * footer, the Display-options popover, and the Reset button.
 *
 * Purely presentational — all state + handlers are threaded in from ChatPanel.
 */
export function ChatComposer({
  backgroundJobs,
  footerTools,
  notices,
  promptKeysRef,
  autoFocusPrompt = false,
  compact = false,
  hasPlanReview = false,
  appearance,
  finalOnly,
  inFlight,
  mode,
  queuedMessages,
  removeQueue,
  queueApi,
  attachments,
  setAttachments,
  attachmentsApi,
  autocomplete,
  textareaRef,
  draft,
  setDraft,
  argumentHint = null,
  setCursorPos,
  onKeyDown,
  handleSend,
  sendWaiting = false,
  cancelWaitingSend,
  handleStop,
  stopping = false,
  historySearch,
  usage,
  displaySessionEnded,
  handleRestart,
  restarting,
  handleReset,
  resetting,
  chatMode,
  handleModeChange,
  autoCapability,
  chatDefaults,
  chatModel,
  models,
  handleModelChange,
  modelChanging,
  chatEffort,
  handleEffortChange,
  effortChanging,
  chatCollaboration,
  handleCollaborationChange,
  collaborationChanging,
  chatFastMode,
  handleFastModeChange,
  fastModeChanging
}: ChatComposerProps) {
  // Structured providers share the picker; accepted kinds come from capabilities.
  const canPickFiles = chatCapabilitiesForMode(mode).attachments === 'blocks'
  // Mid-turn the setting pills lock unless the provider applies them live.
  const settingsLocked = inFlight && !chatCapabilitiesForMode(mode).liveSettingsMidTurn
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attaching = attachmentsApi.pending.length > 0
  // An AskUserQuestion is answered right here: its questions sit on top, the
  // answer field replaces the input, and nothing else can change meanwhile.
  const answerFieldRef = useRef<HTMLTextAreaElement>(null)
  const questionBlockRef = useRef<HTMLDivElement>(null)
  const question = useQuestionComposer({
    fieldRef: answerFieldRef,
    blockRef: questionBlockRef,
    keysRef: promptKeysRef,
    autoFocus: autoFocusPrompt,
    restoreFocus: () => textareaRef.current?.focus()
  })
  const asking = question !== null
  return (
    <div className={`bg-background pb-1 ${hasPlanReview ? 'pt-0' : 'pt-6'}`}>
      <div data-testid="chat-composer-column" className="mx-auto w-full max-w-[60rem]">
        {backgroundJobs}
        {notices}
        <ChatQueueList items={queuedMessages} onRemove={removeQueue} {...queueApi} />
        {(attachments.length > 0 || attaching) && (
          <div className="flex flex-wrap gap-1.5 mb-1.5 px-1">
            {attachments.map((a, i) => (
              <AttachmentChip
                key={`${a.artifactId}-${i}`}
                attachment={a}
                onRemove={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
              />
            ))}
            {attachmentsApi.pending.map((p) => (
              <span
                key={p.key}
                className="inline-flex items-center gap-1 rounded-md border border-dashed border-border/60 px-1.5 py-0.5 text-2xs text-muted-foreground/70"
              >
                <Loader2 className="size-3 animate-spin" />
                Attaching {p.name}…
              </span>
            ))}
            {sendWaiting && (
              <span
                data-testid="chat-send-waiting-note"
                className="inline-flex items-center gap-1 px-1 py-0.5 text-2xs text-muted-foreground"
              >
                Sends once attached ·
                <button
                  type="button"
                  onClick={() => cancelWaitingSend?.()}
                  className="underline hover:text-foreground"
                >
                  Cancel
                </button>
              </span>
            )}
          </div>
        )}
        <div
          data-testid="chat-composer-box"
          data-asking={asking ? 'true' : undefined}
          className={cn(
            'relative rounded-2xl bg-muted/40 ring-1 ring-border/60 transition-shadow',
            asking && 'shadow-[inset_0_2px_0_var(--color-info)]',
            displaySessionEnded && 'opacity-50 pointer-events-none'
          )}
          onPaste={asking ? undefined : attachmentsApi.onPaste}
        >
          {question && <QuestionComposerBlock api={question} blockRef={questionBlockRef} />}
          <div className="flex items-center gap-2 px-3 py-1.5">
            {!asking && historySearch.open && (
              <PromptHistorySearch
                entries={historySearch.entries}
                onPick={historySearch.pick}
                onClose={historySearch.close}
              />
            )}
            {!asking && autocomplete.show && autocomplete.active && (
              <AutocompleteMenu
                active={autocomplete.active}
                selectedIndex={autocomplete.selectedIndex}
                onSelect={(i) => {
                  autocomplete.accept(i)
                  textareaRef.current?.focus()
                }}
                onHover={autocomplete.setSelectedIndex}
              />
            )}
            {canPickFiles && (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={displaySessionEnded || asking}
                  className="shrink-0 -ml-1 rounded-full p-1 text-muted-foreground enabled:hover:bg-muted/60 enabled:hover:text-foreground transition-colors disabled:opacity-50"
                  title={
                    asking
                      ? 'Answers are text only'
                      : chatCapabilitiesForMode(mode).attachmentKinds.length === 1
                        ? 'Attach images'
                        : 'Attach files (images, PDFs, text)'
                  }
                  aria-label="Attach files"
                >
                  <Paperclip className="size-4" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={
                    chatCapabilitiesForMode(mode).attachmentKinds.length === 1
                      ? 'image/*'
                      : undefined
                  }
                  multiple
                  hidden
                  data-testid="chat-attach-input"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    // Same file again later must fire `change` again.
                    e.target.value = ''
                    if (files.length > 0) void attachmentsApi.addFiles(files)
                  }}
                />
              </>
            )}
            {question && (
              <textarea
                ref={answerFieldRef}
                value={question.answers.typed[question.fieldQuestion] ?? ''}
                onChange={(e) => question.setTyped(e.target.value)}
                onKeyDown={question.onFieldKeyDown}
                placeholder={answerPlaceholder(question)}
                disabled={question.submitting}
                rows={1}
                className="field-sizing-content flex-1 min-w-0 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground/60 max-h-[240px] py-0.5 leading-normal"
              />
            )}
            <div className="relative flex-1 min-w-0 flex" hidden={asking}>
              {argumentHint && (
                <div
                  aria-hidden
                  data-testid="chat-argument-hint"
                  className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre text-sm py-0.5 leading-normal"
                >
                  <span className="invisible">{draft}</span>
                  <span className="text-muted-foreground/50">{argumentHint}</span>
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setCursorPos(e.target.selectionStart ?? e.target.value.length)
                }}
                onSelect={(e) => {
                  const el = e.currentTarget
                  setCursorPos(el.selectionStart ?? el.value.length)
                }}
                onKeyUp={(e) => {
                  const el = e.currentTarget
                  setCursorPos(el.selectionStart ?? el.value.length)
                }}
                onKeyDown={onKeyDown}
                placeholder={
                  displaySessionEnded
                    ? 'Session ended'
                    : `Ask ${chatProviderForMode(mode).agent} anything…`
                }
                disabled={displaySessionEnded}
                // A waiting send takes the message as it is when the files land.
                readOnly={sendWaiting}
                rows={1}
                className="flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground/60 max-h-[240px] py-0.5 leading-normal"
              />
            </div>
            {question ? (
              <button
                type="button"
                onClick={question.submit}
                disabled={!question.canSubmit || question.submitting}
                className={cn(
                  'shrink-0 size-8 rounded-full flex items-center justify-center transition-colors',
                  question.canSubmit && !question.submitting
                    ? 'bg-info text-info-contrast hover:bg-info/90'
                    : 'bg-muted text-muted-foreground cursor-not-allowed'
                )}
                title="Send answer (Enter)"
                aria-label="Send answer"
              >
                <ArrowUp className="size-4" />
              </button>
            ) : inFlight ? (
              <button
                onClick={() => {
                  void handleStop()
                }}
                disabled={displaySessionEnded}
                className="shrink-0 size-8 rounded-full flex items-center justify-center bg-destructive text-white hover:bg-destructive/90 transition-colors disabled:opacity-50"
                title={stopping ? 'Stopping…' : 'Stop generation (Esc)'}
                aria-label={stopping ? 'Stopping' : 'Stop generation'}
                aria-busy={stopping}
              >
                {stopping ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Square className="size-3.5 fill-current" />
                )}
              </button>
            ) : sendWaiting ? (
              <button
                onClick={() => cancelWaitingSend?.()}
                className="shrink-0 size-8 rounded-full flex items-center justify-center bg-primary/60 text-primary-foreground hover:bg-primary/50 transition-colors"
                title="Sends once the files are attached — click to cancel"
                aria-label="Cancel waiting send"
                aria-busy
                data-testid="chat-send-waiting"
              >
                <Loader2 className="size-4 animate-spin" />
              </button>
            ) : (
              <button
                onClick={() => {
                  void handleSend()
                }}
                disabled={
                  (!draft.trim() && attachments.length === 0 && !attaching) || displaySessionEnded
                }
                className={cn(
                  'shrink-0 size-8 rounded-full flex items-center justify-center transition-colors',
                  (draft.trim() || attachments.length > 0 || attaching) && !displaySessionEnded
                    ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                    : 'bg-muted text-muted-foreground cursor-not-allowed'
                )}
                title={attaching ? 'Send once the files are attached (Enter)' : 'Send (Enter)'}
                aria-label="Send"
              >
                <ArrowUp className="size-4" />
              </button>
            )}
          </div>
        </div>
        <div
          className={
            compact && !displaySessionEnded && !asking
              ? 'hidden'
              : 'flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 px-1 text-3xs text-muted-foreground/60 whitespace-nowrap [&>*]:shrink-0'
          }
        >
          {displaySessionEnded ? (
            <button
              type="button"
              onClick={() => {
                void handleRestart()
              }}
              disabled={restarting}
              className="text-destructive hover:underline disabled:opacity-50"
              title="Restart the chat session (preserves history)"
            >
              {restarting ? 'Restarting…' : 'Session ended, click to restart'}
            </button>
          ) : (
            <>
              <ChatPermissionMode
                mode={mode}
                chatMode={chatMode}
                inFlight={inFlight}
                disabled={asking}
                onChange={handleModeChange}
                autoCapability={autoCapability}
                defaultMode={chatDefaults?.defaultMode}
                onSetDefault={chatDefaults?.setDefaultMode}
              />
              {/* Null until hydrated; '' = the provider's default (Codex before it listed models). */}
              {chatModel !== null && (
                <AgentModelPill
                  model={chatModel}
                  models={models.models}
                  emptyLabel="Default"
                  emptyHint={`${chatProviderForMode(mode).product} lists its models once it has started.`}
                  onChange={(next) => {
                    void handleModelChange(next)
                  }}
                  disabled={modelChanging || settingsLocked || asking}
                  variant="text"
                  defaultModel={chatDefaults?.defaultModel}
                  onSetDefault={chatDefaults?.setDefaultModel}
                />
              )}
              {chatModel && models.supportsEffort(chatModel) && (
                <AgentEffortPill
                  effort={chatEffort}
                  {...(models.effortLevels(chatModel)
                    ? { levels: models.effortLevels(chatModel) }
                    : {})}
                  onChange={(next) => {
                    void handleEffortChange(next)
                  }}
                  disabled={effortChanging || fastModeChanging || settingsLocked || asking}
                  compact
                  variant="text"
                  showFastMode={modeSupportsFastMode(mode)}
                  fastMode={chatFastMode}
                  onFastModeChange={(next) => {
                    void handleFastModeChange(next)
                  }}
                  defaultEffort={chatDefaults?.defaultEffort}
                  onSetDefault={chatDefaults?.setDefaultEffort}
                />
              )}
              {modeSupportsCollaboration(mode) && (
                <AgentCollaborationPill
                  collaboration={chatCollaboration}
                  onChange={(next) => {
                    void handleCollaborationChange(next)
                  }}
                  disabled={collaborationChanging || settingsLocked || asking}
                  compact
                  variant="text"
                />
              )}
              {question && (
                <>
                  <span aria-hidden className="h-3 w-px bg-border" />
                  <button
                    type="button"
                    onClick={question.clarify}
                    disabled={question.submitting}
                    className="rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                    title={`Talk the questions through with ${chatProviderForMode(mode).agent}`}
                  >
                    Discuss
                  </button>
                  <button
                    type="button"
                    onClick={question.decline}
                    disabled={question.submitting}
                    className="rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                    title="Skip the questions (Esc)"
                  >
                    Skip
                  </button>
                  {inFlight && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleStop()
                      }}
                      disabled={stopping}
                      className="rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                      title="Stop generation: the question goes unanswered"
                      aria-label={stopping ? 'Stopping' : 'Stop generation'}
                    >
                      {stopping ? 'Stopping…' : 'Stop'}
                    </button>
                  )}
                </>
              )}
            </>
          )}
          <div className="flex-1" />
          {footerTools}
          <ContextMeter summary={usage} />
          <Popover>
            <IconTip label="Display options">
              <PopoverTrigger asChild>
                <button
                  className={cn(
                    'flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-colors',
                    finalOnly
                      ? 'bg-primary/15 text-foreground'
                      : 'hover:bg-muted/60 hover:text-foreground'
                  )}
                  aria-label="Display options"
                >
                  <Filter className="size-3" />
                </button>
              </PopoverTrigger>
            </IconTip>
            <PopoverContent
              align="end"
              className="w-[320px] max-w-[calc(100vw-2rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-2"
            >
              <ChatDisplayOptions appearance={appearance} />
            </PopoverContent>
          </Popover>
          <IconTip label="Reset chat (kill session and start fresh)">
            <button
              onClick={() => {
                void handleReset()
              }}
              disabled={resetting}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-muted/60 hover:text-foreground transition-colors disabled:opacity-50"
              aria-label="Reset chat"
            >
              <Eraser className={cn('size-3', resetting && 'animate-pulse')} />
            </button>
          </IconTip>
        </div>
      </div>
    </div>
  )
}
