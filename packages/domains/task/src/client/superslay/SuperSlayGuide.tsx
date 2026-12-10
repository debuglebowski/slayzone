import { useEffect, useRef, useState } from 'react'
import { Check, Eye, Inbox, MessageCircle, Sword } from 'lucide-react'
import type { SuperSlayCorner as Corner } from '@slayzone/tabs-state'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  matchesShortcut,
  useShortcutDisplay,
  useShortcutStore,
  useStableCallback
} from '@slayzone/ui'
import {
  GUIDE_DEMO_REPLY,
  GUIDE_LOOP,
  GUIDE_PAGES,
  guideAnswer,
  guideTarget,
  pageOfLoop,
  walkLoop,
  type GuideAnswer,
  type GuideAnswerEvent,
  type GuideReply,
  type GuideText
} from './superSlayGuidePages'
import { GUIDE_GLOW, SuperSlayGuideLoop, useLoopMotion } from './SuperSlayGuideLoop'
import { SuperSlayGuidePreview, type GuidePreviewStep } from './SuperSlayGuidePreview'

const RECAP_ICONS = [Inbox, Eye, MessageCircle, Sword]
/** The keys the guide teaches, lit on the recap's keyboard. */
const TAUGHT = new Set(['Esc', 'A', 'H', 'B', 'D', '⏎', '⇧', '?'])
const KEY_ROWS: readonly (readonly string[])[] = [
  ['Esc', ...'1234567890'],
  [...'QWERTYUIOP'],
  [...'ASDFGHJKL', '⏎'],
  ['⇧', ...'ZXCVBNM', '?']
]
const WIDE: Record<string, string> = { Esc: 'w-[46px]', '⏎': 'w-[52px]', '⇧': 'w-[64px]' }
const ROW_PAD = ['', 'ml-[16px]', 'ml-[24px]', '']

function Key({ k }: { k: string }): React.JSX.Element {
  return (
    <kbd className="mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-surface-2 px-1 align-[1px] font-sans text-[11px] leading-none font-medium text-foreground">
      {k}
    </kbd>
  )
}

/** A shortcut's key as the user bound it (unbound: nothing). */
function ShortcutKey({ id }: { id: string }): React.JSX.Element | null {
  const keys = useShortcutDisplay(id)
  return keys ? <Key k={keys} /> : null
}

function Text({ text }: { text: GuideText }): React.JSX.Element {
  return (
    <>
      {text.map((part, i) =>
        typeof part === 'string' ? (
          <span key={i}>{part}</span>
        ) : 'shortcut' in part ? (
          <ShortcutKey key={i} id={part.shortcut} />
        ) : (
          <Key key={i} k={part.key} />
        )
      )}
    </>
  )
}

/** The Unfocus key (⇧Esc), the task's "back" while writing on the answer page. */
function isUnfocusKey(e: KeyboardEvent): boolean {
  return matchesShortcut(e, useShortcutStore.getState().getKeys('unfocus'))
}

/** What the answer page shows: you, or the demo playing until you take over. */
interface AnswerView {
  writing: boolean
  draft: string
  reply: GuideReply | null
}

/** The answer page plays writing a reply, round and round, while `on`. */
function useAnswerDemo(on: boolean): AnswerView {
  const [view, setView] = useState<AnswerView>({ writing: false, draft: '', reply: null })
  useEffect(() => {
    if (!on) return
    let t: ReturnType<typeof setTimeout>
    const at = (ms: number, fn: () => void): void => {
      t = setTimeout(fn, ms)
    }
    const type = (i: number): void => {
      setView({ writing: true, draft: GUIDE_DEMO_REPLY.slice(0, i), reply: null })
      if (i < GUIDE_DEMO_REPLY.length) at(34 + Math.random() * 46, () => type(i + 1))
      else at(600, send)
    }
    const send = (): void => {
      setView({ writing: false, draft: '', reply: { kind: 'text', text: GUIDE_DEMO_REPLY } })
      at(3200, idle)
    }
    const idle = (): void => {
      setView({ writing: false, draft: '', reply: null })
      at(1300, () => {
        setView({ writing: true, draft: '', reply: null })
        at(500, () => type(1))
      })
    }
    idle()
    return () => clearTimeout(t)
  }, [on])
  return view
}

/**
 * How SuperSlay works: the loop is the guide's map. The intro plays it big; then each of
 * its four steps is a page showing SuperSlay's screen, shrunk, doing just that step. On
 * the answer page you can try it: ⏎ writes, ⏎ sends, A acknowledges, H snoozes.
 */
export function SuperSlayGuide({
  open,
  onOpenChange,
  corner
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  corner: Corner
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="superslay-guide"
        // Unfocus (⇧Esc) is the task's "back" (writing on the answer page), never "close".
        // The guide's own body takes focus (GuideBody): its keys are the guide's.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          if (isUnfocusKey(e)) e.preventDefault()
        }}
        className="w-[1120px] max-w-[calc(100vw-48px)] gap-0 p-6 sm:max-w-[1120px]"
      >
        <DialogTitle className="sr-only">How SuperSlay works</DialogTitle>
        <DialogDescription className="sr-only">
          The loop SuperSlay takes you round: a task waits, you see it, you answer it, it is slain.
        </DialogDescription>
        {open && <GuideBody corner={corner} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function GuideBody({
  corner,
  onClose
}: {
  corner: Corner
  onClose: () => void
}): React.JSX.Element {
  const [index, setIndex] = useState(0)
  const page = GUIDE_PAGES[index]
  const last = GUIDE_PAGES.length - 1
  // The loop's token: where it walks to on a step's page; on the intro and the recap it
  // plays round by itself.
  const [at, setAt] = useState(0)
  const playing = page.id === 'intro' || page.id === 'ready'
  const motion = useLoopMotion({
    playing,
    at,
    lit: page.loop !== null ? page.loop / 4 : 1
  })
  // The answer page: yours once you press a key or click in it; until then it plays.
  const [demo, setDemo] = useState(true)
  const [answer, setAnswer] = useState<GuideAnswer>({ writing: false, reply: null })
  const [draft, setDraft] = useState('')
  const [tried, setTried] = useState(false)
  const demoView = useAnswerDemo(page.id === 'answer' && demo)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  // Keys go to the guide: on open, and when they leave the composer.
  const focusGuide = (): void => rootRef.current?.focus({ preventScroll: true })
  useEffect(() => focusGuide(), [])

  const go = (to: number | null): void => {
    if (to === null) return onClose()
    const target = GUIDE_PAGES[to]
    if (target.loop !== null) setAt(walkLoop(motion.current(), target.loop / 4, to - index))
    setAnswer((a) => ({ ...a, writing: false }))
    setIndex(to)
  }
  const takeOver = (): void => setDemo(false)
  const act = (event: GuideAnswerEvent): void => {
    takeOver()
    const next = guideAnswer(answer, event)
    setAnswer(next)
    if (next.reply !== answer.reply) {
      setTried(true)
      setDraft('')
    }
  }
  // ⏎ puts the keys in the composer: focus it once it's writable.
  useEffect(() => {
    if (answer.writing && page.id === 'answer') inputRef.current?.focus({ preventScroll: true })
  }, [answer.writing, page.id])

  const onKeyDown = useStableCallback((e: React.KeyboardEvent): void => {
    const k = e.key
    if (page.id === 'answer' && answer.writing) {
      if (isUnfocusKey(e.nativeEvent)) {
        e.preventDefault()
        act({ type: 'back' })
        focusGuide()
      } else if (k === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        act({ type: 'send', text: draft })
        focusGuide()
      }
      return
    }
    if (k === 'ArrowRight') return go(guideTarget(index, 1))
    if (k === 'ArrowLeft') return go(guideTarget(index, -1))
    if (e.metaKey || e.altKey) return
    if (page.id === 'intro' && k === 'Enter') {
      e.preventDefault()
      return go(1)
    }
    if (page.id !== 'answer' || e.ctrlKey) return
    const key = k.toLowerCase()
    if (k === 'Enter') {
      e.preventDefault()
      act({ type: 'write' })
    } else if (key === 'a') act({ type: 'acknowledge' })
    else if (key === 'h') act({ type: 'snooze' })
    else if (k.length === 1) takeOver()
  })

  const shown: AnswerView = demo ? demoView : { ...answer, draft }
  const loopMode = page.id === 'intro' ? 'intro' : page.id === 'ready' ? 'ready' : 'step'
  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className="flex flex-col outline-none">
      <div className="relative h-[516px]">
        <SuperSlayGuideLoop
          mode={loopMode}
          step={page.loop}
          f={motion.f}
          d={motion.d}
          waiting={5}
          onStep={(n) => go(pageOfLoop(n))}
        />
        <div
          className={cn(
            'absolute inset-y-0 right-0 left-[316px] flex flex-col transition-[opacity,translate] duration-450',
            page.id === 'intro'
              ? 'pointer-events-none translate-x-6 opacity-0 duration-0'
              : 'delay-200'
          )}
        >
          {page.id !== 'intro' && (
            <div key={page.id} className="flex min-h-0 flex-1 animate-in flex-col fade-in">
              <span
                className="w-fit rounded-md px-2 py-0.5 text-xs font-semibold"
                style={
                  page.loop !== null
                    ? {
                        color: GUIDE_GLOW,
                        background: `color-mix(in oklab, ${GUIDE_GLOW} 14%, transparent)`
                      }
                    : { color: 'var(--muted-foreground)', background: 'var(--surface-2)' }
                }
              >
                {page.loop !== null ? `Step ${page.loop + 1} of the loop` : 'That’s the loop'}
              </span>
              <h2
                data-testid="superslay-guide-title"
                className="mt-2.5 text-[22px] font-bold tracking-[-.02em]"
              >
                {page.title}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                <Text text={page.text} />
              </p>
              {page.id === 'ready' ? (
                <Recap />
              ) : (
                <div
                  className="mt-3.5 flex min-h-0 flex-1 flex-col gap-2 rounded-[14px] bg-muted/35 px-4 pt-3.5 pb-2"
                  onPointerDownCapture={() => page.id === 'answer' && takeOver()}
                >
                  <SuperSlayGuidePreview
                    step={page.id as GuidePreviewStep}
                    corner={corner}
                    answer={
                      page.id === 'answer'
                        ? {
                            ...shown,
                            onDraft: setDraft,
                            onWrite: () => act({ type: 'write' }),
                            onDeal: (kind) => act({ type: kind }),
                            inputRef
                          }
                        : undefined
                    }
                  />
                  {page.id === 'answer' && (
                    <div
                      data-testid="superslay-guide-hint"
                      className={cn(
                        'h-4 shrink-0 text-center text-[11px]',
                        shown.writing ? 'text-foreground' : 'text-muted-foreground'
                      )}
                    >
                      {shown.writing ? (
                        <>
                          Your keys are in the task · <Key k="⏎" /> send ·{' '}
                          <ShortcutKey id="unfocus" /> back
                        </>
                      ) : shown.reply ? null : (
                        <>
                          Or one key: <Key k="A" /> acknowledge · <Key k="H" /> snooze ·{' '}
                          <Key k="B" /> blocked · <Key k="D" /> done
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button
          variant="ghost"
          size="sm"
          disabled={index === 0}
          onClick={() => go(guideTarget(index, -1))}
        >
          Back
        </Button>
        <span className="flex-1" />
        {page.id === 'answer' &&
          (tried ? (
            <span
              data-testid="superslay-guide-tried"
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-success ring-1 ring-success/50"
            >
              <Check className="size-4" />
              That’s it
            </span>
          ) : (
            <span
              data-testid="superslay-guide-try"
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground"
              style={{
                boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${GUIDE_GLOW} 50%, transparent)`
              }}
            >
              <span className="font-medium" style={{ color: GUIDE_GLOW }}>
                Try it
              </span>
              <Key k="⏎" />
              then write and send
            </span>
          ))}
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground tabular-nums">
          {index + 1} / {GUIDE_PAGES.length}
        </span>
        <Button
          size="sm"
          data-testid="superslay-guide-next"
          onClick={() => go(guideTarget(index, 1))}
        >
          {index === 0 ? 'Learn the steps' : index === last ? 'Start slaying' : 'Next'}
        </Button>
      </div>
    </div>
  )
}

/** The last page: the loop's steps in a list, and the keys the guide taught. */
function Recap(): React.JSX.Element {
  return (
    <>
      <div className="mt-3.5 flex h-[240px] shrink-0 items-center justify-center rounded-[14px] bg-muted/35">
        <div className="grid w-[440px] gap-1.5">
          {GUIDE_LOOP.map((s, n) => {
            const Icon = RECAP_ICONS[n]
            return (
              <div
                key={s.title}
                className="flex h-[34px] animate-in items-center gap-2.5 rounded-[9px] bg-surface-1 pr-3 pl-1.5 text-[12.5px] fade-in slide-in-from-bottom-1 fill-mode-both ring-1 ring-border"
                style={{ animationDelay: `${n * 90}ms` }}
              >
                <span
                  className="grid size-6 place-items-center rounded-full"
                  style={{
                    color: GUIDE_GLOW,
                    background: `color-mix(in oklab, ${GUIDE_GLOW} 14%, transparent)`
                  }}
                >
                  <Icon className="size-[13px]" />
                </span>
                <span className="flex-1 font-medium">
                  <b className="mr-2 text-[11px]" style={{ color: GUIDE_GLOW }}>
                    {n + 1}
                  </b>
                  {s.title}
                </span>
                <span className="text-[11px] text-muted-foreground">{s.keys}</span>
              </div>
            )
          })}
        </div>
      </div>
      <div aria-hidden className="mt-3 flex flex-col items-center gap-1.5">
        {KEY_ROWS.map((row, r) => (
          <div key={r} className={cn('flex gap-1.5', ROW_PAD[r])}>
            {row.map((k) => {
              const lit = TAUGHT.has(k)
              return (
                <span
                  key={k}
                  className={cn(
                    'grid h-[25px] place-items-center rounded-md text-[11px] font-semibold',
                    WIDE[k] ?? 'w-[28px]',
                    lit ? 'text-foreground' : 'text-muted-foreground/50'
                  )}
                  style={
                    lit
                      ? {
                          background: `color-mix(in oklab, ${GUIDE_GLOW} 22%, var(--surface-2))`,
                          boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${GUIDE_GLOW} 60%, transparent), 0 0 12px -2px color-mix(in oklab, ${GUIDE_GLOW} 55%, transparent)`
                        }
                      : { background: 'color-mix(in oklab, var(--surface-2) 50%, transparent)' }
                  }
                >
                  {k}
                </span>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )
}
