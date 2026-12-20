import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { LoaderCircle } from 'lucide-react'
import { primedQuery } from '@slayzone/transport/client'
import { chatViewOf } from '@slayzone/terminal/client'
import { useTRPC, useTRPCClient } from '../trpc'
import { useNow, useStableCallback } from '@slayzone/ui'
import { ChatWaitCard, type ChatWait } from './ChatWaitCard'
import { chatRestorationQueueFor, type ChatRestorationTicket } from './chat-restoration-queue'
import { trackChatLoading } from './chat-loading'
import { ChatLoadingState } from './ChatLoadingState'

const ChatRestorationContext = createContext<ChatRestorationTicket | null>(null)
type ComputerReadiness = 'checking' | 'waiting' | 'ready'
const untracked = <T,>(work: Promise<T>): Promise<T> => work

type Admission = { ticket: ChatRestorationTicket | null; ready: boolean }
const EMPTY_ADMISSION: Admission = { ticket: null, ready: false }

/** Allocate after commit, publish through an external store, dispose on unmount. */
function createAdmission(target: { client: object; taskId: string; tabId: string }) {
  let ticket: ChatRestorationTicket | null = null
  let state = EMPTY_ADMISSION
  let off: (() => void) | undefined
  const listeners = new Set<() => void>()
  const publish = () => {
    const ready = ticket?.ready() ?? false
    if (state.ticket === ticket && state.ready === ready) return
    state = { ticket, ready }
    for (const cb of [...listeners]) cb()
  }
  const stop = () => {
    off?.()
    off = undefined
    ticket?.cancel()
    ticket = null
    publish()
  }
  return {
    snapshot: () => state,
    subscribe(cb: () => void) {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    start(active: boolean) {
      if (ticket) return
      ticket = chatRestorationQueueFor(target.client).enqueue(active)
      off = ticket.subscribe(publish)
      publish()
    },
    setActive(active: boolean) {
      ticket?.setActive(active)
    },
    defer() {
      if (ticket && !ticket.ready()) stop()
    },
    stop
  }
}

export function ChatRestorationBoundary({
  client,
  taskId,
  tabId,
  active,
  computerReadiness = 'ready',
  wait,
  children
}: {
  client: object
  taskId: string
  tabId: string
  active: boolean
  computerReadiness?: ComputerReadiness
  /** While waiting: what the chat waits on (see {@link useChatWait}). */
  wait?: ChatWait | null
  children: ReactNode
}) {
  const initialActive = useStableCallback(() => active)
  const admission = useMemo(
    () => createAdmission({ client, taskId, tabId }),
    [client, taskId, tabId]
  )
  const { ticket, ready } = useSyncExternalStore(
    admission.subscribe,
    admission.snapshot,
    () => EMPTY_ADMISSION
  )
  useEffect(() => () => admission.stop(), [admission])
  useEffect(() => {
    if (computerReadiness === 'ready') admission.start(initialActive())
    else admission.defer()
  }, [admission, computerReadiness, initialActive])
  useEffect(() => admission.setActive(active), [admission, active])
  useEffect(() => {
    if (ready) ticket?.mounted()
  }, [ticket, ready])
  // The history this tab's last panel showed (a remount: the task's page moved between
  // its tab and Slay Mode): the panel shows it at once and refreshes it in place, so it
  // does not wait here — its refresh is one tab's, not a restore's (`useChatSession`).
  const [kept] = useState(() => chatViewOf(client, tabId) !== null)
  const admitted = (ready && ticket !== null) || (kept && computerReadiness !== 'waiting')
  useEffect(() => (!admitted ? trackChatLoading() : undefined), [admitted])
  if (!admitted) {
    if (computerReadiness === 'waiting') {
      if (wait?.status.waitProgress) return <ChatWaitCard wait={wait} />
      return (
        <div
          role="status"
          className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
        >
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Waiting for computer…
        </div>
      )
    }
    // The same loader the history load shows next, in the same box: one loader.
    return (
      <div className="relative h-full w-full">
        <ChatLoadingState />
      </div>
    )
  }
  return (
    <ChatRestorationContext.Provider value={ticket}>{children}</ChatRestorationContext.Provider>
  )
}

/** Resolve metadata outside the history queue. Only known startup waits are retried. */
/** The chat's availability, re-read every 2s while it waits on its computer. */
function useChatAvailability(tabId: string) {
  const trpc = useTRPC()
  const client = useTRPCClient()
  return useQuery({
    // The first read: the page open's answer when one is under way (task/client/taskPage.ts).
    ...primedQuery(
      client,
      'chat.availability',
      { tabId },
      trpc.chat.availability.queryOptions({ tabId })
    ),
    enabled: Boolean(tabId),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: ({ state }) =>
      state.status !== 'error' && state.data?.historyWaiting ? 2_000 : false,
    refetchIntervalInBackground: true
  })
}

/**
 * While the chat waits on its computer: the hub's answer of what it waits on, and
 * its age (re-rendered each second so elapsed times count on). Null otherwise.
 */
export function useChatWait(tabId: string): ChatWait | null {
  const query = useChatAvailability(tabId)
  const data = query.data
  const waiting = Boolean(data?.historyWaiting)
  const now = useNow(1_000, { enabled: waiting })
  if (!data || !waiting) return null
  return { status: data, sinceAnswerMs: now - query.dataUpdatedAt }
}

export function useChatHistoryReadiness(tabId: string): ComputerReadiness {
  const query = useChatAvailability(tabId)
  // Unknown readiness and older hubs use the normal open and its recovery UI.
  if (!tabId || query.isError || query.fetchStatus === 'paused') return 'ready'
  if (query.data?.historyWaiting) return 'waiting'
  return query.isPending ? 'checking' : 'ready'
}

export function useChatHistoryTracker() {
  const ticket = useContext(ChatRestorationContext)
  return ticket?.track ?? untracked
}

const notQueued = (): number | null => null

/** How long this chat waited for its restoration slot (open-timing diagnostic). */
export function useChatRestorationQueuedMs(): () => number | null {
  const ticket = useContext(ChatRestorationContext)
  return ticket?.queuedMs ?? notQueued
}
