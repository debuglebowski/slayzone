import { useState, type ReactNode } from 'react'
import { CircleHelp, FolderInput, GitBranch } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'

interface ComposerFolderMoveProps {
  /** The move that waits (`ChatTimelineState.pendingMove`); null: none. */
  move: { from: string; to: string } | null
  /** What still runs, so the move waits: the turn, background sub-agents, commands,
   *  a question to the user (a terminal agent's; a chat's prompt ends its turn). */
  turn: boolean
  question?: boolean
  subAgents: number
  jobs: number
  /** Schedules the agent set (they live in its process: a restart deletes them). */
  schedules?: number
  /** Move now, stopping what runs. */
  onMoveNow: () => Promise<unknown>
  /** The task's worktree is the new folder (it was just linked): the card says so
   *  and offers Unlink, which undoes the link so the agent stays where it runs. */
  worktree?: { onUnlink: () => Promise<unknown> }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
const joinAnd = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

const Folder = ({ children }: { children: ReactNode }) => (
  <span className="font-mono text-foreground">{children}</span>
)

/** One busy flag per button: a click runs its action once, until it settles. */
function useOnce(action: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const run = () => {
    if (busy) return
    setBusy(true)
    action().then(
      () => setBusy(false),
      () => setBusy(false)
    )
  }
  return [busy, run] as const
}

/**
 * The task's folder changed (a worktree linked or unlinked) while the agent
 * worked: it restarts there once its work ends — never killing it unasked. The
 * card says where it runs until then and what it waits for; "Restart there now"
 * moves at once, stopping that work; Unlink undoes a worktree link; "?" explains.
 */
export function ComposerFolderMove({
  move,
  turn,
  question = false,
  subAgents,
  jobs,
  schedules = 0,
  onMoveNow,
  worktree
}: ComposerFolderMoveProps) {
  const [moving, moveNow] = useOnce(onMoveNow)
  const [unlinking, unlink] = useOnce(() => worktree?.onUnlink() ?? Promise.resolve())
  if (!move) return null
  const from = folderName(move.from)
  const to = folderName(move.to)
  const there = worktree ? 'in the worktree' : 'there'
  const work = [
    ...(turn ? ['this reply'] : []),
    ...(subAgents ? [`its ${plural(subAgents, 'sub-agent')}`] : []),
    ...(jobs ? [`its ${plural(jobs, 'background job')}`] : [])
  ]
  const keep =
    schedules > 0
      ? `keeps ${schedules === 1 ? 'its schedule' : `its ${schedules} schedules`} until done`
      : null
  const waitsFor =
    [work.length > 0 ? `finishes ${joinAnd(work)}` : null, keep].filter(Boolean).join(' and ') ||
    'finishes its running work'
  // What a restart now ends: short on the button, long in the help.
  const stops = question
    ? { short: 'drops question', long: 'Drops its question' }
    : turn
      ? { short: 'stops reply', long: 'Stops the reply' }
      : work.length > 0
        ? { short: 'stops background work', long: 'Stops its background work' }
        : schedules > 0
          ? {
              short: schedules === 1 ? 'deletes schedule' : 'deletes schedules',
              long: schedules === 1 ? 'Deletes its schedule' : 'Deletes its schedules'
            }
          : { short: 'stops running work', long: 'Stops its running work' }
  const busy = moving || unlinking
  return (
    <div
      data-testid="composer-folder-move"
      title={`${move.from} → ${move.to}`}
      className="mb-2 flex w-full min-w-0 items-center gap-2.5 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-2"
    >
      {worktree ? (
        <GitBranch className="size-4 shrink-0 text-warning" aria-hidden="true" />
      ) : (
        <FolderInput className="size-4 shrink-0 text-warning" aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs text-foreground">
          {worktree ? 'Worktree linked' : 'Folder changed'}: <Folder>{to}</Folder>
        </div>
        <div className="truncate text-2xs text-muted-foreground">
          {question ? (
            <>
              The agent waits for your answer in <Folder>{from}</Folder>, then restarts {there}.
            </>
          ) : (
            <>
              The agent {waitsFor} in <Folder>{from}</Folder>, then restarts {there}.
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={moveNow}
          disabled={busy}
          className="whitespace-nowrap rounded-md border border-destructive/45 px-2 py-0.5 text-2xs text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
        >
          Restart there now <span className="ml-0.5 text-muted-foreground">{stops.short}</span>
        </button>
        {worktree && (
          <button
            type="button"
            onClick={unlink}
            disabled={busy}
            className="whitespace-nowrap rounded-md border border-border px-2 py-0.5 text-2xs text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            Unlink
          </button>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="How this works"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
            >
              <CircleHelp className="size-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            className="w-[340px] p-3 text-xs leading-relaxed"
            data-testid="composer-folder-move-help"
          >
            <div className="mb-2 font-semibold">Why the agent waits</div>
            <ul className="mb-2 list-disc space-y-1 pl-4 text-muted-foreground">
              <li>
                The agent runs in one folder. To work in{' '}
                {worktree ? 'the worktree' : 'the new folder'}, it restarts there.
              </li>
              <li>
                {turn && !question
                  ? 'Restarting now would stop the reply it is writing, so it waits for the reply to end.'
                  : 'Restarting now would stop what it is doing, so it waits for that to end.'}
              </li>
              <li>The conversation carries over. Files are not moved or copied.</li>
            </ul>
            <div className="flex flex-col gap-2 border-t border-border/60 pt-2">
              <div>
                <div className="font-medium text-foreground">Restart there now</div>
                <div className="text-2xs text-muted-foreground">
                  {stops.long} and restarts in <Folder>{to}</Folder>.
                </div>
              </div>
              {worktree && (
                <div>
                  <div className="font-medium text-foreground">Unlink</div>
                  <div className="text-2xs text-muted-foreground">
                    No restart. The agent stays in <Folder>{from}</Folder>.
                  </div>
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
