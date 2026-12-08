import { Suspense, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { differenceInMinutes, formatDistanceToNowStrict, parseISO } from 'date-fns'
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  History,
  MessageSquare,
  PanelLeft,
  Send,
  Sparkles,
  X
} from 'lucide-react'
import { INBOX_SIDES, statusLine, type DerivedAsk, type InboxSide } from '@slayzone/task-contracts'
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
import { RefScopeContext, RefText } from '@slayzone/refs/client'
import { HubScope, useFederationOrNull } from '@slayzone/transport/client'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import { PanelLoadingSkeleton } from '../PanelLoadingSkeleton'
import { getTaskPanels, useTaskArtifacts, type ArtifactsPanelHandle } from '../panels/registry'
import { sendTaskPaneEvent } from '../taskPaneEvents'
import { InboxTaskCards, useTaskReports } from './InboxTaskCards'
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
 * here; the answer goes into the asking agent's session.
 *
 * One question at a time, as a card in the middle: a queue bar over it (where it is in
 * the list, ‹ ›), the list itself left of it (L hides it). The card: the question, a brief
 * (the task's latest status, the ask's context), the options — the highlighted one
 * unfolds the artifacts the ask references (or, when it names none, the task's own).
 * Beside it, the asking task's todos and story as cards (A), or its chat (C).
 *
 * Keys (focus in the panel, not in a field): j/k move between asks, ↑/↓ the highlighted
 * option, ↵ answers with it, 1–9 picks an option (the number after the last one: your
 * own answer), D sends it to an agent, A shows the task's activity, C its chat, L the
 * list, O opens the task.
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

type AskArtifactRefs = ReturnType<typeof askContextArtifacts<{ id: string; title: string }>>

/**
 * The ask's artifacts in their own card beside the question: the task's own Artifacts
 * panel (sidebar and viewer, read-only, its open file and sidebar kept here, not on the
 * task), opened on the first artifact the ask names — or, when it names none, the one
 * its text mentions first, else the newest (`askContextArtifacts`). The named ones are
 * chips over it that open them; one that is not the task's is struck. ↗ opens the open
 * file in the task's Artifacts panel.
 */
function AskArtifacts({
  ask,
  named,
  refs,
  className
}: AskArtifactRefs & {
  ask: InboxAsk
  className?: string
}): React.JSX.Element {
  const { ArtifactsPanel } = getTaskPanels()
  const panel = useRef<ArtifactsPanelHandle>(null)
  const first = refs.find((r) => r.artifact)?.artifact ?? null
  const firstId = first?.id ?? null
  const [openId, setOpenId] = useState<string | null>(firstId)
  // Until you open another file, the open one follows the ask's first: the task's list
  // can land in steps (and an agent may add one), changing which that is.
  const asked = useRef(firstId)
  const touched = useRef(false)
  useEffect(() => {
    if (touched.current || !firstId || asked.current === firstId) return
    asked.current = firstId
    panel.current?.selectArtifact(firstId)
  }, [firstId])
  const onOpen = (id: string | null): void => {
    setOpenId(id)
    if (id !== asked.current) touched.current = true
  }
  return (
    <div
      data-testid="inbox-artifacts"
      data-named={named ? 'true' : undefined}
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm',
        className
      )}
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <span
          className="shrink-0 px-1 text-[10px] font-medium tracking-wider text-muted-foreground uppercase"
          title={
            named
              ? 'The artifacts the question names'
              : "The question names no artifact: the task's own, the one it mentions first open"
          }
        >
          {named ? 'Named' : 'Task artifacts'}
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {named &&
            refs.map((r) => (
              <button
                key={r.ref}
                type="button"
                data-testid="inbox-artifact-chip"
                data-active={r.artifact && r.artifact.id === openId ? 'true' : undefined}
                disabled={!r.artifact}
                title={
                  r.artifact ? r.artifact.title : `“${r.ref}” is not one of this task's artifacts`
                }
                onClick={() => r.artifact && panel.current?.selectArtifact(r.artifact.id)}
                className={cn(
                  'flex max-w-56 shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px]',
                  r.artifact && r.artifact.id === openId
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                  !r.artifact && 'line-through hover:text-muted-foreground'
                )}
              >
                <FileText className="size-3 shrink-0" />
                <span className="truncate">{r.artifact?.title ?? r.ref}</span>
              </button>
            ))}
        </div>
        {openId && (
          <button
            type="button"
            aria-label="Open in the task"
            title="Opens it in the task's Artifacts panel"
            data-testid="inbox-artifact-open"
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            onClick={() => {
              openTask(ask.taskId)
              sendTaskPaneEvent({
                kind: 'open-artifact',
                payload: { taskId: ask.taskId, artifactId: openId }
              })
            }}
          >
            <ExternalLink className="size-3.5" />
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col" data-testid="inbox-artifact-preview">
        <Suspense fallback={<PanelLoadingSkeleton />}>
          <ArtifactsPanel
            ref={panel}
            taskId={ask.taskId}
            initialActiveArtifactId={first?.id ?? null}
            onActiveArtifactIdChange={onOpen}
            readOnly
          />
        </Suspense>
      </div>
    </div>
  )
}

/**
 * `children` talking to `hubId` (a HubScope), or as they are when it is the hub here.
 * References in them (`@slayzone/refs`) resolve against the question's task and hub.
 */
function OnHub({
  hubId,
  taskId,
  isHere,
  children
}: {
  hubId: string
  taskId: string
  isHere: boolean
  children: React.ReactNode
}): React.ReactNode {
  const scoped = <RefScopeContext value={{ taskId, hubId }}>{children}</RefScopeContext>
  return isHere ? scoped : <HubScope hubId={hubId}>{scoped}</HubScope>
}

/** A key, as the card's hints and options show it. */
function Kbd({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <kbd className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
      {children}
    </kbd>
  )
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
  /** The highlighted option (↑/↓): the artifacts unfold under it. */
  highlighted: number
  /** Questions after this one in the list: drawn as a stack under the card. */
  behind: number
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
  highlighted,
  behind,
  onChanged
}: AskCardProps): React.JSX.Element {
  const trpc = useTRPC()
  const [own, setOwn] = useState('')
  const [moreContext, setMoreContext] = useState(false)
  const fromHook = ask.source === 'hook'
  const holder = holderOf(ask)
  const { headline } = useTaskReports(ask.taskId)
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
  const answering = !answered && !fromHook
  const withOptions = answering && ask.options.length > 0
  // The brief: where the task stands (its newest status report) and why it asks.
  const latest = headline?.text ? statusLine(headline.type, headline.text) : null
  const longContext = (ask.context?.length ?? 0) > 220
  const icon = (
    label: string,
    title: string,
    onClick: () => void,
    Icon: typeof Activity,
    props: { pressed?: boolean; testId?: string } = {}
  ): React.JSX.Element => (
    <Button
      size="icon"
      variant="ghost"
      className={cn('size-7', props.pressed && 'bg-accent text-foreground')}
      aria-label={label}
      title={title}
      aria-pressed={props.pressed}
      data-testid={props.testId}
      onClick={onClick}
    >
      <Icon className="size-3.5" />
    </Button>
  )
  return (
    <div data-testid="inbox-card" className="relative my-auto w-full max-w-[720px] shrink-0">
      {/* The questions after this one, as a stack under it. */}
      {behind > 0 && (
        <div
          aria-hidden
          className="absolute inset-x-3.5 -bottom-1.5 h-3 rounded-b-xl border border-t-0 border-border bg-card opacity-60"
        />
      )}
      {behind > 1 && (
        <div
          aria-hidden
          className="absolute inset-x-7 -bottom-3 h-3 rounded-b-xl border border-t-0 border-border bg-card opacity-30"
        />
      )}
      <div className="relative flex flex-col gap-3.5 rounded-xl border border-border bg-card p-5 pb-3 shadow-sm">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="truncate">{ask.taskTitle}</span>
          <span className="flex-1" />
          {icon('Activity', "The task's activity (A)", () => onToggleSide('activity'), Activity, {
            pressed: side === 'activity',
            testId: 'inbox-activity-toggle'
          })}
          {icon('Chat', 'Chat (C)', () => onToggleSide('chat'), MessageSquare, {
            pressed: side === 'chat',
            testId: 'inbox-chat-toggle'
          })}
          {icon('Open task', 'Open task (O)', () => openTask(ask.taskId), ExternalLink)}
          {answering && (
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
        <div className="text-lg leading-snug font-semibold text-foreground">
          <RefText text={ask.question} />
        </div>
        {(latest || ask.context) && (
          <div
            data-testid="inbox-brief"
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg bg-muted/40 px-3.5 py-2.5 text-[13px]"
          >
            {latest && (
              <>
                <span className="pt-px text-[10px] tracking-wider text-muted-foreground uppercase">
                  Latest
                </span>
                <span className="text-foreground">
                  <RefText text={latest} />
                </span>
              </>
            )}
            {ask.context && (
              <>
                <span className="pt-px text-[10px] tracking-wider text-muted-foreground uppercase">
                  Context
                </span>
                <span className="text-foreground">
                  <span className={cn(longContext && !moreContext && 'line-clamp-3')}>
                    <RefText text={ask.context} />
                  </span>
                  {longContext && (
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => setMoreContext((m) => !m)}
                    >
                      {moreContext ? 'Less' : 'More'}
                    </button>
                  )}
                </span>
              </>
            )}
          </div>
        )}
        {answered && ask.answer ? (
          <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
            <span className="text-muted-foreground">{whoAnswered(ask.answer)}: </span>
            <span className="text-foreground">
              <RefText text={ask.answer.text} />
            </span>
          </div>
        ) : fromHook ? (
          <div className="text-xs text-muted-foreground">
            Asked in the agent's own session: answer it there (open the task).
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {ask.options.map((o, i) => {
              const on = i === highlighted
              return (
                <button
                  key={`option-${o.title}`}
                  type="button"
                  disabled={pending}
                  data-testid="inbox-option"
                  data-highlighted={on ? 'true' : undefined}
                  onClick={() => answer(o.title)}
                  className={cn(
                    'flex items-start gap-3 rounded-lg border px-3 py-2 text-left disabled:opacity-50',
                    on ? 'border-ring bg-accent/50' : 'border-border hover:border-ring'
                  )}
                >
                  <span className="mt-0.5">
                    <Kbd>{i + 1}</Kbd>
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium text-foreground">{o.title}</span>
                    {o.description && (
                      <span className={cn('text-xs text-muted-foreground', !on && 'line-clamp-2')}>
                        {o.description}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
            <form
              className="flex items-center gap-3 rounded-lg border border-border px-3 py-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (own.trim()) answer(own.trim())
              }}
            >
              <Kbd>{ask.options.length + 1}</Kbd>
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
        <div
          data-testid="inbox-keys-hint"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2.5 text-[11px] text-muted-foreground"
        >
          {withOptions && (
            <>
              <span className="flex items-center gap-1">
                <Kbd>1</Kbd>–<Kbd>{ask.options.length + 1}</Kbd>answer
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
                <Kbd>↵</Kbd>highlight, answer
              </span>
            </>
          )}
          <span className="flex items-center gap-1">
            <Kbd>J</Kbd>
            <Kbd>K</Kbd>next ask
          </span>
          {answering && (
            <span className="flex items-center gap-1">
              <Kbd>D</Kbd>send to agent
            </span>
          )}
          <span className="flex items-center gap-1">
            <Kbd>A</Kbd>activity
          </span>
          <span className="flex items-center gap-1">
            <Kbd>C</Kbd>chat
          </span>
          <span className="flex items-center gap-1">
            <Kbd>L</Kbd>list
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * The question card and, beside it, its artifacts' own card filling the height. With
 * none, the card alone, in the middle. The card centres in its column; taller, it scrolls.
 */
function AskStage({ ask, card }: { ask: InboxAsk; card: React.ReactNode }): React.JSX.Element {
  const { artifacts } = useTaskArtifacts(ask.taskId)
  const refs = askContextArtifacts(ask, artifacts)
  const withArtifacts = refs.refs.length > 0
  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4 p-5">
      <div
        className={cn(
          'flex min-w-0 flex-col items-center overflow-y-auto px-1 pb-4',
          withArtifacts ? 'w-[min(600px,50%)] shrink-0' : 'flex-1'
        )}
      >
        {card}
      </div>
      {withArtifacts && (
        <AskArtifacts key={ask.id} ask={ask} {...refs} className="min-w-0 flex-1" />
      )}
    </div>
  )
}

const SIDE_TABS: { id: Exclude<InboxSide, 'none'>; label: string; key: string }[] = [
  { id: 'activity', label: 'Activity', key: 'A' },
  { id: 'chat', label: 'Chat', key: 'C' }
]

/**
 * Beside the card, the asking task: its activity — its todos and its story (what its
 * agents reported), as cards — or its agent's real chat (or terminal).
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
      className={cn(
        'flex min-w-0 shrink-0 flex-col',
        side === 'chat' ? 'w-[420px] border-l border-border' : 'w-80'
      )}
    >
      <div
        className={cn(
          'flex h-9 shrink-0 items-center gap-1 px-2',
          side === 'chat' && 'border-b border-border'
        )}
      >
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
        <div
          data-testid="inbox-activity"
          className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-1 pb-3"
        >
          <OnHub hubId={ask.hubId} taskId={ask.taskId} isHere={isHere}>
            <InboxTaskCards key={ask.taskId} taskId={ask.taskId} askId={ask.id} />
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
  const showList = instance.settings.list !== false
  const toggleList = (): void =>
    host.panels.updateInstanceSettings(panelId, { list: showList ? false : undefined })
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
  const at = current ? list.indexOf(current) : -1
  const answerable = isOpen && !!current && current.source !== 'hook'
  // The highlighted option, per ask: a new ask starts on its first.
  const [highlight, setHighlight] = useState<{ askId: string; at: number } | null>(null)
  const highlighted =
    current && highlight?.askId === current.id
      ? Math.min(highlight.at, Math.max(current.options.length - 1, 0))
      : 0

  const pick = (id: string): void => {
    setPicked(id)
    setSendOpen(false)
  }
  const step = (by: number): void => {
    const next = list[Math.min(Math.max(at + by, 0), list.length - 1)]
    if (!next) return
    pick(next.id)
    listRef.current
      ?.querySelector(`[data-ask-id="${next.id}"]`)
      ?.scrollIntoView({ block: 'nearest' })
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
    const key = e.key
    const options = answerable && current ? current.options.length : 0
    if (key === 'j' || key === 'J' || key === 'k' || key === 'K') {
      step(key === 'j' || key === 'J' ? 1 : -1)
    } else if ((key === 'ArrowDown' || key === 'ArrowUp') && current && options > 0) {
      const by = key === 'ArrowDown' ? 1 : options - 1
      setHighlight({ askId: current.id, at: (highlighted + by) % options })
    } else if (key === 'Enter' && current && options > 0 && !target.closest('button')) {
      if (!add.isPending) answer(current, current.options[highlighted].title)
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
    } else if (key === 'l' || key === 'L') {
      toggleList()
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  const tabs = (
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
            'flex items-center justify-center gap-1.5 rounded-md px-2.5 py-0.5 text-xs font-medium transition-colors',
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
  )

  return (
    <PanelFrame
      kind="inbox"
      panelId={panelId}
      testId="view-inbox-panel"
      className="flex flex-col overflow-hidden"
    >
      {/* Keys work anywhere in the panel but a field; the root takes focus on click. */}
      <div
        tabIndex={-1}
        data-testid="inbox-keys"
        onKeyDown={onKeyDown}
        className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
      >
        {/* The queue: which questions, and where the shown one is among them. */}
        <div
          data-testid="inbox-queue"
          data-panel-header
          className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2 text-xs text-muted-foreground"
        >
          <Button
            size="icon"
            variant="ghost"
            className={cn('size-7', showList && 'bg-accent text-foreground')}
            aria-label="List"
            title="List (L)"
            aria-pressed={showList}
            data-testid="inbox-list-toggle"
            onClick={toggleList}
          >
            <PanelLeft className="size-3.5" />
          </Button>
          {tabs}
          {current && (
            <>
              <span className="mx-1 h-4 w-px bg-border" />
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label="Previous"
                title="Previous (K)"
                disabled={at <= 0}
                onClick={() => step(-1)}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label="Next"
                title="Next (J)"
                disabled={at >= list.length - 1}
                onClick={() => step(1)}
              >
                <ChevronRight className="size-3.5" />
              </Button>
              <span className="tabular-nums">
                <span className="font-medium text-foreground">{at + 1}</span> of {list.length}
              </span>
              {list.length <= 16 && (
                <span className="flex items-center gap-1">
                  {list.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      aria-label={a.question}
                      title={a.question}
                      onClick={() => pick(a.id)}
                      className={cn(
                        'h-1.5 rounded-full transition-all',
                        a.id === current.id
                          ? 'w-4 bg-primary'
                          : 'w-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/60'
                      )}
                    />
                  ))}
                </span>
              )}
              <span className="flex-1" />
              {isOpen && <span className="shrink-0">waiting {waited(current.createdAt)}</span>}
            </>
          )}
        </div>
        <div className="flex min-h-0 flex-1">
          {showList && (
            <div className="flex w-72 shrink-0 flex-col border-r border-border">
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
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            {!showList && tooOld > 0 && <HubsTooOld hubIds={open.tooOld} />}
            {current ? (
              // The card talks to the question's hub (handoff targets, its chat, artifacts).
              <OnHub
                hubId={current.hubId}
                taskId={current.taskId}
                isHere={current.hubId === hubs[0].hubId}
              >
                <AskStage
                  ask={current}
                  card={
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
                      highlighted={highlighted}
                      behind={list.length - 1 - at}
                      onChanged={refresh}
                    />
                  }
                />
              </OnHub>
            ) : (
              <div className="flex w-full flex-1">
                <InboxEmpty
                  tab={tab}
                  withAgents={withAgents.length}
                  openCount={openAsks.length}
                  onTab={setTab}
                />
              </div>
            )}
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
        </div>
      </div>
    </PanelFrame>
  )
}
