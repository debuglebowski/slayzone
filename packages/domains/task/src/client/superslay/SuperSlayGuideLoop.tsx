import { useEffect, useRef, useState } from 'react'
import { Check, Eye, Inbox, MessageCircle, Sword } from 'lucide-react'
import { cn } from '@slayzone/ui'
import { GUIDE_LOOP, type GuideIcon } from './superSlayGuidePages'

const ICONS: Record<GuideIcon, typeof Inbox> = {
  inbox: Inbox,
  eye: Eye,
  reply: MessageCircle,
  sword: Sword
}

/** The guide's colour: the loop, the step you're on, the keys it teaches. */
export const GUIDE_GLOW = 'var(--color-info)'
const glowMix = (pct: number, other = 'transparent'): string =>
  `color-mix(in oklab, ${GUIDE_GLOW} ${pct}%, ${other})`

/** One lap of the loop when it plays by itself (intro, recap). */
const LAP_MS = 9000
const WALK_MS = 700
const easeInOut = (p: number): number => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2)

/**
 * The token's position (`f`, in laps) and the lit arc (`d`, 0–1). Playing, both go round
 * by themselves; else they walk to `at` / `lit`. `current()` is where the token is now,
 * for the next walk to start from.
 */
export function useLoopMotion({
  playing,
  at,
  lit
}: {
  playing: boolean
  at: number
  lit: number
}): { f: number; d: number; current: () => number } {
  const [shown, setShown] = useState({ f: at, d: lit })
  const cur = useRef({ f: at, d: lit })
  useEffect(() => {
    let raf = 0
    const from = { ...cur.current }
    const t0 = performance.now()
    const tick = (t: number): void => {
      const e = t - t0
      let next: { f: number; d: number }
      if (playing) {
        const f = from.f + e / LAP_MS
        next = { f, d: f - Math.floor(f) }
      } else {
        const p = easeInOut(Math.min(1, e / WALK_MS))
        next = { f: from.f + (at - from.f) * p, d: from.d + (lit - from.d) * p }
      }
      cur.current = next
      setShown(next)
      if (playing || e < WALK_MS) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, at, lit])
  return { f: shown.f, d: shown.d, current: () => cur.current.f }
}

/** The ring's radius, eased between the intro's and the rail's. */
function useRadius(target: number): number {
  const [r, setR] = useState(target)
  const cur = useRef(target)
  useEffect(() => {
    const from = cur.current
    const t0 = performance.now()
    let raf = 0
    const tick = (t: number): void => {
      const p = easeInOut(Math.min(1, (t - t0) / 600))
      cur.current = from + (target - from) * p
      setR(cur.current)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target])
  return r
}

export type GuideLoopMode = 'intro' | 'step' | 'ready'

/**
 * The loop, the guide's map: big on the intro (playing, with each step's caption), then
 * a rail with the steps by name. A node or a name goes to its step's page.
 */
export function SuperSlayGuideLoop({
  mode,
  step,
  f,
  d,
  waiting,
  onStep
}: {
  mode: GuideLoopMode
  /** The loop step whose page is shown (mode 'step'). */
  step: number | null
  f: number
  d: number
  waiting: number
  onStep: (n: number) => void
}): React.JSX.Element {
  const intro = mode === 'intro'
  const r = useRadius(intro ? 135 : 84)
  const lap = f - Math.floor(f)
  const phase = mode === 'step' ? step : Math.min(3, Math.floor(lap * 4))
  const done = (n: number): boolean => mode === 'step' && step !== null && n < step
  const NODE_AT = [
    { x: 0, y: -r },
    { x: r, y: 0 },
    { x: 0, y: r },
    { x: -r, y: 0 }
  ]
  return (
    <div
      data-testid="superslay-guide-loop"
      data-mode={mode}
      className={cn(
        'absolute top-0 bottom-0 left-0 z-10 flex flex-col items-center transition-[width] duration-600 ease-out',
        intro ? 'w-full' : 'w-[292px]'
      )}
    >
      <div
        className={cn(
          'h-4 text-xs font-semibold tracking-[.08em] text-muted-foreground uppercase transition-opacity',
          !intro && 'opacity-0'
        )}
      >
        How SuperSlay works
      </div>
      <div
        className="relative shrink-0 transition-[margin] duration-600"
        style={{ width: 2 * r + 120, height: 2 * r + 52, marginTop: intro ? 68 : 0 }}
      >
        <svg
          aria-hidden="true"
          className="absolute top-1/2 left-1/2 -translate-1/2 -rotate-90 overflow-visible"
          width={2 * r + 20}
          height={2 * r + 20}
        >
          <circle
            cx={r + 10}
            cy={r + 10}
            r={r}
            fill="none"
            strokeWidth={3}
            style={{ stroke: glowMix(16) }}
          />
          <circle
            cx={r + 10}
            cy={r + 10}
            r={r}
            fill="none"
            strokeWidth={3}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={100 * (1 - d)}
            style={{ stroke: GUIDE_GLOW, filter: `drop-shadow(0 0 4px ${GUIDE_GLOW})` }}
          />
        </svg>
        <span
          className="pointer-events-none absolute top-1/2 left-1/2 z-20 size-0"
          style={{ rotate: `${f * 360}deg` }}
        >
          <i
            className="absolute -left-[7px] size-3.5 rounded-full bg-foreground"
            style={{
              top: -r - 7,
              boxShadow: `0 0 0 4px ${glowMix(45)}, 0 0 18px 4px ${GUIDE_GLOW}`
            }}
          />
        </span>
        {GUIDE_LOOP.map((s, n) => {
          const Icon = ICONS[s.icon]
          const on = phase === n
          return (
            <button
              key={s.title}
              type="button"
              aria-label={`Step ${n + 1}: ${s.title}`}
              data-testid={`superslay-guide-node-${n}`}
              onClick={() => onStep(n)}
              className={cn('absolute top-1/2 left-1/2 size-0', on ? 'z-30' : 'z-10')}
              style={{ translate: `${NODE_AT[n].x}px ${NODE_AT[n].y}px` }}
            >
              <span
                className={cn(
                  'absolute -top-[21px] -left-[21px] grid size-[42px] place-items-center rounded-full transition-[color,background-color,box-shadow,scale] duration-300',
                  on
                    ? 'scale-115 text-background'
                    : done(n)
                      ? ''
                      : 'bg-popover text-muted-foreground'
                )}
                style={
                  on
                    ? {
                        background: GUIDE_GLOW,
                        boxShadow: `0 0 0 5px ${glowMix(25)}, 0 0 26px ${GUIDE_GLOW}`
                      }
                    : done(n)
                      ? {
                          color: GUIDE_GLOW,
                          background: 'var(--popover)',
                          boxShadow: `inset 0 0 0 1.5px ${glowMix(70)}`
                        }
                      : { boxShadow: `inset 0 0 0 1.5px ${glowMix(30, 'var(--border)')}` }
                }
              >
                {done(n) && !on ? (
                  <Check className="size-[18px]" />
                ) : (
                  <Icon className="size-[18px]" />
                )}
              </span>
              <span
                className={cn(
                  'absolute flex items-baseline gap-1.5 text-[13px] font-semibold whitespace-nowrap transition-opacity duration-300',
                  on ? 'text-foreground' : 'text-muted-foreground',
                  !intro && 'pointer-events-none opacity-0',
                  n === 0 && 'bottom-[30px] left-0 -translate-x-1/2',
                  n === 1 && 'top-0 left-8 -translate-y-1/2',
                  n === 2 && 'top-[30px] left-0 -translate-x-1/2',
                  n === 3 && 'top-0 right-8 -translate-y-1/2'
                )}
              >
                <b
                  className="text-[11px]"
                  style={{ color: glowMix(70, 'var(--muted-foreground)') }}
                >
                  {n + 1}
                </b>
                {s.title}
              </span>
            </button>
          )
        })}
        <div
          className={cn(
            'absolute top-1/2 left-1/2 flex -translate-1/2 flex-col items-center text-center',
            intro ? 'justify-start' : 'justify-center'
          )}
          style={{ width: 2 * r - 60, height: intro ? 164 : 2 * r - 40 }}
        >
          {mode === 'step' && step !== null ? (
            <div
              key={step}
              className="flex animate-in flex-col items-center leading-none fade-in zoom-in-90"
            >
              <span
                className="text-[44px] font-extrabold tracking-[-.04em] tabular-nums"
                style={{ color: GUIDE_GLOW, textShadow: `0 0 22px ${glowMix(60)}` }}
              >
                {step + 1}
              </span>
              <span className="mt-1 text-[11px] font-semibold tracking-[.06em] text-muted-foreground uppercase">
                of 4
              </span>
            </div>
          ) : (
            <span className="inline-flex items-baseline gap-1.5 rounded-full bg-surface-2 px-2.5 py-0.5 text-[11.5px] text-muted-foreground">
              <b className="text-sm text-foreground tabular-nums">{waiting}</b> waiting
            </span>
          )}
          {intro &&
            GUIDE_LOOP.map((s, n) => (
              <div
                key={s.title}
                aria-hidden={phase !== n}
                className={cn(
                  'absolute inset-x-0 top-[34px] transition-[opacity,translate] duration-350',
                  phase === n ? 'opacity-100' : 'translate-y-1.5 opacity-0'
                )}
              >
                <div className="text-[19px] leading-tight font-bold tracking-[-.02em]">
                  {s.title}
                </div>
                <div className="mt-1.5 text-[12.5px] leading-normal text-muted-foreground">
                  {s.caption}
                </div>
              </div>
            ))}
        </div>
      </div>
      {!intro && (
        <ol className="mt-1 flex w-full animate-in flex-col gap-0.5 fade-in">
          {GUIDE_LOOP.map((s, n) => {
            const on = mode === 'step' && step === n
            return (
              <li key={s.title}>
                <button
                  type="button"
                  data-testid={`superslay-guide-step-${n}`}
                  aria-current={on ? 'step' : undefined}
                  onClick={() => onStep(n)}
                  className={cn(
                    'flex h-9 w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[12.5px] transition-colors',
                    on
                      ? 'text-foreground'
                      : done(n)
                        ? 'text-foreground/75 hover:bg-surface-1'
                        : 'text-muted-foreground hover:bg-surface-1'
                  )}
                  style={
                    on
                      ? { background: glowMix(14), boxShadow: `inset 0 0 0 1px ${glowMix(50)}` }
                      : undefined
                  }
                >
                  <span
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-full text-[10.5px] font-bold',
                      on && 'text-background'
                    )}
                    style={
                      on
                        ? { background: GUIDE_GLOW, boxShadow: `0 0 10px ${GUIDE_GLOW}` }
                        : done(n)
                          ? { color: GUIDE_GLOW, boxShadow: `inset 0 0 0 1.5px ${GUIDE_GLOW}` }
                          : { boxShadow: `inset 0 0 0 1.5px ${glowMix(35, 'var(--border)')}` }
                    }
                  >
                    {done(n) && !on ? <Check className="size-3" /> : n + 1}
                  </span>
                  <span className={cn('flex-1', on ? 'font-semibold' : 'font-medium')}>
                    {s.title}
                  </span>
                  <span
                    className="text-[10.5px] text-muted-foreground/70"
                    style={on ? { color: GUIDE_GLOW } : undefined}
                  >
                    {s.keys}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
