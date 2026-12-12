import { useState } from 'react'
import { FolderInput } from 'lucide-react'

interface ComposerFolderMoveProps {
  /** The move that waits (`ChatTimelineState.pendingMove`); null: none. */
  move: { from: string; to: string } | null
  /** What still runs, so the move waits: the turn, background sub-agents, commands,
   *  a question to the user (a terminal agent's; a chat's prompt ends its turn). */
  turn: boolean
  question?: boolean
  subAgents: number
  jobs: number
  /** Move now, stopping what runs. */
  onMoveNow: () => Promise<unknown>
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The task's folder changed (a worktree linked or unlinked) while the agent
 * worked: it moves there once its work ends — never killing it unasked. Says
 * where and what it waits for; "Move now" moves at once, stopping that work.
 */
export function ComposerFolderMove({
  move,
  turn,
  question = false,
  subAgents,
  jobs,
  onMoveNow
}: ComposerFolderMoveProps) {
  const [moving, setMoving] = useState(false)
  if (!move) return null
  const waitsFor = [
    ...(turn ? ['the turn'] : []),
    ...(question ? ['your answer'] : []),
    ...(subAgents ? [plural(subAgents, 'sub-agent')] : []),
    ...(jobs ? [plural(jobs, 'background job')] : [])
  ]
  const folder = move.to.split(/[\\/]/).filter(Boolean).at(-1) ?? move.to
  const moveNow = () => {
    if (moving) return
    setMoving(true)
    onMoveNow().then(
      () => setMoving(false),
      () => setMoving(false)
    )
  }
  return (
    <div
      data-testid="composer-folder-move"
      title={`${move.from} → ${move.to}`}
      className="mb-2 flex w-full min-w-0 items-center gap-2 rounded-md border border-border/50 bg-muted/10 px-2 py-1 text-2xs leading-4 text-muted-foreground"
    >
      <FolderInput className="size-3 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 truncate">
        Moves to <span className="font-mono text-foreground">{folder}</span> after{' '}
        {waitsFor.length > 0 ? waitsFor.join(', ') : 'the running work'}
      </span>
      <button
        type="button"
        onClick={moveNow}
        disabled={moving}
        className="ml-auto shrink-0 rounded-md border border-border px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
      >
        Move now
      </button>
    </div>
  )
}
