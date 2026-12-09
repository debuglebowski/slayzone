import { useRef, useState, type ReactNode } from 'react'
import {
  moveSuperSlayPanel,
  superSlayFlexPanel,
  SUPERSLAY_PANEL_MIN_WIDTH,
  SUPERSLAY_PANELS,
  type SuperSlayPanel,
  type SuperSlayPanels as Panels
} from '@slayzone/tabs-state'
import { cn } from '@slayzone/ui'

/** The task, alone: this wide at most, in the middle. */
const SOLO_TASK_WIDTH = 1180
/** What the panel taking the room left keeps, at least, while a gap is dragged. */
const FLEX_MIN_WIDTH = 320
/** The gap between two panels: what is dragged to resize them. */
const GAP = 16

const PANEL_NAMES: Record<SuperSlayPanel, string> = {
  queue: 'Queue',
  task: 'Task',
  agent: 'Agent',
  timeline: 'Timeline'
}

type Widths = Partial<Record<SuperSlayPanel, number>>

interface Move {
  panel: SuperSlayPanel
  /** The panel it lands before; null: after the last one shown. */
  before: SuperSlayPanel | null
  /** Where the line shows, in the body. */
  line: { left: number; top: number; height: number } | null
}

/**
 * SuperSlay's panels side by side, in their order and widths (`SuperSlayPanels` in the
 * setting): a panel moves by the grip at its top, a gap is dragged to resize the panels
 * either side of it. The task (else the last panel shown) takes the room the others
 * leave; alone, it stands in the middle. Panels keep their place in the DOM — CSS
 * `order` places them, so moving one never remounts its page or agent.
 */
export function SuperSlayPanels({
  panels,
  content,
  onChange,
  onResizing
}: {
  panels: Panels
  /** What each shown panel holds. */
  content: Record<SuperSlayPanel, () => ReactNode>
  onChange: (panels: Panels) => void
  /** A gap is being dragged: terminals pause their refits. */
  onResizing: (resizing: boolean) => void
}): React.JSX.Element {
  const bodyRef = useRef<HTMLDivElement>(null)
  const panelEls = useRef(new Map<SuperSlayPanel, HTMLElement>())
  // Widths while a gap is dragged; saved on letting go.
  const [live, setLive] = useState<{ pair: string; widths: Widths } | null>(null)
  const [move, setMove] = useState<Move | null>(null)
  const moveRef = useRef<Move | null>(null)
  const drag = useRef<{ x0: number; a: SuperSlayPanel; b: SuperSlayPanel; w0: Widths } | null>(null)
  const latest = useRef<Widths | null>(null)

  const shown = panels.order.filter((p) => panels.shown.includes(p))
  const flex = superSlayFlexPanel(panels)
  const solo = shown.length === 1 && shown[0] === 'task'
  const widthOf = (p: SuperSlayPanel): number => live?.widths[p] ?? panels.widths[p] ?? 360
  const rectOf = (p: SuperSlayPanel): DOMRect | null =>
    panelEls.current.get(p)?.getBoundingClientRect() ?? null

  const flexStyle = (p: SuperSlayPanel): React.CSSProperties => {
    if (p === 'task' && solo) return { flex: `0 1 ${SOLO_TASK_WIDTH}px`, marginInline: 'auto' }
    if (p === flex) return { flex: '1 1 0' }
    return { flex: `0 1 ${widthOf(p)}px` }
  }

  // ── resizing: the gap between `a` and `b` ──
  const startResize = (e: React.PointerEvent, a: SuperSlayPanel, b: SuperSlayPanel): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const w0: Widths = {}
    for (const p of shown) if (p !== flex) w0[p] = rectOf(p)?.width ?? widthOf(p)
    drag.current = { x0: e.clientX, a, b, w0 }
    latest.current = w0
    setLive({ pair: `${a}:${b}`, widths: w0 })
    onResizing(true)
  }
  const resize = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x0
    const { a, b, w0 } = d
    const next: Widths = { ...w0 }
    const min = SUPERSLAY_PANEL_MIN_WIDTH
    if (a !== flex && b !== flex) {
      // Two fixed panels: what one gains, the other gives.
      const sum = (w0[a] ?? 0) + (w0[b] ?? 0)
      next[a] = Math.max(min, Math.min(sum - min, (w0[a] ?? 0) + dx))
      next[b] = sum - (next[a] ?? 0)
    } else {
      const fixed = a === flex ? b : a
      const body = bodyRef.current?.clientWidth ?? 0
      const others = shown
        .filter((p) => p !== flex && p !== fixed)
        .reduce((n, p) => n + (w0[p] ?? 0), 0)
      const max = body - others - GAP * shown.length - FLEX_MIN_WIDTH
      const want = (w0[fixed] ?? 0) + (fixed === a ? dx : -dx)
      next[fixed] = Math.max(min, Math.min(Math.max(min, max), want))
    }
    for (const p of Object.keys(next) as SuperSlayPanel[]) next[p] = Math.round(next[p] ?? 0)
    latest.current = next
    setLive({ pair: `${a}:${b}`, widths: next })
  }
  const endResize = (): void => {
    if (!drag.current) return
    drag.current = null
    const widths = latest.current
    latest.current = null
    setLive(null)
    onResizing(false)
    if (widths) onChange({ ...panels, widths: { ...panels.widths, ...widths } })
  }

  // ── moving: a panel by its grip ──
  const placeMove = (panel: SuperSlayPanel, x: number): Move => {
    const others = shown.filter((p) => p !== panel)
    const rects = others.map((p) => rectOf(p)).filter((r): r is DOMRect => !!r)
    const body = bodyRef.current?.getBoundingClientRect()
    if (!body || rects.length !== others.length || !rects.length)
      return { panel, before: null, line: null }
    let i = rects.findIndex((r) => x < r.left + r.width / 2)
    if (i < 0) i = rects.length
    const lineX =
      i === 0
        ? rects[0].left - GAP / 2
        : i === rects.length
          ? rects[rects.length - 1].right + GAP / 2
          : (rects[i - 1].right + rects[i].left) / 2
    return {
      panel,
      before: others[i] ?? null,
      line: { left: lineX - body.left - 1.5, top: rects[0].top - body.top, height: rects[0].height }
    }
  }
  const startMove = (e: React.PointerEvent, panel: SuperSlayPanel): void => {
    if (e.button !== 0 || shown.length < 2) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    moveRef.current = placeMove(panel, e.clientX)
    setMove(moveRef.current)
  }
  const dragMove = (e: React.PointerEvent, panel: SuperSlayPanel): void => {
    if (!moveRef.current) return
    moveRef.current = placeMove(panel, e.clientX)
    setMove(moveRef.current)
  }
  const endMove = (): void => {
    const m = moveRef.current
    if (!m) return
    moveRef.current = null
    setMove(null)
    const next = moveSuperSlayPanel(panels, m.panel, m.before)
    if (next !== panels) onChange(next)
  }

  return (
    <div
      ref={bodyRef}
      data-superslay-body
      data-testid="superslay-panels"
      className={cn(
        'relative flex min-h-0 flex-1 px-4 pb-4',
        (live || move) && 'select-none',
        move && 'cursor-grabbing'
      )}
    >
      {SUPERSLAY_PANELS.map((p) => {
        const i = shown.indexOf(p)
        if (i < 0) return null
        return (
          <div
            key={p}
            ref={(el) => {
              if (el) panelEls.current.set(p, el)
              else panelEls.current.delete(p)
            }}
            data-superslay-panel={p}
            style={{ order: i * 2, ...flexStyle(p) }}
            className={cn(
              'group/panel relative flex min-h-0 min-w-0 flex-col transition-opacity',
              move?.panel === p && 'opacity-50'
            )}
          >
            {content[p]()}
            {shown.length > 1 && (
              <button
                type="button"
                aria-label={`Move the ${PANEL_NAMES[p]} panel`}
                title="Drag to move"
                data-testid={`superslay-grip-${p}`}
                onPointerDown={(e) => startMove(e, p)}
                onPointerMove={(e) => dragMove(e, p)}
                onPointerUp={endMove}
                onLostPointerCapture={endMove}
                className={cn(
                  'absolute top-1 left-1/2 z-20 h-1.5 w-10 -translate-x-1/2 cursor-grab touch-none rounded-full bg-muted-foreground opacity-0 transition-[opacity,width] before:absolute before:-inset-x-3 before:-inset-y-2 before:content-[""]',
                  'group-hover/panel:opacity-40 hover:w-14 hover:bg-foreground hover:opacity-100',
                  move?.panel === p && 'w-14 cursor-grabbing bg-foreground opacity-100'
                )}
              />
            )}
          </div>
        )
      })}
      {shown.slice(0, -1).map((a, i) => {
        const b = shown[i + 1]
        return (
          <div
            key={`${a}:${b}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${PANEL_NAMES[a]} and ${PANEL_NAMES[b]}`}
            title="Drag to resize"
            data-superslay-split
            data-testid={`superslay-split-${a}-${b}`}
            data-dragging={live?.pair === `${a}:${b}` ? '' : undefined}
            style={{ order: i * 2 + 1, width: GAP }}
            onPointerDown={(e) => startResize(e, a, b)}
            onPointerMove={resize}
            onPointerUp={endResize}
            onLostPointerCapture={endResize}
            className="relative shrink-0 cursor-col-resize touch-none"
          >
            <span
              aria-hidden
              className="absolute inset-y-3 left-1/2 w-0.5 -translate-x-1/2 rounded-full opacity-0 transition-opacity"
              style={{ background: 'var(--superslay-glow)' }}
            />
          </div>
        )
      })}
      {move?.line && (
        <div
          aria-hidden
          data-superslay-drop
          className="pointer-events-none absolute z-30 w-[3px] rounded-full"
          style={{ ...move.line, background: 'var(--superslay-glow)' }}
        />
      )}
    </div>
  )
}
