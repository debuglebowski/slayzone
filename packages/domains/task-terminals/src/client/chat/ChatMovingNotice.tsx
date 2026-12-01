import { useState } from 'react'
import { ArrowRightLeft, CircleAlert } from 'lucide-react'
import { Button, cn } from '@slayzone/ui'
import type { ChatTaskMove } from './task-move-context'

/**
 * A chat whose task is moving to another computer or hub. Not a failure: the hub
 * refuses every write to the task until the move ends, so the move takes the
 * composer's place — where it goes, what it does now, how far it got — and the chat
 * opens again by itself after (`useChatSession`). A move that stopped on an error
 * offers its retry and cancel here too.
 *
 * `error`: the refused open, if the chat did not open — behind Details.
 */
export function ChatMovingNotice({
  move,
  placement,
  error
}: {
  move: ChatTaskMove
  /** `center`: no history on screen. `bottom`: history stays readable above. */
  placement: 'center' | 'bottom'
  error?: string | null
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const where = move.destination ?? (move.to === 'hub' ? 'another hub' : 'another computer')
  const failed = move.failed !== null
  const fraction = move.bytes
    ? move.bytes.done / Math.max(move.bytes.total, 1)
    : move.progress
      ? move.progress.done / Math.max(move.progress.total, 1)
      : null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="chat-open-moving"
      data-placement={placement}
      className={cn(
        'flex flex-col items-center px-6 text-center',
        placement === 'center'
          ? 'absolute inset-0 z-20 justify-center bg-background'
          : 'shrink-0 border-t bg-surface-1 py-6'
      )}
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-3">
        <div
          className={cn(
            'flex size-10 items-center justify-center rounded-full',
            failed ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
          )}
        >
          {failed ? (
            <CircleAlert aria-hidden className="size-5" />
          ) : (
            <ArrowRightLeft aria-hidden className="size-5 animate-pulse" />
          )}
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-foreground">
            {failed ? `Move to ${where} stopped` : `Moving to ${where}…`}
          </p>
          {move.step && (
            <p className="text-xs text-muted-foreground">
              {move.step}
              {move.progress && !failed && (
                <span className="tabular-nums">
                  {' '}
                  · step {Math.min(move.progress.done + 1, move.progress.total)} of{' '}
                  {move.progress.total}
                </span>
              )}
            </p>
          )}
        </div>
        {fraction !== null && !failed && (
          <div
            role="progressbar"
            aria-label="Move progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fraction * 100)}
            className="h-1 w-full max-w-56 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${Math.max(fraction * 100, 4)}%` }}
            />
          </div>
        )}
        {failed ? (
          <>
            <p className="select-text break-words text-xs text-destructive">{move.failed}</p>
            {(move.onRetry || move.onCancel) && (
              <div className="flex gap-2">
                {move.onRetry && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={move.pending}
                    onClick={move.onRetry}
                  >
                    Retry move
                  </Button>
                )}
                {move.onCancel && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={move.pending}
                    onClick={move.onCancel}
                  >
                    Cancel move
                  </Button>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            Chat is paused while the task moves. It opens again by itself when the move finishes.
          </p>
        )}
        {error && (
          <>
            <button
              type="button"
              aria-expanded={detailsOpen}
              className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => setDetailsOpen(!detailsOpen)}
            >
              {detailsOpen ? 'Hide details' : 'Details'}
            </button>
            {detailsOpen && (
              <p className="max-w-sm select-text break-words rounded-md border bg-muted/40 px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
