import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CircleCheck, Clock, Coffee, Inbox, Moon, Sparkles, Sword, Swords } from 'lucide-react'
import { useNow } from '@slayzone/ui'
import { Key } from './SlayModeKeysDialog'
import { prefersReducedMotion } from './slayModeSlide'
import {
  formatVictoryClock,
  playsVictory,
  victoryActions,
  victoryClock,
  type SlayModeVictory as Victory,
  type SlayModeVictoryLook
} from './slayModeVictoryRules'
import { playVictoryBurst, playVictoryEmbers } from './slayModeVictoryParticles'

/** Marks on the trophy ring at most: past this many they would overlap. */
const RING_MARKS_MAX = 36
const RING_RADIUS = 133
const MARK_STEP_MS = 55

/** When the burst goes off, after the entrance starts. */
const burstDelay = (look: SlayModeVictoryLook, marks: number): number =>
  look === 'burst' ? 0 : look === 'trophy' ? 160 + marks * MARK_STEP_MS : 1050

export interface SlayModeVictoryProps {
  /** The last task slain and the look it plays; null: none this run (Burst, settled). */
  victory: Victory | null
  /** Since when the queue is empty (epoch ms). */
  emptySince: number
  /** Each agent at work: its task's stated run end (`current_turn_time_estimate_at`). */
  currentTurnEndsAt: readonly (number | null | undefined)[]
  slain: number
  done: number
  /** When the session started (epoch ms). */
  sessionStartedAt: number | null
  /** Tasks in the Inbox; 0: no Triage. */
  inbox: number
  /** Tasks in Todo and Backlog (Refine mode); 0: no Refine. */
  refine: number
  /** The break due ("Walk 10 min"), with its icon; null: none due. */
  breakDue: { label: string; icon: string | null } | null
  onBreak: () => void
  onTriage: () => void
  onRefine: () => void
}

/**
 * All slain: nothing waits on you. A celebration on top — Burst, Trophy ring or Ember
 * dawn, taking turns, played only right after the last task was slain — then a card:
 * when the next one is likely back, else how long the queue has been empty, else that
 * no agent runs; with the session's counts. Under it a break, Triage and Refine (B, I, F). Rising
 * embers behind it all. Reduced motion: a fade only. A new question replaces it at once
 * (unmounting stops every frame).
 */
export function SlayModeVictory({
  victory,
  emptySince,
  currentTurnEndsAt,
  slain,
  done,
  sessionStartedAt,
  inbox,
  refine,
  breakDue,
  onBreak,
  onTriage,
  onRefine
}: SlayModeVictoryProps): React.JSX.Element {
  const look = victory?.look ?? 'burst'
  const [reduced] = useState(prefersReducedMotion)
  // Decided once, as it shows: the moment itself plays; anything later shows settled.
  const [play] = useState(() => !reduced && playsVictory(victory, Date.now()))
  const now = useNow(1000)
  const working = currentTurnEndsAt.length
  const clock = victoryClock({ currentTurnEndsAt, emptySince, now })
  const actions = victoryActions({ breakDue: !!breakDue, working, inbox, refine })
  const sessionMinutes =
    sessionStartedAt == null ? 0 : Math.max(0, Math.floor((now - sessionStartedAt) / 60_000))
  const marks = Math.min(slain, RING_MARKS_MAX)

  // Where the particles go: a layer of their own, nothing React renders in it.
  const fxRef = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<HTMLDivElement>(null)
  const countRef = useRef<HTMLElement>(null)

  // The burst, from the emblem, once.
  useEffect(() => {
    const host = fxRef.current
    const anchor = anchorRef.current
    if (!play || !host || !anchor) return
    let stop: (() => void) | null = null
    const timer = window.setTimeout(
      () => {
        const h = host.getBoundingClientRect()
        const a = anchor.getBoundingClientRect()
        stop = playVictoryBurst(host, a.left - h.left + a.width / 2, a.top - h.top + a.height / 2)
      },
      burstDelay(look, marks)
    )
    return () => {
      window.clearTimeout(timer)
      stop?.()
    }
  }, [play, look, marks])

  // The embers, after the entrance; drawn again at the panel's new size.
  useEffect(() => {
    const host = fxRef.current
    if (reduced || !host) return
    let stop: (() => void) | null = null
    const start = (): void => {
      stop?.()
      stop = playVictoryEmbers(host)
    }
    const timer = window.setTimeout(start, play ? (look === 'dawn' ? 1400 : 1100) : 0)
    let first = true
    const resized = new ResizeObserver(() => {
      if (first) first = false
      else if (stop) start()
    })
    resized.observe(host)
    return () => {
      window.clearTimeout(timer)
      resized.disconnect()
      stop?.()
    }
  }, [reduced, play, look])

  // The trophy's count runs up to what you slew.
  useLayoutEffect(() => {
    const el = countRef.current
    if (!play || !el) return
    const t0 = performance.now()
    let frame = 0
    const tick = (t: number): void => {
      const k = Math.min(1, (t - t0) / 900)
      el.textContent = String(Math.round(slain * (1 - (1 - k) ** 3)))
      if (k < 1) frame = requestAnimationFrame(tick)
    }
    el.textContent = '0'
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [play, slain])

  const delay = (ms: number): React.CSSProperties =>
    ({ '--smv-d': `${ms}ms` }) as React.CSSProperties

  return (
    <div
      data-testid="slay-mode-all-slain"
      data-slay-mode-victory=""
      data-look={look}
      data-play={play ? '' : undefined}
      className="flex flex-1 flex-col"
    >
      {look === 'dawn' && <div className="smv-c-sky" />}
      <div ref={fxRef} aria-hidden className="pointer-events-none absolute inset-0" />
      <div className="smv-root">
        <div className="smv-hero">
          {look === 'burst' && (
            <>
              <div className="smv-a-emblem">
                <div className="smv-a-glow" />
                <div className="smv-a-ring" />
                <div className="smv-a-ring r2" />
                <div className="smv-a-wave" />
                <div className="smv-a-wave w2" />
                <div ref={anchorRef} className="smv-a-core">
                  <Swords className="size-11" />
                </div>
              </div>
              <div className="smv-in" style={delay(120)}>
                <div className="smv-a-title">All slain</div>
                <div className="smv-a-sub">Nothing waits on you. New questions land here.</div>
              </div>
            </>
          )}
          {look === 'trophy' && (
            <>
              <div className="smv-b-orbit">
                <div className="smv-b-track" />
                <div className="smv-b-track t2" />
                <div className="smv-b-marks">
                  {Array.from({ length: marks }, (_, i) => {
                    const a = (i / marks) * Math.PI * 2 - Math.PI / 2
                    const isDone = i < Math.min(done, marks)
                    return (
                      <span
                        key={i}
                        className={isDone ? 'smv-b-mark done' : 'smv-b-mark'}
                        style={{
                          transform: `translate(${Math.cos(a) * RING_RADIUS}px, ${Math.sin(a) * RING_RADIUS}px)`,
                          ...delay(120 + i * MARK_STEP_MS)
                        }}
                      >
                        {isDone ? <CircleCheck className="size-3" /> : <Sword className="size-3" />}
                      </span>
                    )
                  })}
                </div>
                <div
                  ref={anchorRef}
                  className="smv-b-center"
                  style={delay(160 + marks * MARK_STEP_MS)}
                >
                  <b ref={countRef}>{slain}</b>
                  <span>slain</span>
                </div>
              </div>
              <div className="smv-b-title smv-in" style={delay(200)}>
                All slain
              </div>
            </>
          )}
          {look === 'dawn' && (
            <>
              <div ref={anchorRef} className="smv-c-emblem">
                <Swords className="size-30" strokeWidth={1.1} />
                <span className="smv-c-shine" />
              </div>
              <div className="smv-c-title smv-in" style={delay(350)}>
                All <em>slain.</em>
              </div>
            </>
          )}
        </div>

        <div className="smv-card smv-in" style={delay(450)} data-testid="slay-mode-victory-card">
          {clock.kind === 'idle' ? (
            <>
              <span className="smv-card-k">No agents running</span>
              <span className="smv-card-idle">
                <Moon className="size-11" strokeWidth={1.5} />
              </span>
              <span className="smv-card-s">
                {inbox > 0 ? 'Start a task or triage the Inbox' : 'Start a task'}
              </span>
            </>
          ) : (
            <>
              <span className="smv-card-k">
                {clock.kind === 'eta' ? 'Next one likely back in' : 'Queue empty for'}
              </span>
              <span className="smv-card-v" data-testid="slay-mode-victory-clock">
                {formatVictoryClock(clock.ms)}
              </span>
            </>
          )}
          <div className="smv-meta">
            {working > 0 && (
              <span data-testid="slay-mode-victory-working">
                <span className="smv-dot" />
                <b>{working}</b> {working === 1 ? 'agent working' : 'agents working'}
              </span>
            )}
            <span>
              <Sword className="size-3.5" />
              <b>{slain}</b> slain
            </span>
            <span>
              <CircleCheck className="size-3.5" />
              <b>{done}</b> done
            </span>
            <span>
              <Clock className="size-3.5" />
              <b>{sessionMinutes} min</b>
            </span>
          </div>
        </div>

        <div className="smv-foot smv-in" style={delay(600)}>
          {actions.order.map((action) =>
            action === 'break' ? (
              <button
                key="break"
                type="button"
                onClick={onBreak}
                data-testid="slay-mode-victory-break"
                data-primary={actions.primary === 'break' ? '' : undefined}
                className="smv-btn"
              >
                {breakDue?.icon ? (
                  <span aria-hidden>{breakDue.icon}</span>
                ) : (
                  <Coffee className="size-4" />
                )}
                {breakDue?.label ?? 'Break'}
                <Key k="B" />
              </button>
            ) : action === 'refine' ? (
              <button
                key="refine"
                type="button"
                onClick={onRefine}
                data-testid="slay-mode-refine-nudge"
                data-primary={actions.primary === 'refine' ? '' : undefined}
                className="smv-btn"
              >
                <Sparkles className="size-4" />
                Refine {refine}
                <Key k="F" />
              </button>
            ) : (
              <button
                key="triage"
                type="button"
                onClick={onTriage}
                data-testid="slay-mode-triage-nudge"
                data-primary={actions.primary === 'triage' ? '' : undefined}
                className="smv-btn"
              >
                <Inbox className="size-4" />
                Triage {inbox}
                <Key k="I" />
              </button>
            )
          )}
        </div>
      </div>
    </div>
  )
}
