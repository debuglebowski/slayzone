import { interruptedLabel, isAgentLauncherToolName } from '@slayzone/terminal/chat-presentation'
import { MessageDetails } from './MessageDetails'
import { useContext, useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import {
  CODEX_AGENT_TOOL_PREFIX,
  apiRetryReason,
  chatBlobJsonReplacer,
  formatRetrySpan,
  stripAnsi
} from '@slayzone/terminal-contracts'
import {
  toolDetailRef,
  useTextDetail,
  useToolDetail,
  type ChatToolDetailReader
} from '@slayzone/terminal/chat-tool-details'
import { useChatProvider, useChatView } from './ChatViewContext'
import { TimelineRowKeyContext, nestedRowKey, useRowUiState } from './row-ui-state'
import { useToolFocusRequest } from './tool-cards/tool-focus'
import {
  ChevronDown,
  ChevronRight,
  Brain,
  CircleCheck,
  CircleStop,
  CircleX,
  Loader2,
  RotateCw,
  FileText,
  Pencil,
  Search,
  CheckIcon,
  CheckSquare,
  ListChecks,
  HelpCircle,
  User,
  Bot
} from 'lucide-react'
import { cn, useNow, useAppearance, useStableCallback } from '@slayzone/ui'
import { ChatDiffView } from './diff-comments/ChatDiffView'
import { ChatMarkdown } from './links/ChatMarkdown'
import { renderCodexFileCitations } from './codex-file-citations'
import {
  parsePartialJson,
  streamKeyOf,
  useLiveBlock,
  type TimelineItem,
  type ToolInvocation
} from '@slayzone/terminal/client'
import { claudeEditResultToFileDiff } from './claude-patch-to-filediff'
import { readImageSource } from './tool-cards/read-image'
import { ChatImagePending, useChatImage } from './tool-cards/chat-images'
import { AttachmentHoverPreview } from './attachments/AttachmentHoverPreview'
import { ImageLightbox, ImageOpenButton } from './attachments/ImageLightbox'
import { FilesChangedRow } from './files-changed/FilesChangedRow'
import { WorkspaceChangesRow } from './files-changed/WorkspaceChangesRow'
import { HistoryGapRow } from './HistoryGapRow'
import {
  CHAT_CARD_INDENT,
  HoverTimestamp,
  LinkText,
  ToolShell,
  ToolInActivityContext,
  ToolDetailDisclosureContext,
  StatusIcon,
  shortenPath,
  type ToolProps
} from './tool-cards/card-shell'
import { questionsOf } from './prompts/question-options'
import { notesOf, PlanStatus, questionOutcome, usePromptFor } from './prompts/PromptStatus'
import { QuestionTag } from './prompts/QuestionComposer'
import { HighlightedText } from './HighlightedText'
import { CompactionRow } from './CompactionRow'
import { CommandOutputBlock } from './CommandOutputBlock'
import { HookOutputRow } from './HookOutputRow'
import { NoticeRow } from './NoticeRow'
import {
  BashCard,
  CodexAgentToolCard,
  CodexCommandCard,
  CodexFileChangeCard,
  McpToolCard,
  MultiEditCard,
  NotebookEditCard,
  WebFetchCard,
  WebSearchCard,
  WriteCard,
  parseMcpToolName
} from './tool-cards'
import { UserMessageStatus } from './UserMessageStatus'
import { UserMessageActions } from './UserMessageActions'
import { PinToggleButton } from './PinnedMessageControls'
import { ConversationBranchRow } from './ConversationBranchRow'
import { UserMessageContent } from './UserMessageAttachments'
import { AgentProblemCard } from './AgentProblemCard'
import { FinalPlanCard } from './FinalPlanCard'
import { TurnTriggerRow } from './TurnTriggerRow'

// --- Turn-scoped wrappers ---

/** User prompt — right-aligned card. */
export function UserMessage({ item }: { item: Extract<TimelineItem, { kind: 'user-text' }> }) {
  const appearance = useAppearance()
  const { threads } = useChatView()
  const returned = /\n\n\[Open thread\]\(#chat-thread:([a-zA-Z0-9-]+)\)$/.exec(item.text)
  const thread = returned && threads?.threads.find((thread) => thread.id === returned[1])
  const displayText = thread && returned ? item.text.slice(0, returned.index) : item.text
  return (
    <div
      className={cn(
        'group px-0 flex flex-col items-end',
        // Action row: 8px under the bubble, like the answer footer (py-2).
        appearance.chatCompactSpacing ? 'mb-0 pt-0.5' : 'mb-5 pt-2'
      )}
    >
      <UserMessageContent text={displayText} attachments={item.attachments}>
        {thread && (
          <button
            type="button"
            className="mt-2 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => threads?.open(thread)}
          >
            Open thread: {thread.title}
          </button>
        )}
      </UserMessageContent>
      <div className="mt-2 flex h-7 items-center gap-2">
        <HoverTimestamp
          timestamp={item.timestamp}
          relative
          className="text-xs text-muted-foreground"
        />
        <div className="flex items-center gap-1">
          <PinToggleButton item={item} reveal />
          <UserMessageActions item={item} />
        </div>
      </div>
    </div>
  )
}

/**
 * Assistant message — plain, left-aligned text. Right edge bounded by outer pr.
 * While it streams, its text is the live block (only this row re-renders per
 * delta; the markdown re-parse is deferred, so a long reply never blocks input).
 * The saved block then finalizes the same row: same element, same text.
 */
export function AssistantMessageBody({ item }: { item: Extract<TimelineItem, { kind: 'text' }> }) {
  const streaming = item.stream === 'open'
  const live = useLiveBlock(streaming ? streamKeyOf(item) : undefined)
  const { readTextDetail } = useChatView()
  const detail = useTextDetail(item, readTextDetail, true)
  const text = useDeferredValue(live?.text ?? detail.text)
  if (detail.loading) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Loading message…
      </p>
    )
  }
  if (detail.failed) {
    return (
      <button type="button" className="text-xs underline" onClick={detail.retry}>
        Retry loading message
      </button>
    )
  }
  return (
    <div className="min-w-0">
      <div
        data-chat-text
        data-streaming={streaming ? 'true' : undefined}
        className="text-sm leading-relaxed [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-3 [&_ul]:my-2 [&_ol]:my-2 [&_h1]:text-base [&_h1]:font-semibold [&_h1]:mt-4 [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:mt-3 [&_h3]:text-sm [&_h3]:font-medium [&_code]:font-mono [&_code]:text-[0.85em]"
      >
        <ChatMarkdown>{renderCodexFileCitations(text)}</ChatMarkdown>
        {streaming && <StreamCaret />}
      </div>
    </div>
  )
}

export function AssistantText({ item }: { item: Extract<TimelineItem, { kind: 'text' }> }) {
  const appearance = useAppearance()
  return (
    <div className={cn('px-0', appearance.chatCompactSpacing ? 'mb-4 py-0.5' : 'mb-8 py-2')}>
      <div className="group flex gap-3 items-start">
        <AssistantMessageBody item={item} />
        {/* The pin sits in its tooltip trigger span: centre that, not the button. */}
        <div className="flex self-center">
          <PinToggleButton item={item} reveal />
        </div>
        <HoverTimestamp timestamp={item.timestamp} />
      </div>
    </div>
  )
}

/** The "still writing" mark at the end of a streaming reply. */
function StreamCaret() {
  return (
    <span
      aria-hidden="true"
      className="inline-block w-1.5 h-3.5 align-text-bottom rounded-sm bg-foreground/50 animate-pulse"
    />
  )
}

// Unused but kept for reference if we later show user avatars.
export function _UserAvatar() {
  return (
    <div className="shrink-0 size-7 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
      <User className="size-3.5" />
    </div>
  )
}

// --- Ancillary blocks ---

/**
 * Thinking. While the block streams it shows at once with a timer (summarized
 * thinking text arrives late, in one burst); expanded, the text so far.
 */
export function ThinkingBlock({ item }: { item: Extract<TimelineItem, { kind: 'thinking' }> }) {
  const appearance = useAppearance()
  // Kept while scrolled away; "Collapse all" closes it.
  const [open, setOpen] = useRowUiState('thinking', false, false)
  const streaming = item.stream === 'open'
  const live = useLiveBlock(streaming ? streamKeyOf(item) : undefined)
  const { readTextDetail } = useChatView()
  const detail = useTextDetail(item, readTextDetail, open && appearance.chatShowThinking)
  const text = live?.text || detail.text
  const now = useNow(1000, { enabled: streaming })
  if (!appearance.chatShowThinking || (!streaming && !text && !item.textDetail)) return null
  return (
    <div
      data-chat-thinking
      data-streaming={streaming ? 'true' : undefined}
      className="px-4 pl-[4.25rem] py-0.5"
    >
      <button
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground/70 hover:text-foreground rounded px-1.5 py-0.5 hover:bg-muted/60"
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        <Brain className={cn('size-3', streaming && 'animate-pulse')} />
        <span className="italic">{streaming ? 'Thinking…' : 'Thinking'}</span>
        {streaming && (
          <span data-testid="thinking-elapsed" className="tabular-nums">
            {Math.max(0, Math.floor((now - item.timestamp) / 1000))}s
          </span>
        )}
      </button>
      {detail.loading && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading thinking…
        </p>
      )}
      {detail.failed && (
        <button type="button" className="text-xs underline" onClick={detail.retry}>
          Retry loading thinking
        </button>
      )}
      {open && text && (
        <pre className="mt-1 text-xs text-muted-foreground/80 whitespace-pre-wrap italic pl-5 border-l border-border/40 ml-1">
          <HighlightedText text={text} />
        </pre>
      )}
    </div>
  )
}

export function SystemInit({ item }: { item: Extract<TimelineItem, { kind: 'session-start' }> }) {
  return (
    <div className="px-4 py-3 flex items-center justify-center gap-2 text-2xs text-muted-foreground/60">
      <span className="font-mono">{item.model}</span>
      <span>·</span>
      <span>{item.tools.length} tools</span>
    </div>
  )
}

export function ResultFooter({ item }: { item: Extract<TimelineItem, { kind: 'result' }> }) {
  return (
    <div className="px-0 pb-2 flex flex-wrap items-center gap-3">
      <MessageDetails item={item} standalone />
    </div>
  )
}

/**
 * One API retry loop (the reducer folds its attempts into one row). Live — the
 * timeline's newest row while the turn runs — it counts down to the next
 * attempt; once anything follows, it is a quiet record of what was retried.
 */
export function ApiRetryBanner({ item }: { item: Extract<TimelineItem, { kind: 'api-retry' }> }) {
  const { timeline, inFlight } = useChatView()
  const live = Boolean(inFlight) && timeline[timeline.length - 1] === item
  const now = useNow(1000, { enabled: live })
  const reason = apiRetryReason(item.error, item.errorStatus)
  if (!live) {
    const span = item.timestamp - item.firstTimestamp
    return (
      <div
        data-testid="api-retry"
        data-live="false"
        className="mx-4 my-1 px-3 py-1 text-2xs text-muted-foreground flex items-center gap-2"
      >
        <RotateCw className="size-3 shrink-0" />
        <span>
          API request retried {item.attempt === 1 ? 'once' : `${item.attempt}×`}
          {span >= 1000 && ` over ${formatRetrySpan(span)}`} · {reason}
        </span>
      </div>
    )
  }
  const remaining = item.timestamp + item.delayMs - now
  return (
    <div
      data-testid="api-retry"
      data-live="true"
      role="status"
      className="mx-4 my-1 px-3 py-1.5 text-xs rounded-md border border-warning/40 bg-warning/10 text-warning-foreground flex items-center gap-2"
    >
      <Loader2 className="size-3 animate-spin shrink-0" />
      <span>
        Retrying API request · attempt {item.attempt}/{item.maxRetries} ·{' '}
        <span className="tabular-nums">
          {remaining >= 1000 ? `next in ${formatRetrySpan(remaining)}` : 'retrying now'}
        </span>{' '}
        · {reason}
      </span>
    </div>
  )
}

export function StderrBlock({ item }: { item: Extract<TimelineItem, { kind: 'stderr' }> }) {
  const inActivity = useContext(ToolInActivityContext)
  const { search } = useChatView()
  const text = stripAnsi(item.text)
  const matches =
    Boolean(search.query) &&
    (search.caseSensitive
      ? text.includes(search.query)
      : text.toLowerCase().includes(search.query.toLowerCase()))
  const [open, setOpen] = useRowUiState('diagnostics', false, false)
  const expanded = open || matches
  const id = useId()
  if (!text.trim()) return null
  return (
    <div className={cn(!inActivity && `${CHAT_CARD_INDENT} pr-0`, 'py-1')}>
      <div className="w-fit max-w-full rounded-md border border-border/50 bg-card/40 text-xs text-muted-foreground overflow-hidden">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/40"
        >
          <FileText className="size-3 shrink-0" />
          <span>Agent diagnostics</span>
          <ChevronRight className={cn('size-3 shrink-0', expanded && 'rotate-90')} />
        </button>
        <div id={id} hidden={!expanded}>
          {expanded && (
            <pre className="border-t border-border/40 px-3 py-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono">
              <HighlightedText text={text} />
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}

function TurnErrorBlock({ item }: { item: Extract<TimelineItem, { kind: 'turn-error' }> }) {
  return (
    <pre className="mx-4 my-1 px-3 py-1.5 text-xs rounded-md border border-destructive/40 bg-destructive/5 text-destructive whitespace-pre-wrap font-mono">
      <HighlightedText text={stripAnsi(item.text)} />
    </pre>
  )
}

export function InterruptedBlock({
  item
}: {
  item: Extract<TimelineItem, { kind: 'interrupted' }>
}) {
  const provider = useChatProvider()
  return (
    <div
      data-testid="chat-interrupted"
      data-reason={item.reason}
      className="flex items-start gap-2 py-2 text-sm leading-5 text-warning-foreground/70"
    >
      <CircleStop aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{interruptedLabel(item, provider.agent)}</span>
    </div>
  )
}

export function PlanBlock({ item }: { item: Extract<TimelineItem, { kind: 'plan' }> }) {
  const done = item.steps.filter((s) => s.status === 'completed').length
  return (
    <div className="mx-4 my-1 rounded-md border border-border/60 bg-muted/20">
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-2xs font-medium text-muted-foreground border-b border-border/40">
        <ListChecks className="size-3" />
        <span>Plan</span>
        <span className="ml-auto tabular-nums">
          {done}/{item.steps.length}
        </span>
      </div>
      {item.explanation ? (
        <div className="px-3 pt-2 text-2xs text-muted-foreground">{item.explanation}</div>
      ) : null}
      <ul className="p-3 text-xs grid gap-1.5">
        {item.steps.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            <span
              className={cn(
                'inline-block size-2 rounded-full shrink-0',
                s.status === 'completed' && 'bg-success',
                s.status === 'inProgress' && 'bg-warning',
                s.status === 'pending' && 'bg-muted-foreground/30'
              )}
            />
            <span
              className={cn(
                s.status === 'completed' && 'line-through text-muted-foreground',
                s.status === 'inProgress' && 'font-medium'
              )}
            >
              {s.step}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function UnknownBlock({ item }: { item: Extract<TimelineItem, { kind: 'unknown' }> }) {
  return (
    <div className="mx-4 my-1 px-3 py-1.5 text-2xs rounded-md border border-border/50 bg-muted/30 text-muted-foreground">
      <HelpCircle className="inline size-3 mr-1" />
      unsupported event ({item.reason})
    </div>
  )
}

const NO_CHILDREN: readonly number[] = []

export function SubAgentRow({ item }: { item: Extract<TimelineItem, { kind: 'sub-agent' }> }) {
  const { timeline, childIndex, history } = useChatView()
  const rowKey = useContext(TimelineRowKeyContext)
  const inFlight = item.phase === 'in-flight'
  const errored = item.phase === 'failed' || item.status === 'failed' || item.status === 'error'
  const seconds = item.durationMs != null ? (item.durationMs / 1000).toFixed(1) : null
  const tokens = item.totalTokens != null ? formatTokens(item.totalTokens) : null

  const childIndices = useMemo(
    () => childIndex.get(item.toolUseId) ?? NO_CHILDREN,
    [childIndex, item.toolUseId]
  )
  // The Agent/Task launcher tool that spawned this sub-agent — rendered inside
  // the accordion so users can see the prompt + subagent_type after expanding.
  const launcherTool = useMemo(
    () =>
      timeline.find(
        (t) =>
          t?.kind === 'tool' &&
          isAgentLauncherToolName(t.invocation.name) &&
          t.invocation.id === item.toolUseId
      ),
    [timeline, item.toolUseId]
  )
  const hasChildren = childIndices.length > 0 || launcherTool != null
  // Mirror ToolShell convention: errored items default open so the user sees what failed;
  // everything else stays collapsed. Kept while scrolled away; "Collapse all" closes it.
  const [open, setOpen] = useRowUiState('sub-agent', errored, false)
  // "Show this edit" (files-changed row) opens it, down to the card inside.
  const focusRequested = useToolFocusRequest(item.toolUseId)
  useEffect(() => {
    if (focusRequested && !open) setOpen(true)
  }, [focusRequested, open, setOpen])
  // Open, its children not loaded (paged history: they sit in a page that is
  // not): they load.
  const loadRows = history?.loadRows
  useEffect(() => {
    if (!open || !loadRows) return
    const missing = childIndices.filter((idx) => timeline[idx] === undefined)
    if (missing.length > 0) loadRows(missing)
  }, [open, loadRows, childIndices, timeline])

  return (
    <>
      <div
        className={cn(CHAT_CARD_INDENT, 'pr-0 py-1 group flex items-start gap-2')}
        data-testid="sub-agent-row"
      >
        <div className="w-fit max-w-full rounded-md border border-border/50 bg-muted/20 overflow-hidden">
          <button
            type="button"
            onClick={() => hasChildren && setOpen(!open)}
            disabled={!hasChildren}
            className={cn(
              'flex items-center gap-2 px-3 py-1.5 text-xs text-left max-w-full',
              hasChildren && 'hover:bg-muted/40 cursor-pointer',
              !hasChildren && 'cursor-default'
            )}
          >
            {inFlight ? (
              <Loader2 className="size-3 shrink-0 animate-spin text-agent" />
            ) : errored ? (
              <CircleX className="size-3 shrink-0 text-destructive" />
            ) : (
              <CircleCheck className="size-3 shrink-0 text-success" />
            )}
            <Bot className="size-3 shrink-0 text-muted-foreground" />
            <span className="font-medium shrink-0">Sub-agent</span>
            <span className="text-muted-foreground truncate min-w-0 font-mono text-2xs flex items-center gap-2">
              {item.description && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="truncate">{item.description}</span>
                </>
              )}
              {item.status && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <span className={cn('shrink-0', errored && 'text-destructive')}>
                    {item.status}
                  </span>
                </>
              )}
              {seconds && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="shrink-0">{seconds}s</span>
                </>
              )}
              {item.toolUses != null && item.toolUses > 0 && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="shrink-0">
                    {item.toolUses} tool{item.toolUses === 1 ? '' : 's'}
                  </span>
                </>
              )}
              {tokens && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <span className="shrink-0">{tokens} tok</span>
                </>
              )}
            </span>
            {hasChildren && (
              <span className="ml-auto shrink-0 text-muted-foreground">
                {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              </span>
            )}
          </button>
        </div>
        <HoverTimestamp timestamp={item.timestamp} />
      </div>
      {open && hasChildren && (
        <div className="pl-4" data-testid="sub-agent-children">
          {launcherTool && launcherTool.kind === 'tool' && (
            <NestedRow key={`${item.toolUseId}:launcher`} parent={rowKey} name="launcher">
              <div>{renderTool(launcherTool.invocation, launcherTool.timestamp)}</div>
            </NestedRow>
          )}
          {childIndices.map((idx) => {
            const child = timeline[idx]
            if (!child) return null
            const key = `${item.toolUseId}:${idx}`
            return (
              <NestedRow key={key} parent={rowKey} name={key}>
                {renderTimelineItem(child, key)}
              </NestedRow>
            )
          })}
        </div>
      )}
    </>
  )
}

/** A row rendered inside another (a sub-agent's): its UI state keys under the parent row. */
function NestedRow({
  parent,
  name,
  children
}: {
  parent: string | null
  name: string
  children: React.ReactNode
}) {
  if (parent === null) return <>{children}</>
  return (
    <TimelineRowKeyContext.Provider value={nestedRowKey(parent, name)}>
      {children}
    </TimelineRowKeyContext.Provider>
  )
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

// --- Tool renderers ---

export function ToolCallEdit({ invocation, timestamp }: ToolProps) {
  const input = invocation.input as {
    file_path?: string
    old_string?: string
    new_string?: string
  } | null
  const { fileEditsOpenByDefault } = useChatView()
  const fileDiff = useMemo(() => {
    return invocation.result ? claudeEditResultToFileDiff(invocation.result.structured) : null
  }, [invocation.result])
  return (
    <ToolShell
      icon={<Pencil className="size-3" />}
      title="Edit"
      invocation={invocation}
      timestamp={timestamp}
      summary={shortenPath(input?.file_path)}
      defaultOpen={fileEditsOpenByDefault}
    >
      {fileDiff ? (
        <div className="p-1">
          <ChatDiffView diff={fileDiff} />
        </div>
      ) : input ? (
        <div className="p-3 text-xs font-mono grid gap-1">
          <div className="text-diff-removed-foreground">- {input.old_string}</div>
          <div className="text-diff-added-foreground">+ {input.new_string}</div>
        </div>
      ) : null}
    </ToolShell>
  )
}

export function ToolCallRead({ invocation, timestamp }: ToolProps) {
  const input = invocation.input as { file_path?: string; offset?: number; limit?: number } | null
  const structured = invocation.result?.structured as {
    file?: { content?: string; numLines?: number }
  } | null
  // Inline at once; stored out-of-line once its bytes are loaded.
  const image = useChatImage(
    invocation.result
      ? readImageSource(invocation.result.rawContent, invocation.result.structured)
      : null
  )
  const imageSrc = image.src
  const [fullSrc, setFullSrc] = useState<string | null>(null)
  const pathText = input?.file_path
    ? `${shortenPath(input.file_path)}${input.limit ? ` · L${input.offset ?? 1}–${(input.offset ?? 1) + input.limit - 1}` : ''}`
    : ''
  const imageName = input?.file_path?.split('/').pop() || 'image'
  const summary =
    imageSrc && pathText ? (
      <AttachmentHoverPreview name={imageName} source={{ url: imageSrc }}>
        <span>{pathText}</span>
      </AttachmentHoverPreview>
    ) : (
      pathText
    )
  return (
    <ToolShell
      icon={<FileText className="size-3" />}
      title="Read"
      invocation={invocation}
      timestamp={timestamp}
      summary={summary}
    >
      {image.status === 'loading' || image.status === 'error' ? (
        <div className="p-3">
          <ChatImagePending image={image} alt={imageName} />
        </div>
      ) : imageSrc ? (
        <div className="p-3">
          <ImageOpenButton
            name={imageName}
            src={imageSrc}
            onOpen={setFullSrc}
            className="block max-h-64 max-w-full rounded border border-border/50 object-contain"
          />
          <ImageLightbox name={imageName} src={fullSrc} onClose={() => setFullSrc(null)} />
        </div>
      ) : (
        structured?.file?.content && (
          <pre className="p-3 text-xs font-mono whitespace-pre overflow-x-auto max-h-64 bg-muted/30">
            <LinkText text={structured.file.content} />
          </pre>
        )
      )}
    </ToolShell>
  )
}

export function ToolCallGlob({ invocation, timestamp }: ToolProps) {
  const input = invocation.input as { pattern?: string; path?: string } | null
  const structured = invocation.result?.structured as {
    filenames?: string[]
    numFiles?: number
  } | null
  return (
    <ToolShell
      icon={<Search className="size-3" />}
      title="Glob"
      invocation={invocation}
      timestamp={timestamp}
      summary={`${input?.pattern ?? ''}${structured ? ` → ${structured.numFiles ?? 0} files` : ''}`}
    >
      {structured?.filenames && (
        <ul className="p-3 text-xs font-mono grid gap-0.5 max-h-48 overflow-y-auto">
          {structured.filenames.map((f) => (
            <li key={f}>
              <LinkText text={f} />
            </li>
          ))}
        </ul>
      )}
    </ToolShell>
  )
}

export function ToolCallGrep({ invocation, timestamp }: ToolProps) {
  const input = invocation.input as { pattern?: string; path?: string } | null
  const structured = invocation.result?.structured as {
    mode?: string
    filenames?: string[]
    numFiles?: number
    numLines?: number
    content?: string
  } | null
  const summary = `${input?.pattern ?? ''}${
    structured?.mode === 'content'
      ? ` → ${structured.numLines ?? 0} lines`
      : structured?.numFiles !== undefined
        ? ` → ${structured.numFiles} files`
        : ''
  }`
  return (
    <ToolShell
      icon={<Search className="size-3" />}
      title="Grep"
      invocation={invocation}
      timestamp={timestamp}
      summary={summary}
    >
      {structured?.content && (
        <pre className="p-3 text-xs font-mono whitespace-pre overflow-x-auto max-h-48 bg-muted/30">
          <LinkText text={structured.content} />
        </pre>
      )}
      {!structured?.content && structured?.filenames && (
        <ul className="p-3 text-xs font-mono grid gap-0.5 max-h-48 overflow-y-auto">
          {structured.filenames.map((f) => (
            <li key={f}>
              <LinkText text={f} />
            </li>
          ))}
        </ul>
      )}
    </ToolShell>
  )
}

export function ToolCallTodoWrite({ invocation, timestamp }: ToolProps) {
  const structured = invocation.result?.structured as {
    newTodos?: Array<{ content: string; status: string; activeForm?: string }>
  } | null
  const input = invocation.input as { todos?: Array<{ content: string; status: string }> } | null
  const todos = structured?.newTodos ?? input?.todos ?? []
  const inProgress = todos.find((t) => t.status === 'in_progress')
  return (
    <ToolShell
      icon={<CheckSquare className="size-3" />}
      title="TodoWrite"
      invocation={invocation}
      timestamp={timestamp}
      summary={`${todos.length} todos${inProgress ? ` · ${inProgress.content}` : ''}`}
      defaultOpen
    >
      <ul className="p-3 text-xs grid gap-1.5">
        {todos.map((t, i) => (
          <li key={i} className="flex items-center gap-2">
            <span
              className={cn(
                'inline-block size-2 rounded-full shrink-0',
                t.status === 'completed' && 'bg-success',
                t.status === 'in_progress' && 'bg-warning',
                t.status === 'pending' && 'bg-muted-foreground/30'
              )}
            />
            <span
              className={cn(
                t.status === 'completed' && 'line-through text-muted-foreground',
                t.status === 'in_progress' && 'font-medium'
              )}
            >
              {t.content}
            </span>
          </li>
        ))}
      </ul>
    </ToolShell>
  )
}

/**
 * AskUserQuestion in the timeline: one hairline row per question — the
 * question, what became of it (the answer, Waiting, Skipped…), its header tag.
 * Answering happens in the composer; this card only reads the prompt's state,
 * which the event log carries — so a reload shows the same answer and nothing
 * can be answered twice. Once answered, a click on a question shows its
 * options ("Collapse all" hides them again).
 */
export function ToolCallAskUserQuestion({ invocation, timestamp }: ToolProps) {
  const questions = questionsOf(invocation.input)
  const prompt = usePromptFor(invocation.id)
  const provider = useChatProvider()
  const outcome = questionOutcome(prompt, invocation)
  const notes = notesOf(prompt)
  // Kept while scrolled away; "Collapse all" hides the options (`useRowUiState`).
  const [hidden, setHidden] = useRowUiState('ask', true, true)
  const waiting = outcome.kind === 'waiting'
  const status: Record<'skipped' | 'discussed' | 'expired', { label: string; title: string }> = {
    skipped: { label: 'Skipped', title: 'User declined to answer questions' },
    discussed: {
      label: 'Talked through in chat',
      title: `User asked ${provider.agent} for more questions`
    },
    expired: { label: 'Expired', title: `${provider.agent} is no longer waiting for this answer.` }
  }

  return (
    <div className={cn(CHAT_CARD_INDENT, 'group flex items-start gap-2 py-1 pr-0')}>
      <div
        data-testid="ask-card"
        className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border shadow-[inset_2px_0_0_var(--color-info)]"
      >
        {questions.length === 0 && (
          <div className="px-3 py-2 text-xs text-muted-foreground">No questions provided.</div>
        )}
        {questions.map((q, qi) => {
          const answer = outcome.kind === 'answered' ? outcome.answers[q.question] : undefined
          const picked = answer?.split(', ') ?? []
          const note = notes[q.question]
          const right =
            outcome.kind === 'answered' || qi > 0 ? null : waiting ? (
              <span className="flex shrink-0 items-center gap-1.5 text-2xs text-info-foreground">
                <span aria-hidden className="size-1.5 rounded-full bg-info animate-pulse" />
                Waiting
              </span>
            ) : outcome.kind === 'none' ? null : (
              <span className="shrink-0 text-muted-foreground" title={status[outcome.kind].title}>
                {status[outcome.kind].label}
              </span>
            )
          // Answered: the row is the answer, open or not; opening adds the
          // question, its tag and the options below it.
          const answered = answer !== undefined
          const row = answered ? (
            <>
              <CheckIcon
                data-testid="ask-answer-check"
                className="size-3 shrink-0 translate-y-0.5 text-info-foreground"
              />
              <span className="min-w-0 flex-1 break-words font-medium text-foreground">
                {answer}
              </span>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 text-muted-foreground">{q.question}</span>
              {right}
              {q.header && <QuestionTag>{q.header}</QuestionTag>}
            </>
          )
          const rowClass = cn(
            'flex w-full items-baseline px-3 py-1.5 text-left text-xs leading-snug',
            answered ? 'gap-2' : 'gap-2.5'
          )
          return (
            <div key={qi} className={cn(qi > 0 && 'border-t border-border')}>
              {waiting ? (
                <div className={rowClass}>{row}</div>
              ) : (
                <button
                  type="button"
                  aria-expanded={!hidden}
                  onClick={() => setHidden(!hidden)}
                  title={answered && hidden ? q.question : undefined}
                  className={cn(rowClass, 'transition-colors hover:bg-accent/40')}
                >
                  {row}
                </button>
              )}
              {!waiting && !hidden && (
                <div className={cn('grid gap-2 pb-2.5 pr-3 text-xs', answered ? 'pl-8' : 'pl-3')}>
                  {answered && (
                    <div className="flex items-baseline gap-2 text-muted-foreground">
                      <span className="min-w-0 flex-1">{q.question}</span>
                      {q.header && <QuestionTag>{q.header}</QuestionTag>}
                    </div>
                  )}
                  <ul
                    data-testid="ask-options"
                    className="divide-y divide-border/50 overflow-hidden rounded-md border border-border/50"
                  >
                    {q.options.map((opt) => {
                      const on = picked.includes(opt.label)
                      return (
                        <li
                          key={opt.label}
                          className={cn(
                            'flex items-baseline gap-2.5 px-2.5 py-1',
                            on && 'bg-info/10'
                          )}
                        >
                          <span
                            className={cn(
                              'min-w-0 break-words',
                              on ? 'font-medium text-foreground' : 'text-muted-foreground'
                            )}
                          >
                            {opt.label}
                          </span>
                          {opt.description && (
                            <span className="ml-auto min-w-0 text-right text-muted-foreground/60">
                              {opt.description}
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                  {note && <div className="text-muted-foreground">{`Notes: ${note}`}</div>}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <HoverTimestamp timestamp={timestamp} />
    </div>
  )
}

// Marker texts older builds sent as chat messages to approve / cancel a plan.
/**
 * ExitPlanMode in the timeline: the plan, and how it was answered. Approval
 * happens in the prompt dock right below ("Ready to code?").
 */
export function ToolCallExitPlanMode({ invocation, timestamp }: ToolProps) {
  const input = invocation.input as { plan?: string } | null
  const plan = input?.plan ?? ''
  const prompt = usePromptFor(invocation.id)
  return (
    <div className="pl-4 pr-4 py-3">
      <div className="group flex gap-3 items-start">
        <FinalPlanCard
          text={plan}
          // A pending approval is not a failure.
          status={prompt?.status !== 'pending' && <StatusIcon status={invocation.status} />}
          footer={prompt && <PlanStatus prompt={prompt} />}
        />
        <HoverTimestamp timestamp={timestamp} />
      </div>
    </div>
  )
}

function CodexFinalPlan({ item }: { item: Extract<TimelineItem, { kind: 'codex-plan' }> }) {
  const appearance = useAppearance()
  const text = useDeferredValue(item.text)
  return (
    <div
      className={cn(
        'group flex min-w-0 items-start gap-3',
        appearance.chatCompactSpacing ? 'mb-4 py-0.5' : 'mb-8 py-2'
      )}
    >
      <FinalPlanCard text={text} streaming={item.phase === 'streaming'} />
      <HoverTimestamp timestamp={item.timestamp} />
    </div>
  )
}

export function ToolCallGeneric({ invocation, timestamp }: ToolProps) {
  // A blocked call's "result" is the hook's reason: the block line shows it.
  const result = invocation.blockedBy ? null : invocation.result?.rawContent
  // Stored images print as a compact label (`[image/png · 120 KB]`), never as JSON.
  const resultText =
    typeof result === 'string'
      ? result
      : result != null
        ? JSON.stringify(result, chatBlobJsonReplacer, 2)
        : ''
  const inputPreview = JSON.stringify(invocation.input, chatBlobJsonReplacer).slice(0, 80)
  return (
    <ToolShell
      icon={<HelpCircle className="size-3" />}
      title={invocation.name || 'Tool'}
      invocation={invocation}
      timestamp={timestamp}
      summary={inputPreview}
    >
      <div className="p-3 grid gap-2 text-xs font-mono">
        <div>
          <div className="text-muted-foreground/70 mb-1">Input</div>
          <pre className="whitespace-pre-wrap bg-muted/30 p-2 rounded">
            {JSON.stringify(invocation.input, chatBlobJsonReplacer, 2)}
          </pre>
        </div>
        {resultText && (
          <div>
            <div className="text-muted-foreground/70 mb-1">Result</div>
            <pre className="whitespace-pre-wrap bg-muted/30 p-2 rounded max-h-64 overflow-y-auto">
              {resultText}
            </pre>
          </div>
        )}
      </div>
    </ToolShell>
  )
}

export const toolRenderers: Record<string, React.FC<ToolProps>> = {
  Edit: ToolCallEdit,
  Read: ToolCallRead,
  Write: WriteCard,
  MultiEdit: MultiEditCard,
  NotebookEdit: NotebookEditCard,
  WebFetch: WebFetchCard,
  WebSearch: WebSearchCard,
  Bash: BashCard,
  Glob: ToolCallGlob,
  Grep: ToolCallGrep,
  TodoWrite: ToolCallTodoWrite,
  ExitPlanMode: ToolCallExitPlanMode,
  AskUserQuestion: ToolCallAskUserQuestion,
  // Codex chat (names from the Codex driver).
  'codex/commandExecution': CodexCommandCard,
  'codex/fileChange': CodexFileChangeCard,
  'codex/webSearch': WebSearchCard
}

/**
 * Cards that draw a partial input as it streams (fields may be missing or cut).
 * Others show their header until the call is final (prompt cards must never
 * show a half-written question).
 */
const PARTIAL_INPUT_TOOLS = new Set([
  'Bash',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Read',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch'
])

/**
 * A tool row. While the call's input streams, its card gets the input as far as
 * it arrived (the live block's JSON, parsed leniently and deferred); the saved
 * call then sets the real input in the same card.
 */
function ToolRow({ item }: { item: Extract<TimelineItem, { kind: 'tool' }> }) {
  const streaming = item.inputStreaming === true && PARTIAL_INPUT_TOOLS.has(item.invocation.name)
  const live = useLiveBlock(streaming ? streamKeyOf(item) : undefined)
  const json = useDeferredValue(live?.json ?? '')
  const partial = useMemo(() => (json ? parsePartialJson(json) : undefined), [json])
  const invocation =
    streaming && partial !== undefined ? { ...item.invocation, input: partial } : item.invocation
  return <div>{renderTool(invocation, item.timestamp)}</div>
}

export function renderTool(invocation: ToolInvocation, timestamp?: number): React.JSX.Element {
  if (invocation.toolPreview?.hidden) {
    return <HiddenToolCard invocation={invocation} timestamp={timestamp} />
  }
  const R =
    toolRenderers[invocation.name] ??
    (invocation.name.startsWith(CODEX_AGENT_TOOL_PREFIX)
      ? CodexAgentToolCard
      : parseMcpToolName(invocation.name)
        ? McpToolCard
        : ToolCallGeneric)
  return toolDetailRef(invocation) ? (
    <ToolDetailCard renderCard={R} invocation={invocation} timestamp={timestamp} />
  ) : (
    <R invocation={invocation} timestamp={timestamp} />
  )
}

function HiddenToolCard({ invocation, timestamp }: ToolProps) {
  const { readToolDetail } = useChatView()
  const readPreview = useStableCallback<
    Parameters<ChatToolDetailReader>,
    ReturnType<ChatToolDetailReader>
  >((ref, signal) => readToolDetail!({ ...ref, preview: true }, signal))
  const preview = useToolDetail(invocation, readToolDetail && readPreview, true)
  if (preview.loaded) return renderTool(preview.invocation, timestamp)
  return (
    <div className={cn(CHAT_CARD_INDENT, 'py-1 text-xs text-muted-foreground')}>
      {preview.failed ? (
        <button type="button" className="underline" onClick={preview.retry}>
          Retry loading {invocation.name}
        </button>
      ) : (
        <span role="status">Loading {invocation.name}…</span>
      )}
    </div>
  )
}

function ToolDetailCard({
  renderCard: Card,
  invocation,
  timestamp
}: ToolProps & { renderCard: React.ComponentType<ToolProps> }) {
  const { readToolDetail } = useChatView()
  const [open, setOpen] = useState(false)
  const detail = useToolDetail(invocation, readToolDetail, open)
  return (
    <ToolDetailDisclosureContext.Provider value={{ ...detail, onExpanded: setOpen }}>
      <Card invocation={detail.invocation} timestamp={timestamp} />
    </ToolDetailDisclosureContext.Provider>
  )
}

/** Single dispatcher used by ChatPanel + the dev harness. */
export function renderTimelineItem(item: TimelineItem, key: React.Key): React.JSX.Element | null {
  switch (item.kind) {
    case 'user-text':
      return (
        <div key={key}>
          <UserMessage item={item} />
          <UserMessageStatus item={item} />
        </div>
      )
    case 'turn-error':
      return <TurnErrorBlock key={key} item={item} />
    case 'agent-problem':
      return <AgentProblemCard key={key} item={item} />
    case 'text':
      return <AssistantText key={key} item={item} />
    case 'thinking':
      return <ThinkingBlock key={key} item={item} />
    case 'tool':
      return <ToolRow key={key} item={item} />
    case 'session-start':
      return null
    case 'result':
      return <ResultFooter key={key} item={item} />
    case 'api-retry':
      return <ApiRetryBanner key={key} item={item} />
    case 'rate-limit':
      return item.status === 'allowed' ? null : (
        <div key={key} className="mx-4 my-1 text-2xs text-warning-foreground">
          rate limit: {item.status}
        </div>
      )
    case 'sub-agent':
      return <SubAgentRow key={key} item={item} />
    case 'stderr':
      return <StderrBlock key={key} item={item} />
    case 'interrupted':
      return <InterruptedBlock key={key} item={item} />
    case 'conversation-branch':
      return <ConversationBranchRow key={key} item={item} />
    case 'plan':
      return <PlanBlock key={key} item={item} />
    case 'codex-plan':
      return <CodexFinalPlan key={key} item={item} />
    case 'codex-plan-decision':
      return null
    case 'compaction':
      return <CompactionRow key={key} item={item} />
    case 'command-output':
      return <CommandOutputBlock key={key} item={item} />
    case 'hook':
      return <HookOutputRow key={key} item={item} />
    case 'notice':
      return <NoticeRow key={key} item={item} />
    case 'unknown':
      return <UnknownBlock key={key} item={item} />
    case 'files-changed':
      return <FilesChangedRow key={key} item={item} />
    case 'workspace-changes':
      return <WorkspaceChangesRow key={key} item={item} />
    case 'history-gap':
      return <HistoryGapRow key={key} item={item} />
    case 'turn-trigger':
      return <TurnTriggerRow key={key} item={item} />
  }
  const exhaustive: never = item
  return exhaustive
}
