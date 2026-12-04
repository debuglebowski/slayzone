import { useEffect, useState, type ReactNode } from 'react'
import { useConvex } from 'convex/react'
import { api } from 'convex/_generated/api'
import { ArrowDown, ArrowRight, ArrowUp, Trophy } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent, cn, useStableCallback } from '@slayzone/ui'
import { useTrack } from '@slayzone/telemetry/client'
import { ConvexScope, useLeaderboardAuth } from './convexAuth'
import {
  localDay,
  rankCardContent,
  rankCardDue,
  type RankCardContent,
  type RankCardRecord,
  type RankSummary
} from './rankCard'

const RECORD_KEY = 'slayzone:leaderboard-rank-card'
/** Let the app settle before the card appears. */
const FIRST_CHECK_DELAY_MS = 4_000
/** A long-running app still gets the next day's card. */
const RECHECK_INTERVAL_MS = 30 * 60_000
/** How long the card stays up, unless hovered. */
const CARD_HOLD_MS = 8_000
/** The trophy's sparkle: rare enough to stay out of the way. */
const SPARKLE_INTERVAL_MS = 15 * 60_000

function readRecord(): RankCardRecord | null {
  try {
    const raw = localStorage.getItem(RECORD_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RankCardRecord>
    return typeof parsed.shownOn === 'string' && typeof parsed.rank === 'number'
      ? { shownOn: parsed.shownOn, rank: parsed.rank }
      : null
  } catch {
    return null
  }
}

function writeRecord(record: RankCardRecord): void {
  try {
    localStorage.setItem(RECORD_KEY, JSON.stringify(record))
  } catch {
    // Storage full or unavailable: the card may show again today, nothing worse.
  }
}

/**
 * Draws attention to the sidebar's Leaderboard button without nagging: the trophy
 * rests in a soft reward gold, sparkles once every 15 minutes, and once a day (for a
 * signed-in user on the board) a rank card genies up from it — "You're #12 ↑3" and
 * who is next to pass. Clicking the card opens the leaderboard. Without Convex the
 * button renders untouched.
 */
export function LeaderboardNudge({
  children,
  onOpen
}: {
  /** The Leaderboard toolbar button. */
  children: ReactNode
  onOpen: () => void
}): React.JSX.Element {
  const auth = useLeaderboardAuth()
  if (!auth.configured) return <>{children}</>
  return (
    <LeaderboardNudgeInner signedIn={auth.isAuthenticated} onOpen={onOpen}>
      {children}
    </LeaderboardNudgeInner>
  )
}

function LeaderboardNudgeInner({
  children,
  signedIn,
  onOpen
}: {
  children: ReactNode
  signedIn: boolean
  onOpen: () => void
}): React.JSX.Element {
  const { track } = useTrack()
  const [card, setCard] = useState<RankCardContent | null>(null)
  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [sparkle, setSparkle] = useState(0)

  useEffect(() => {
    const id = setInterval(() => setSparkle((n) => n + 1), SPARKLE_INTERVAL_MS)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (!open || hovered) return
    const id = setTimeout(() => setOpen(false), CARD_HOLD_MS)
    return () => clearTimeout(id)
  }, [open, hovered])

  const showCard = useStableCallback((summary: RankSummary) => {
    const previous = readRecord()
    writeRecord({ shownOn: localDay(new Date()), rank: summary.rank })
    setCard(rankCardContent(summary, previous?.rank ?? null))
    setOpen(true)
    setSparkle((n) => n + 1)
    track('leaderboard_rank_card_shown')
  })

  const openLeaderboard = (): void => {
    setOpen(false)
    track('leaderboard_rank_card_clicked')
    onOpen()
  }

  return (
    <>
      {signedIn && (
        <ConvexScope>
          <RankCardScheduler onDue={showCard} />
        </ConvexScope>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <span
            data-testid="leaderboard-nudge"
            className="relative inline-flex [&>button]:text-reward/70 [&>button:hover]:text-reward"
          >
            {children}
            {sparkle > 0 && <Sparkles key={sparkle} />}
          </span>
        </PopoverAnchor>
        {card && (
          <PopoverContent
            side="top"
            sideOffset={8}
            data-testid="leaderboard-rank-card"
            // A nudge, not a dialog: never take focus from the terminal or editor.
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="w-auto max-w-72 cursor-pointer rounded-lg border-reward/45 bg-[linear-gradient(180deg,color-mix(in_oklab,var(--warning)_12%,transparent),transparent_60%)] bg-popover px-3.5 py-3 data-[state=open]:animate-genie-in data-[state=closed]:animate-genie-out motion-reduce:animate-none"
            onClick={openLeaderboard}
          >
            <div className="flex items-center gap-3">
              <Trophy className="size-6 shrink-0 text-reward" />
              <div className="min-w-0 text-xs">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-reward">
                  <span>{card.title}</span>
                  {card.change && (
                    <span
                      className={cn(
                        'inline-flex items-center text-xs',
                        card.change.direction === 'up' ? 'text-success' : 'text-muted-foreground'
                      )}
                    >
                      {card.change.direction === 'up' ? (
                        <ArrowUp className="size-3" />
                      ) : (
                        <ArrowDown className="size-3" />
                      )}
                      {card.change.places}
                    </span>
                  )}
                </div>
                <div className="text-muted-foreground">{card.detail}</div>
                <div className="mt-1 inline-flex items-center gap-1 text-primary">
                  View leaderboard <ArrowRight className="size-3" />
                </div>
              </div>
            </div>
          </PopoverContent>
        )}
      </Popover>
    </>
  )
}

/**
 * Asks for the rank once the card is due (first check a few seconds after mount,
 * then every half hour) — a one-shot query, never a subscription: the summary scans
 * every stats row. No rank yet (nothing synced) → nothing shown, asked again later.
 */
function RankCardScheduler({ onDue }: { onDue: (summary: RankSummary) => void }): null {
  const convex = useConvex()
  useEffect(() => {
    let cancelled = false
    const check = (): void => {
      if (!rankCardDue(readRecord(), localDay(new Date()))) return
      convex
        .query(api.leaderboard.getMyRankSummary, {})
        .then((summary) => {
          if (!cancelled && summary) onDue(summary)
        })
        .catch(() => {
          // Offline, or a deployment without this query yet: try again next check.
        })
    }
    const first = setTimeout(check, FIRST_CHECK_DELAY_MS)
    const recheck = setInterval(check, RECHECK_INTERVAL_MS)
    return () => {
      cancelled = true
      clearTimeout(first)
      clearInterval(recheck)
    }
  }, [convex, onDue])
  return null
}

const SPARKLES = [
  { className: 'left-0.5 top-0.5 size-2.5', delay: '0ms' },
  { className: 'right-1 bottom-1 size-2', delay: '350ms' },
  { className: 'right-0.5 top-0 size-2', delay: '700ms' }
]

/** Three stars twinkle around the trophy once (remounted by key to play again). */
function Sparkles(): React.JSX.Element {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 motion-reduce:hidden">
      {SPARKLES.map((s) => (
        <svg
          key={s.delay}
          viewBox="0 0 10 10"
          style={{ animationDelay: s.delay }}
          className={cn(
            'absolute animate-twinkle text-reward opacity-0 drop-shadow-[0_0_3px_var(--warning)]',
            s.className
          )}
        >
          <path d="M5 0 6 4 10 5 6 6 5 10 4 6 0 5 4 4z" fill="currentColor" />
        </svg>
      ))}
    </span>
  )
}
