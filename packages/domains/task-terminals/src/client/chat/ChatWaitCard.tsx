import { Check, Circle, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  chatWaitMessage,
  type ChatAgentRestoreProgress,
  type ChatAvailability
} from '@slayzone/terminal-contracts'
import { cn } from '@slayzone/ui'

/** What a chat waiting on its computer knows: the hub's answer and its age. */
export interface ChatWait {
  status: ChatAvailability
  /** ms since the hub answered: elapsed times count on between its answers. */
  sinceAnswerMs: number
}

type StepState = 'done' | 'active' | 'pending'

const RECOVERY_STEP: Record<string, string> = {
  checking: 'Checking chats',
  moving: 'Moving chats',
  syncing: 'Syncing chat history',
  finishing: 'Finishing up'
}

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000)
  if (s < 1) return ''
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

function thisChat(restore: ChatAgentRestoreProgress): string {
  switch (restore.state) {
    case 'starting':
      return 'This one is starting now'
    case 'started':
      return 'This one is running'
    case 'failed':
      return "This one didn't start"
    default:
      return restore.ahead
        ? `${restore.ahead} ${restore.ahead === 1 ? 'agent' : 'agents'} ahead of this one`
        : 'This one is next'
  }
}

/**
 * The chat's place while it waits on its computer: connecting, recovering its chats,
 * and (during the hub's boot restore) agents started so far and this one's place.
 */
export function ChatWaitCard({ wait }: { wait: ChatWait }) {
  const { status, sinceAnswerMs } = wait
  const progress = status.waitProgress
  const restore = status.agentRestore
  const name = status.computer?.name ?? 'its computer'
  const elapsed = progress ? formatElapsed(progress.elapsedMs + Math.max(0, sinceAnswerMs)) : ''
  const starting = progress?.phase === 'starting'
  const recovery =
    progress?.phase === 'recovering'
      ? progress.step === 'moving' && progress.total
        ? `Moving chats ${progress.done ?? 0} of ${progress.total}`
        : (RECOVERY_STEP[progress.step ?? 'checking'] ?? 'Checking chats')
      : 'Recover chats'
  const agentsDone = restore ? restore.done >= restore.total : false
  return (
    <div
      role="status"
      aria-label={chatWaitMessage(status, sinceAnswerMs)}
      className="flex h-full items-center justify-center p-6"
    >
      <div className="w-full max-w-xs rounded-lg border border-border bg-surface-1 p-4 shadow-sm">
        <p className="text-sm font-medium text-foreground">Getting this chat ready</p>
        <ol className="mt-3 space-y-2.5">
          <Step
            state={starting ? 'active' : 'done'}
            label={starting ? `Starting ${name}` : `Connected to ${name}`}
            meta={starting ? elapsed : undefined}
          />
          <Step
            state={starting ? 'pending' : 'active'}
            label={recovery}
            meta={starting ? undefined : elapsed}
          />
          {restore && (
            <Step
              state={agentsDone ? 'done' : 'active'}
              label="Starting agents"
              meta={`${Math.min(restore.done, restore.total)} of ${restore.total}`}
            >
              <div
                className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={restore.total}
                aria-valuenow={restore.done}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
                  style={{
                    width: `${restore.total ? (100 * Math.min(restore.done, restore.total)) / restore.total : 0}%`
                  }}
                />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{thisChat(restore)}</p>
            </Step>
          )}
        </ol>
      </div>
    </div>
  )
}

function Step({
  state,
  label,
  meta,
  children
}: {
  state: StepState
  label: string
  meta?: string
  children?: ReactNode
}) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
        {state === 'done' ? (
          <Check aria-hidden className="size-3.5 text-muted-foreground" />
        ) : state === 'active' ? (
          <LoaderCircle
            aria-hidden
            className="size-3.5 animate-spin text-foreground motion-reduce:animate-none"
          />
        ) : (
          <Circle aria-hidden className="size-2.5 text-muted-foreground/50" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span
            className={cn(
              'truncate',
              state === 'active'
                ? 'text-foreground'
                : state === 'done'
                  ? 'text-muted-foreground'
                  : 'text-muted-foreground/60'
            )}
          >
            {label}
          </span>
          {meta ? (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{meta}</span>
          ) : null}
        </div>
        {children}
      </div>
    </li>
  )
}
