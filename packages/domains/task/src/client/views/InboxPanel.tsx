import { Suspense, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { differenceInMinutes, formatDistanceToNowStrict, parseISO } from 'date-fns'
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCheck,
  ExternalLink,
  FileText,
  History,
  MessageSquare,
  Send,
  Sparkles,
  X
} from 'lucide-react'
import { INBOX_SIDES, type DerivedAsk, type InboxSide } from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Input,
  isTextEntryElement
} from '@slayzone/ui'
import { useTRPC, type TaskTrpcClient } from '../trpc'
import { HubScope, useFederationOrNull } from '@slayzone/transport/client'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import { PanelLoadingSkeleton } from '../PanelLoadingSkeleton'
import { getTaskPanels, useTaskArtifacts } from '../panels/registry'
import { sendTaskPaneEvent } from '../taskPaneEvents'
import { TaskActivityFeed } from '../panels/kinds/TaskActivityFeed'
import { askContextArtifacts } from './askArtifacts'
import { askHolder } from './askHolder'
import { invalidateAcrossHubs, useAcrossHubs, useHubClients } from './acrossHubs'
import { useOpenAsksAcrossHubs } from './hubReports'
import { useViewContext, useViewTaskFilter } from './ViewContext'
import { consumeInboxFocus, useInboxFocusRequest } from './inboxFocus'
import { ViewTaskAgent } from './viewInjected'

/**
 * A view's Inbox (docs/plans/spaces-and-views.md, phase 2): questions agents asked
 * (`slay report ask`), across the tasks the view shows. Open ones first — the agent that
 * has waited longest on top — and answered ones with who answered. Pick one, answer it
 * here; the answer goes into the asking agent's session. The question and its answers
 * keep a readable width; under them, the artifacts it references (or, when it names none,
 * the task's own) fill the rest. Beside it, the asking task's activity (A) or its chat (C).
 *
 * Keys (focus in the panel, not in a field): ↑/↓ or j/k move between asks, 1–9 picks an
 * option (the number after the last one: your own answer), D sends it to an agent,
 * A shows the task's activity, C its chat, O opens the task.
 */

type InboxAsk = DerivedAsk & {
  taskTitle: string
  projectId: string
  controllerId: string | null
  controllerTitle: string | null
  handedToTitle?: string | null
  /** The hub the question lives on: its answer, handoff and chat go there. */
  hubId: string
}

type AddReportInput = Parameters<TaskTrpcClient['reports']['add']['mutate']>[0]
const ANSWERED = { state: 'answered', limit: 100 } as const

/** Who has the ask, if not the user (`askHolder`): shown as "with <holder>". */
const holderOf = (a: InboxAsk): string | null => askHolder(a)?.title ?? null

const waited = (iso: string): string => {
  const m = differenceInMinutes(new Date(), parseISO(iso))
  return m < 60 ? `${Math.max(m, 0)}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

function whoAnswered(a: NonNullable<DerivedAsk['answer']>): string {
  if (a.author.type === 'user') return 'You'
  if (a.author.type === 'hook') return 'In the agent'
  return a.author.id ?? 'Agent'
}

const openTask = (taskId: string): void => useTabStore.getState().openTask(taskId)

/**
 * The artifacts an ask references, from the asking task's own (by id or name) — or, when
 * it names none, the task's own (`askContextArtifacts`): a chip each, the picked one
 * previewed below — the artifacts panel's viewer pinned to it, read-only, filling the
 * space under the question. ↗ opens it in the task's Artifacts panel.
 */
function AskArtifacts({ ask }: { ask: InboxAsk }): React.JSX.Element | null {
  const { artifacts } = useTaskArtifacts(ask.taskId)
  const { named, refs } = askContextArtifacts(ask, artifacts)
  const [picked, setPicked] = useState(0)
  const current = refs[Math.min(picked, refs.length - 1)]
  const { ArtifactsPanel } = getTaskPanels()
  const shown = current?.artifact ?? null
  if (refs.length === 0) return null
  return (
    <div
      data-testid="inbox-artifacts"
      data-named={named ? 'true' : undefined}
      className="flex min-h-80 flex-1 flex-col overflow-hidden rounded-md border border-border bg-surface-1"
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
        {!named && (
          <span
            className="px-1 text-[10px] font-medium tracking-wider text-muted-foreground uppercase"
            title="The question names no artifact: the task's own, the ones it mentions first"
          >
            Task artifacts
          </span>
        )}
        {refs.map((r, i) => (
          <button
            key={r.ref}
            type="button"
            data-testid="inbox-artifact-chip"
            data-active={r === current ? 'true' : undefined}
            onClick={() => setPicked(i)}
            className={cn(
              'flex max-w-56 items-center gap-1 rounded px-1.5 py-0.5 text-[11px]',
              r === current
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground',
              !r.artifact && 'line-through'
            )}
          >
            <FileText className="size-3 shrink-0" />
            <span className="truncate">{r.artifact?.title ?? r.ref}</span>
          </button>
        ))}
        <span className="flex-1" />
        {shown && (
          <button
            type="button"
            aria-label="Open in the task"
            title={`Opens ${shown.title} in the task's Artifacts panel`}
            data-testid="inbox-artifact-open"
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            onClick={() => {
              openTask(ask.taskId)
              sendTaskPaneEvent({
                kind: 'open-artifact',
                payload: { taskId: ask.taskId, artifactId: shown.id }
              })
            }}
          >
            <ExternalLink className="size-3.5" />
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col" data-testid="inbox-artifact-preview">
        {shown ? (
          <Suspense fallback={<PanelLoadingSkeleton />}>
            <ArtifactsPanel
              key={shown.id}
              taskId={ask.taskId}
              pinnedArtifactId={shown.id}
              readOnly
            />
          </Suspense>
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center text-xs text-muted-foreground">
            {current ? `“${current.ref}” is not one of this task's artifacts.` : null}
          </div>
        )}
      </div>
    </div>
  )
}

/** `children` talking to `hubId` (a HubScope), or as they are when it is the hub here. */
function OnHub({
  hubId,
  isHere,
  children
}: {
  hubId: string
  isHere: boolean
  children: React.ReactNode
}): React.ReactNode {
  return isHere ? children : <HubScope hubId={hubId}>{children}</HubScope>
}

interface AskCardProps {
  ask: InboxAsk
  answered: boolean
  pending: boolean
  onAnswer: (text: string) => void
  onTakeBack: () => void
  /** The own-answer field (the key after the last option focuses it). */
  ownRef: React.RefObject<HTMLInputElement | null>
  sendOpen: boolean
  onSendOpenChange: (open: boolean) => void
  side: InboxSide
  onToggleSide: (side: Exclude<InboxSide, 'none'>) => void
  /** Something changed the Inbox's questions (a handoff): read them again. */
  onChanged: () => void
}

function AskCard({
  ask,
  answered,
  pending,
  onAnswer,
  onTakeBack,
  ownRef,
  sendOpen,
  onSendOpenChange,
  side,
  onToggleSide,
  onChanged
}: AskCardProps): React.JSX.Element {
  const trpc = useTRPC()
  const [own, setOwn] = useState('')
  const fromHook = ask.source === 'hook'
  const holder = holderOf(ask)
  const tasks = useQuery(trpc.task.getAll.queryOptions(undefined, { enabled: !answered }))
  const controls = useQuery(trpc.controls.list.queryOptions(undefined, { enabled: !answered }))
  const handoff = useMutation(
    trpc.reports.handoff.mutationOptions({
      onSettled: onChanged
    })
  )
  // Orchestrators first (tasks that control others), then other running tasks.
  const orchestratorIds = new Set((controls.data ?? []).map((c) => c.controllerId))
  const candidates = (tasks.data ?? []).filter(
    (t) => t.id !== ask.taskId && !t.archived_at && t.status !== 'done'
  )
  const orchestrators = candidates.filter((t) => orchestratorIds.has(t.id))
  const others = candidates.filter((t) => !orchestratorIds.has(t.id)).slice(0, 12)
  const sendTo = (toTaskId: string): void =>
    handoff.mutate({ taskId: ask.taskId, askId: ask.id, toTaskId })
  const answer = (text: string): void => {
    onAnswer(text)
    setOwn('')
  }
  return (
    <div data-testid="inbox-card" className="flex min-h-full flex-col gap-4 p-5">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span className="truncate font-medium text-foreground">{ask.taskTitle}</span>
        {!answered && <span className="shrink-0">· waiting {waited(ask.createdAt)}</span>}
        <span className="flex-1" />
        <Button
          size="icon"
          variant="ghost"
          className={cn('size-7', side === 'activity' && 'bg-accent text-foreground')}
          aria-label="Activity"
          title="The task's activity (A)"
          aria-pressed={side === 'activity'}
          data-testid="inbox-activity-toggle"
          onClick={() => onToggleSide('activity')}
        >
          <Activity className="size-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className={cn('size-7', side === 'chat' && 'bg-accent text-foreground')}
          aria-label="Chat"
          title="Chat (C)"
          aria-pressed={side === 'chat'}
          data-testid="inbox-chat-toggle"
          onClick={() => onToggleSide('chat')}
        >
          <MessageSquare className="size-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Open task"
          title="Open task (O)"
          onClick={() => openTask(ask.taskId)}
        >
          <ExternalLink className="size-3.5" />
        </Button>
        {!answered && !fromHook && (
          // Not modal: the card re-renders when the handoff lands, and a modal menu
          // closing under a re-render can leave the panel aria-hidden.
          <DropdownMenu modal={false} open={sendOpen} onOpenChange={onSendOpenChange}>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label="Send to agent"
                title="Send to agent (D)"
                data-testid="inbox-send-to-agent"
              >
                <Sparkles className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
              <DropdownMenuLabel>Send this question to</DropdownMenuLabel>
              {orchestrators.map((t) => (
                <DropdownMenuItem key={t.id} onSelect={() => sendTo(t.id)}>
                  {t.title}
                </DropdownMenuItem>
              ))}
              {orchestrators.length > 0 && others.length > 0 && (
                <DropdownMenuLabel>Other tasks</DropdownMenuLabel>
              )}
              {others.map((t) => (
                <DropdownMenuItem key={t.id} onSelect={() => sendTo(t.id)}>
                  {t.title}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {/* The question and its answers at a readable width; the artifacts fill the rest. */}
      <div className="flex w-full max-w-3xl flex-col gap-3">
        {!answered && holder && (
          <div
            data-testid="inbox-holder"
            className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
          >
            <Sparkles className="size-3.5 shrink-0" />
            <span className="flex-1">
              With <span className="font-medium text-foreground">{holder}</span>. It answers here,
              or passes it back to you.
            </span>
            {ask.handedTo && (
              <button type="button" className="hover:text-foreground" onClick={onTakeBack}>
                Take back
              </button>
            )}
          </div>
        )}
        <div className="text-lg font-semibold text-foreground">{ask.question}</div>
        {ask.context && <div className="text-sm text-muted-foreground">{ask.context}</div>}
        {answered && ask.answer ? (
          <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
            <span className="text-muted-foreground">{whoAnswered(ask.answer)}: </span>
            <span className="text-foreground">{ask.answer.text}</span>
          </div>
        ) : fromHook ? (
          <div className="text-xs text-muted-foreground">
            Asked in the agent's own session: answer it there (open the task).
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {ask.options.map((o, i) => (
              <button
                key={o.title}
                type="button"
                disabled={pending}
                data-testid="inbox-option"
                onClick={() => answer(o.title)}
                className="flex items-start gap-3 rounded-md border border-border px-3 py-2 text-left hover:border-ring disabled:opacity-50"
              >
                <span className="mt-0.5 rounded border border-border px-1.5 text-[10px] text-muted-foreground">
                  {i + 1}
                </span>
                <span className="flex flex-col">
                  <span className="text-sm font-medium text-foreground">{o.title}</span>
                  {o.description && (
                    <span className="text-xs text-muted-foreground">{o.description}</span>
                  )}
                </span>
              </button>
            ))}
            <form
              className="flex items-center gap-2 rounded-md border border-border px-3 py-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (own.trim()) answer(own.trim())
              }}
            >
              <span className="rounded border border-border px-1.5 text-[10px] text-muted-foreground">
                {ask.options.length + 1}
              </span>
              <Input
                ref={ownRef}
                value={own}
                onChange={(e) => setOwn(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') e.currentTarget.blur()
                }}
                placeholder={ask.options.length ? 'Or write your own answer…' : 'Your answer…'}
                disabled={pending}
                className="h-7 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
              />
              <Button
                type="submit"
                size="icon"
                variant="ghost"
                aria-label="Answer"
                className="size-7"
                disabled={!own.trim()}
              >
                <Send className="size-3.5" />
              </Button>
            </form>
          </div>
        )}
      </div>
      <AskArtifacts ask={ask} />
    </div>
  )
}

const SIDE_TABS: { id: Exclude<InboxSide, 'none'>; label: string; key: string }[] = [
  { id: 'activity', label: 'Activity', key: 'A' },
  { id: 'chat', label: 'Chat', key: 'C' }
]

/**
 * Beside the card, the asking task: its activity — what its agents reported, so the
 * question has its story — or its agent's real chat (or terminal).
 */
function AskSide({
  ask,
  side,
  isHere,
  place,
  isActive,
  onSide,
  onClose
}: {
  ask: InboxAsk
  side: Exclude<InboxSide, 'none'>
  /** The ask's hub is the one here (else the activity reads its own hub). */
  isHere: boolean
  place: { id: string; label: string }
  isActive: boolean
  onSide: (side: Exclude<InboxSide, 'none'>) => void
  onClose: () => void
}): React.JSX.Element {
  const { isResizing } = useViewContext()
  return (
    <div
      data-inbox-chat={side === 'chat' ? true : undefined}
      data-testid="inbox-side"
      data-side={side}
      className="flex w-[420px] min-w-0 shrink-0 flex-col border-l border-border"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <div role="tablist" className="flex rounded-md bg-muted p-[2px]">
          {SIDE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={side === t.id}
              title={`${t.label} (${t.key})`}
              data-testid={`inbox-side-${t.id}`}
              onClick={() => onSide(t.id)}
              className={cn(
                'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                side === t.id
                  ? 'bg-background text-foreground shadow-sm dark:bg-input/30'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">
          {ask.taskTitle}
        </span>
        <button
          type="button"
          aria-label="Close"
          title="Close"
          className="rounded p-1 text-muted-foreground hover:text-foreground"
          onClick={onClose}
        >
          <X className="size-3.5" />
        </button>
      </div>
      {side === 'chat' ? (
        <div data-testid="inbox-chat" className="relative flex min-h-0 flex-1 flex-col">
          <ViewTaskAgent
            key={ask.taskId}
            taskId={ask.taskId}
            place={place}
            isActive={isActive}
            isResizing={isResizing}
          />
        </div>
      ) : (
        <div data-testid="inbox-activity" className="flex min-h-0 flex-1 flex-col">
          <OnHub hubId={ask.hubId} isHere={isHere}>
            <TaskActivityFeed key={ask.taskId} taskId={ask.taskId} answerHere={false} />
          </OnHub>
        </div>
      )}
    </div>
  )
}

/** The side setting: absent is the activity; before it, `showChat` meant the chat. */
function sideOf(settings: Record<string, unknown>): InboxSide {
  const side = settings.side
  if (INBOX_SIDES.includes(side as InboxSide)) return side as InboxSide
  return settings.showChat === true ? 'chat' : 'activity'
}

type InboxTab = 'all' | 'me' | 'answered'
const TABS: { id: InboxTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'me', label: 'Me' },
  { id: 'answered', label: 'Answered' }
]

/**
 * The list column when its tab holds nothing: faded empty slots, so it still reads as
 * the list. What it means lives once, in the pane beside it (`InboxEmpty`).
 */
function InboxEmptySlots(): React.JSX.Element {
  return (
    <div data-testid="inbox-empty-slots" aria-hidden className="flex flex-col gap-1.5 px-1.5 pt-1">
      {[1, 0.6, 0.3].map((opacity) => (
        <div
          key={opacity}
          style={{ opacity }}
          className="flex flex-col gap-1.5 rounded-md border border-dashed border-border px-2.5 py-2.5"
        >
          <span className="h-2 w-4/5 rounded-full bg-muted" />
          <span className="h-1.5 w-2/5 rounded-full bg-muted/70" />
        </div>
      ))}
    </div>
  )
}

/** The pane's empty state: what the empty tab means, and the tab that holds something. */
function InboxEmpty({
  tab,
  withAgents,
  openCount,
  onTab
}: {
  tab: InboxTab
  /** Open questions agents hold (Me hides them). */
  withAgents: number
  /** Open questions in the view (All's count). */
  openCount: number
  onTab: (tab: InboxTab) => void
}): React.JSX.Element {
  const delegated = tab === 'me' && withAgents > 0
  const Icon = tab === 'answered' ? History : delegated ? Bot : CheckCheck
  const title =
    tab === 'answered' ? 'Nothing answered yet' : delegated ? 'Nothing needs you' : 'All caught up'
  const sub =
    tab === 'answered'
      ? 'Answers you give show up here.'
      : delegated
        ? 'Agents have the rest.'
        : 'No agent is waiting on you.'
  return (
    <div
      data-testid="inbox-empty"
      className="flex h-full flex-col items-center justify-center gap-5 px-6 py-10 text-center"
    >
      <div className="relative flex size-24 items-center justify-center">
        <div className="absolute inset-2 rounded-full bg-primary/10 blur-xl" />
        <div className="absolute inset-0 rounded-full border border-dashed border-border" />
        <div className="absolute inset-3 rounded-full border border-border/60" />
        <div className="relative flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/25">
          <Icon className="size-5" />
        </div>
      </div>
      <div className="flex max-w-sm flex-col gap-1.5">
        <div className="text-base font-semibold text-foreground">{title}</div>
        <div className="text-sm text-balance text-muted-foreground">{sub}</div>
      </div>
      {delegated ? (
        <Button size="sm" variant="outline" onClick={() => onTab('all')}>
          Show all {withAgents}
        </Button>
      ) : tab === 'answered' ? (
        openCount > 0 && (
          <Button size="sm" variant="outline" onClick={() => onTab('all')}>
            Back to {openCount} open
          </Button>
        )
      ) : null}
    </div>
  )
}

/** A group's header in All: what it holds and how many. */
function GroupHeader({
  label,
  count,
  hot
}: {
  label: string
  count: number
  hot?: boolean
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-1.5 px-2.5 pt-3 pb-1 text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
      {label}
      <CountBadge count={count} hot={hot} />
    </div>
  )
}

function CountBadge({ count, hot }: { count: number; hot?: boolean }): React.JSX.Element {
  return (
    <span
      className={cn(
        'min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-medium tracking-normal tabular-nums',
        hot && count > 0
          ? 'bg-primary text-primary-foreground'
          : 'bg-muted-foreground/15 text-muted-foreground'
      )}
    >
      {count}
    </span>
  )
}

/** Hubs too old to have questions: named, so the user knows which one to update. */
function HubsTooOld({ hubIds }: { hubIds: string[] }): React.JSX.Element {
  const fed = useFederationOrNull()
  const names = hubIds.map((id) => fed?.hubs.find((h) => h.id === id)?.label ?? 'This hub')
  const one = names.length === 1
  return (
    <div
      data-testid="hub-too-old"
      className="m-2 flex gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground"
    >
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <span>
        <span className="font-medium text-foreground">{names.join(', ')}</span>{' '}
        {one ? 'needs' : 'need'} an update to show {one ? 'its' : 'their'} questions.
      </span>
    </div>
  )
}

export function InboxPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const host = useLayoutHost()
  const { viewId } = useViewContext()
  const inView = useViewTaskFilter()
  const [tab, setTab] = useState<InboxTab>('all')
  const [picked, setPicked] = useState<string | null>(null)
  // An ask opened from elsewhere (the Timeline's Answer, the Tasks panel's Asks, a Map
  // dot): show it.
  const focus = useInboxFocusRequest(viewId)
  const [shownFocus, setShownFocus] = useState(0)
  if (focus && focus.seq !== shownFocus) {
    setShownFocus(focus.seq)
    setTab('all')
    setPicked(focus.askId)
  }
  useEffect(() => {
    if (focus) consumeInboxFocus(focus.seq)
  }, [focus])
  const [sendOpen, setSendOpen] = useState(false)
  const ownRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const side = sideOf(instance.settings)
  const setSide = (next: InboxSide): void =>
    host.panels.updateInstanceSettings(panelId, {
      side: next === 'activity' ? undefined : next,
      showChat: undefined
    })
  const toggleSide = (s: Exclude<InboxSide, 'none'>): void => setSide(side === s ? 'none' : s)
  // Every hub's questions (a view shows every hub's tasks), each tagged with its hub;
  // a hub older than reports is never asked.
  const hubs = useHubClients()
  const open = useOpenAsksAcrossHubs()
  const answered = useAcrossHubs({
    name: 'reports.asks',
    input: ANSWERED,
    feature: 'task-reports',
    read: (client) => client.reports.asks.query(ANSWERED),
    enabled: tab === 'answered'
  })
  const refresh = (): void => void invalidateAcrossHubs()
  // An answer (or a forward) goes to the question's own hub.
  const add = useMutation({
    mutationFn: ({ hubId, ...input }: AddReportInput & { hubId: string }) => {
      const hub = hubs.find((h) => h.hubId === hubId) ?? hubs[0]
      return hub.client.reports.add.mutate(input)
    },
    onSettled: refresh
  })
  // The view's project and Show (Configure view) decide which tasks' questions show. An
  // answered one was a question too: Show › Needs me keeps the history of them.
  const inAsks = (asks: InboxAsk[]): InboxAsk[] =>
    asks.filter((a) => inView(a.taskId, { projectId: a.projectId, asking: true }))
  const openAsks = inAsks((open.data ?? []) as InboxAsk[])
  const tooOld = open.tooOld.length
  // Open ones split by who has them: you, or an agent (an orchestrator, or one you
  // sent it to). All lists yours first, so the keys walk the list as it reads.
  const mine = openAsks.filter((a) => !holderOf(a))
  const withAgents = openAsks.filter((a) => holderOf(a))
  const isOpen = tab !== 'answered'
  const list =
    tab === 'all'
      ? [...mine, ...withAgents]
      : tab === 'me'
        ? mine
        : inAsks((answered.data ?? []) as InboxAsk[])
  const current = list.find((a) => a.id === picked) ?? list[0] ?? null
  const answerable = isOpen && !!current && current.source !== 'hook'

  const pick = (id: string): void => {
    setPicked(id)
    setSendOpen(false)
  }
  const answer = (ask: InboxAsk, text: string): void =>
    add.mutate({
      hubId: ask.hubId,
      taskId: ask.taskId,
      report: { type: 'answer', ref: ask.id, text }
    })

  const row = (a: InboxAsk): React.JSX.Element => {
    const holder = isOpen ? holderOf(a) : null
    return (
      <button
        key={a.id}
        type="button"
        data-testid="inbox-row"
        data-ask-id={a.id}
        data-selected={current?.id === a.id ? 'true' : undefined}
        onClick={() => pick(a.id)}
        className={cn(
          'flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-left',
          current?.id === a.id ? 'bg-accent' : 'hover:bg-accent/50'
        )}
      >
        <span className="line-clamp-2 text-sm text-foreground">{a.question}</span>
        <span className="flex gap-2 text-[11px] text-muted-foreground">
          <span className="truncate">{a.taskTitle}</span>
          {holder && (
            <span data-testid="inbox-row-holder" className="shrink-0 rounded bg-muted px-1">
              with {holder}
            </span>
          )}
          <span className="ml-auto shrink-0">
            {isOpen
              ? waited(a.createdAt)
              : a.answer
                ? formatDistanceToNowStrict(parseISO(a.answer.createdAt))
                : ''}
          </span>
        </span>
      </button>
    )
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
    const target = e.target as Element
    // The chat beside the card is the agent's: its keys are its own.
    if (isTextEntryElement(target) || target.closest('[data-inbox-chat], .xterm')) return
    const at = current ? list.indexOf(current) : -1
    const key = e.key
    if (key === 'ArrowDown' || key === 'j' || key === 'ArrowUp' || key === 'k') {
      const step = key === 'ArrowDown' || key === 'j' ? 1 : -1
      const next = list[Math.min(Math.max(at + step, 0), list.length - 1)]
      if (next) {
        pick(next.id)
        listRef.current
          ?.querySelector(`[data-ask-id="${next.id}"]`)
          ?.scrollIntoView({ block: 'nearest' })
      }
    } else if (/^[1-9]$/.test(key) && answerable && current) {
      const n = Number(key)
      if (n <= current.options.length) {
        if (!add.isPending) answer(current, current.options[n - 1].title)
      } else if (n === current.options.length + 1) ownRef.current?.focus()
      else return
    } else if ((key === 'd' || key === 'D') && answerable) {
      setSendOpen(true)
    } else if ((key === 'c' || key === 'C') && current) {
      toggleSide('chat')
    } else if ((key === 'a' || key === 'A') && current) {
      toggleSide('activity')
    } else if ((key === 'o' || key === 'O') && current) {
      openTask(current.taskId)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <PanelFrame
      kind="inbox"
      panelId={panelId}
      testId="view-inbox-panel"
      className="flex overflow-hidden"
    >
      {/* Keys work anywhere in the panel but a field; the root takes focus on click. */}
      <div
        tabIndex={-1}
        data-testid="inbox-keys"
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 outline-none"
      >
        <div className="flex w-72 shrink-0 flex-col border-r border-border">
          <div className="p-2">
            <div role="tablist" className="flex rounded-lg bg-muted p-[3px]">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  data-testid={`inbox-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                    tab === t.id
                      ? 'bg-background text-foreground shadow-sm dark:bg-input/30'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t.label}
                  {open.data && t.id !== 'answered' && (
                    <span data-testid={`inbox-count-${t.id}`} className="contents">
                      <CountBadge
                        count={t.id === 'all' ? openAsks.length : mine.length}
                        hot={t.id === 'me'}
                      />
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
            {list.length === 0 && <InboxEmptySlots />}
            {tab === 'all' ? (
              <>
                {mine.length > 0 && (
                  <div data-testid="inbox-group-you">
                    <GroupHeader label="Needs you" count={mine.length} hot />
                    {mine.map(row)}
                  </div>
                )}
                {withAgents.length > 0 && (
                  <div data-testid="inbox-group-agents">
                    <GroupHeader label="With agents" count={withAgents.length} />
                    {withAgents.map(row)}
                  </div>
                )}
              </>
            ) : (
              list.map(row)
            )}
          </div>
          {tooOld > 0 && <HubsTooOld hubIds={open.tooOld} />}
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          {current ? (
            // The card talks to the question's hub (handoff targets, its chat, artifacts).
            <OnHub hubId={current.hubId} isHere={current.hubId === hubs[0].hubId}>
              <AskCard
                key={current.id}
                ask={current}
                answered={!isOpen}
                pending={add.isPending}
                onAnswer={(text) => answer(current, text)}
                onTakeBack={() =>
                  add.mutate({
                    hubId: current.hubId,
                    taskId: current.taskId,
                    report: { type: 'forward', ref: current.id }
                  })
                }
                ownRef={ownRef}
                sendOpen={sendOpen}
                onSendOpenChange={setSendOpen}
                side={side}
                onToggleSide={toggleSide}
                onChanged={refresh}
              />
            </OnHub>
          ) : (
            <InboxEmpty
              tab={tab}
              withAgents={withAgents.length}
              openCount={openAsks.length}
              onTab={setTab}
            />
          )}
        </div>
      </div>
      {side !== 'none' && current && (
        <AskSide
          ask={current}
          side={side}
          isHere={current.hubId === hubs[0].hubId}
          place={{ id: `view:${viewId}:${panelId}:chat`, label: 'the Inbox' }}
          isActive={!!host.isActive}
          onSide={setSide}
          onClose={() => setSide('none')}
        />
      )}
    </PanelFrame>
  )
}
