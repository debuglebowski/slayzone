import { createContext, useContext, useEffect, useMemo } from 'react'
import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  ShieldX,
  TimerOff
} from 'lucide-react'
import { cn, useNow } from '@slayzone/ui'
import { formatTimeAgo } from '../relative-time'
import type { ToolInvocation } from '@slayzone/terminal/client'
import { useChatProvider, useChatView } from '../ChatViewContext'
import { LinkifiedText } from '../LinkifiedText'
import { useRowUiState } from '../row-ui-state'
import { HOOK_TONE, hookLabel } from '../hook-labels'
import { HighlightedText } from '../HighlightedText'
import { useToolFocusRequest } from './tool-focus'
import { useToolApproval, type ToolApproval } from '../prompts/PromptStatus'

// Shared chat card primitives (moved verbatim from renderers.tsx), so tool cards
// in their own files can use them without importing renderers.tsx.

/**
 * Context-bound LinkifiedText. Pulls `onOpenUrl`/`onOpenFile` from ChatViewContext
 * so renderers don't have to thread them per call site. When unset, falls back to
 * shell.openExternal / shell.openPath.
 */
function LinkText({ text }: { text: string }) {
  const { onOpenUrl, onOpenFile } = useChatView()
  return <LinkifiedText text={text} onOpenUrl={onOpenUrl} onOpenFile={onOpenFile} />
}

// Align tool/sub-agent rows with assistant text.
const CHAT_CARD_INDENT = 'pl-0'

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  } catch {
    return ''
  }
}

interface ToolProps {
  invocation: ToolInvocation
  /** Wall-clock ts of the tool-call timeline item — surfaced on card hover. */
  timestamp?: number
}

/** Hover-revealed timestamp, sits beside left-aligned cards (tool, sub-agent, etc.). */
/**
 * A time of day — or, `relative`, how long ago ("13 hours ago", re-rendered each
 * minute) — with the full date (plus any `title` lines) in its tooltip.
 */
function Timestamp({
  timestamp,
  title,
  className,
  relative = false
}: {
  timestamp: number
  title?: string
  className?: string
  relative?: boolean
}) {
  const now = useNow(60_000, { enabled: relative })
  const date = new Date(timestamp)
  const full = Number.isNaN(date.getTime()) ? undefined : date.toLocaleString()
  return (
    <time
      dateTime={full ? date.toISOString() : undefined}
      title={[full, title].filter(Boolean).join('\n') || undefined}
      className={cn('shrink-0 text-2xs text-muted-foreground/70 tabular-nums', className)}
    >
      {relative ? formatTimeAgo(timestamp, now) : formatTime(timestamp)}
    </time>
  )
}

/**
 * A row's time, revealed on hover/focus of its `group`. Always available —
 * independent of the "Message details" display option.
 */
function HoverTimestamp({
  timestamp,
  title,
  className,
  relative
}: {
  timestamp?: number
  title?: string
  className?: string
  relative?: boolean
}) {
  if (timestamp == null) return null
  return (
    <Timestamp
      timestamp={timestamp}
      title={title}
      relative={relative}
      className={cn(
        'self-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity',
        className
      )}
    />
  )
}

function extractRawText(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) {
    return (raw as Array<{ text?: string }>).map((c) => c?.text ?? '').join('\n')
  }
  return ''
}

/**
 * The call's result text to show — none for a call a hook blocked: that
 * "result" is the CLI's copy of the hook's reason, which the card's block line
 * already shows (`BlockedByHook`).
 */
function resultTextOf(invocation: ToolInvocation): string {
  return invocation.blockedBy ? '' : extractRawText(invocation.result?.rawContent)
}

/** A PreToolUse hook stopped the call: which hook, who saw its reason, the reason. */
function BlockedByHook({ block }: { block: NonNullable<ToolInvocation['blockedBy']> }) {
  const provider = useChatProvider()
  return (
    <div
      data-testid="chat-tool-blocked"
      className={cn('border-t px-3 py-1.5 text-xs', HOOK_TONE.blocked)}
    >
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-3 shrink-0" />
        <span className="font-medium min-w-0 truncate">
          {hookLabel(
            {
              hookName: block.hookName,
              hookEvent: 'PreToolUse',
              effect: 'blocked',
              text: block.text
            },
            provider.agent
          )}
        </span>
        <span className="shrink-0 rounded-sm border border-current/30 px-1 text-3xs uppercase tracking-wide opacity-80">
          {block.audience === 'agent' ? `Sent to ${provider.agent}` : 'Shown only to you'}
        </span>
      </div>
      {block.text && (
        <pre className="mt-1 whitespace-pre-wrap font-mono text-2xs opacity-90">
          <HighlightedText text={block.text} />
        </pre>
      )}
    </div>
  )
}

/**
 * The header icon of a call whose approval is still the story (waiting,
 * withdrawn, rejected, declined for want of an answer); null when the call's
 * own status says it all.
 */
function ApprovalIcon({ approval }: { approval: ToolApproval | null }) {
  const provider = useChatProvider()
  if (!approval || approval.state === 'rule') return null
  const { Icon, label, tone } = {
    pending: {
      Icon: ShieldQuestion,
      label: 'Waiting for your approval below',
      tone: 'text-warning'
    },
    expired: {
      Icon: TimerOff,
      label: `Approval expired — ${provider.agent} stopped waiting`,
      tone: 'text-muted-foreground'
    },
    rejected: { Icon: ShieldX, label: 'You rejected this call', tone: 'text-warning' },
    'timed-out': {
      Icon: TimerOff,
      label: 'No answer in 2 minutes — declined automatically',
      tone: 'text-warning'
    }
  }[approval.state]
  return (
    <span data-approval={approval.state} aria-label={label} title={label} className="shrink-0">
      <Icon className={cn('size-3', tone)} />
    </span>
  )
}

/** A persistent rule the approval added ("don't ask again for: …"). */
function ApprovalRuleChip({ rule }: { rule: string }) {
  return (
    <span
      data-approval="rule"
      title={`Allowed · ${rule}`}
      className="flex min-w-0 shrink items-center gap-1 rounded-sm border border-border/60 px-1 text-3xs text-muted-foreground"
    >
      <ShieldCheck className="size-2.5 shrink-0 text-success" />
      <span className="truncate">{rule}</span>
    </span>
  )
}

export const ToolAutoOpenContext = createContext<boolean | undefined>(undefined)
export const ToolInActivityContext = createContext(false)
export const ToolDetailDisclosureContext = createContext<{
  onExpanded: (open: boolean) => void
  loading: boolean
  failed: boolean
  retry: () => void
} | null>(null)

function ToolShell({
  invocation,
  icon,
  title,
  summary,
  children,
  defaultOpen,
  timestamp
}: {
  invocation: ToolInvocation
  icon: React.ReactNode
  title: React.ReactNode
  summary?: React.ReactNode
  children?: React.ReactNode
  defaultOpen?: boolean
  timestamp?: number
}) {
  const autoOpen = useContext(ToolAutoOpenContext)
  const inActivity = useContext(ToolInActivityContext)
  const status = invocation.status
  const approval = useToolApproval(invocation)
  // Kept while scrolled away; "Collapse all" closes it (the default holds on mount).
  const [open, setOpen] = useRowUiState(
    'card',
    inActivity ? false : (autoOpen ?? defaultOpen ?? status === 'error'),
    false
  )
  useEffect(() => {
    // Activity defaults are applied by useRowUiState. A remount must retain
    // the user's stored disclosure choice instead of closing it again.
    if (!inActivity && autoOpen !== undefined) setOpen(autoOpen)
  }, [inActivity, autoOpen, setOpen])
  // "Show this card" (files-changed row) opens it, also when it mounts after the
  // request (the timeline scrolled it in first).
  const focusRequested = useToolFocusRequest(invocation.id)
  useEffect(() => {
    if (focusRequested && !open) setOpen(true)
  }, [focusRequested, open, setOpen])
  const detail = useContext(ToolDetailDisclosureContext)
  const onExpanded = detail?.onExpanded
  useEffect(() => {
    onExpanded?.(open)
  }, [onExpanded, open])
  // Body fallback chain: per-tool rich children > rawContent text > pending placeholder.
  // Keeps any tool card non-blank when structured data is missing or absent.
  const rawText = useMemo(() => resultTextOf(invocation), [invocation])
  let body: React.ReactNode = children
  if (!body && rawText) {
    body = (
      <pre className="p-3 text-xs font-mono whitespace-pre-wrap max-h-64 overflow-y-auto bg-muted/30 text-muted-foreground">
        <LinkText text={rawText} />
      </pre>
    )
  }
  if (!body && status === 'pending') {
    body = <div className="px-3 py-2 text-xs text-muted-foreground italic">Waiting for result…</div>
  }
  const canOpen = Boolean(body || detail)
  return (
    <div
      data-tool-use-id={invocation.id}
      className={cn(
        autoOpen === undefined && !inActivity ? `${CHAT_CARD_INDENT} pr-0` : 'pl-0 pr-0',
        'py-1 group flex items-start gap-2'
      )}
    >
      <div className="w-fit max-w-full rounded-lg border border-border bg-card/40 overflow-hidden shadow-sm">
        <button
          onClick={() => canOpen && setOpen(!open)}
          disabled={!canOpen}
          aria-expanded={canOpen ? open : undefined}
          className={cn(
            'flex items-center gap-2 px-3 py-1.5 text-xs text-left max-w-full',
            canOpen && 'hover:bg-muted/40 cursor-pointer',
            !canOpen && 'cursor-default'
          )}
        >
          {approval && approval.state !== 'rule' ? (
            <ApprovalIcon approval={approval} />
          ) : (
            <StatusIcon status={status} />
          )}
          <span className="shrink-0 text-muted-foreground">{icon}</span>
          <span className="font-medium shrink-0">{title}</span>
          {summary !== undefined && summary !== '' && (
            <span className="text-muted-foreground truncate min-w-0 font-mono text-2xs">
              {summary}
            </span>
          )}
          {approval?.state === 'rule' && <ApprovalRuleChip rule={approval.rule} />}
          {canOpen && (
            <span className="shrink-0 text-muted-foreground">
              {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            </span>
          )}
        </button>
        {invocation.blockedBy && <BlockedByHook block={invocation.blockedBy} />}
        {approval?.state === 'rejected' && approval.feedback !== null && (
          <div className="border-t border-border/40 px-3 py-1.5 text-2xs text-muted-foreground whitespace-pre-wrap">
            {`Rejected · ${approval.feedback}`}
          </div>
        )}
        {open && canOpen && (
          <div className="border-t border-border/40 bg-background/40">
            {detail?.loading && (
              <div role="status" className="px-3 pt-1 text-xs text-muted-foreground">
                Loading full result…
              </div>
            )}
            {detail?.failed && (
              <button type="button" className="px-3 pt-1 text-xs underline" onClick={detail.retry}>
                Retry loading full result
              </button>
            )}
            {invocation.toolDetail &&
            (invocation.toolPreview?.files || invocation.toolPreview?.input)
              ? null
              : body}
          </div>
        )}
      </div>
      <HoverTimestamp timestamp={timestamp} />
    </div>
  )
}

function StatusIcon({ status }: { status: ToolInvocation['status'] }) {
  if (status === 'pending')
    return <Loader2 className="size-3 animate-spin text-muted-foreground shrink-0" />
  if (status === 'error') return <CircleX className="size-3 text-destructive shrink-0" />
  if (status === 'denied') return <CircleX className="size-3 text-warning shrink-0" />
  return <CircleCheck className="size-3 text-success shrink-0" />
}

function shortenPath(p?: string): string {
  if (!p) return ''
  const parts = p.split('/')
  return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : p
}

export {
  LinkText,
  CHAT_CARD_INDENT,
  formatTime,
  HoverTimestamp,
  Timestamp,
  extractRawText,
  resultTextOf,
  ToolShell,
  StatusIcon,
  shortenPath
}
export type { ToolProps }
