import { Swords } from 'lucide-react'
import type { SlayModeCorner as Corner } from '@slayzone/tabs-state'
import { useNow } from '@slayzone/ui'
import { restProgress } from './SlayModeRest'
import { SlayModeTip } from './SlayModeTip'
import type { RestControls } from './useRest'

/** The sparks rising off Ember's swords: where each starts, drifts, how long it takes. */
const EMBERS = [
  { x: 9, dx: -7, d: 2.2, delay: 0 },
  { x: 15, dx: 4, d: 2.8, delay: 0.7 },
  { x: 20, dx: 8, d: 2.4, delay: 1.4 },
  { x: 12, dx: -2, d: 3.1, delay: 1.9 },
  { x: 17, dx: -9, d: 2.6, delay: 0.35 }
]

/** The corner's tip: the name, and what its look counts (Ring, Badge, Combo). */
function cornerTip(corner: Corner, waiting: number, slain: number): string {
  if (corner === 'ring') return 'Slay Mode — the ring fills toward your next break'
  if (corner === 'badge') return `Slay Mode — ${waiting} waiting on you`
  if (corner === 'combo') return `Slay Mode — ×${slain}: slain this session`
  return 'Slay Mode — the tasks waiting on you, one at a time'
}

/**
 * Slay Mode's name, top left: one of nine looks (`corner`, a different one each time
 * Slay Mode opens), each in the current task's project color and exactly as tall as
 * the others. Ring shows the rest meter (filling toward the next break), Badge the tasks waiting, Combo the
 * tasks slain. The looks are drawn in CSS (theme-css, `.smc-*`). Its tip says which,
 * and the Slay Mode key (⇧⌘S); out of the window's drag region, so it gets the hover.
 */
export function SlayModeCorner({
  rest,
  ...props
}: {
  corner: Corner
  rest: RestControls
  waiting: number
  slain: number
}): React.JSX.Element {
  return <SlayModeCornerLook {...props} meter={restProgress(rest, useNow(1000))} />
}

/** The corner as drawn; `meter`: Ring's fill, 0–1. */
export function SlayModeCornerLook({
  corner,
  meter,
  waiting,
  slain
}: {
  corner: Corner
  meter: number
  waiting: number
  slain: number
}): React.JSX.Element {
  return (
    <SlayModeTip tip={cornerTip(corner, waiting, slain)} shortcut="slay-mode">
      <span data-testid="slay-mode-title" data-corner={corner} className="ssc window-no-drag">
        <span className="sr-only">Slay Mode</span>
        <span aria-hidden="true" className="smc-look">
          {corner === 'ring' && (
            <>
              <span className="smc-ring-mark">
                <svg viewBox="0 0 36 36" className="smc-ring">
                  <circle cx="18" cy="18" r="15" className="smc-ring-track" />
                  <circle
                    cx="18"
                    cy="18"
                    r="15"
                    className="smc-ring-fill"
                    style={{ '--p': meter } as React.CSSProperties}
                  />
                </svg>
                <Swords className="smc-ring-swords" />
              </span>
              <span className="smc-word">
                <span className="smc-sheen">Slay</span> Mode
              </span>
            </>
          )}
          {corner === 'tile' && (
            <>
              <span className="smc-tile">
                <Swords className="smc-tile-ico" />
              </span>
              <span className="smc-tile-word">Slay Mode</span>
            </>
          )}
          {corner === 'combo' && (
            <>
              <span className="smc-combo-word">
                <em>SLAY</em> MODE
              </span>
              <span className="smc-combo" data-testid="slay-mode-corner-slain">
                <b>×{slain}</b>
                <i />
              </span>
            </>
          )}
          {corner === 'neon' && (
            <>
              <span className="smc-neon-ico">
                <Swords />
              </span>
              <span className="smc-neon">Slay Mode</span>
            </>
          )}
          {corner === 'blade' && (
            <>
              <Swords className="smc-blade-ico" />
              <span className="smc-blade">Slay Mode</span>
            </>
          )}
          {corner === 'badge' && (
            <span className="smc-badge">
              <Swords className="smc-badge-ico" />
              <span>Slay Mode</span>
              <span className="smc-badge-n" data-testid="slay-mode-corner-waiting">
                {waiting}
              </span>
            </span>
          )}
          {corner === 'stack' && (
            <>
              <Swords className="smc-stack-ico" />
              <span className="smc-stack">
                <b>SLAY</b>
                <small>MODE</small>
              </span>
            </>
          )}
          {corner === 'ember' && (
            <>
              <span className="smc-ember">
                <Swords />
                {EMBERS.map((e) => (
                  <i
                    key={e.x}
                    style={
                      {
                        '--x': `${e.x}px`,
                        '--dx': `${e.dx}px`,
                        '--d': `${e.d}s`,
                        '--delay': `${e.delay}s`
                      } as React.CSSProperties
                    }
                  />
                ))}
              </span>
              <span className="smc-ember-word">Slay Mode</span>
            </>
          )}
          {corner === 'prompt' && (
            <span className="smc-prompt">
              <span className="smc-prompt-sig">❯</span>
              <span className="smc-prompt-txt">slay-mode</span>
              <span className="smc-prompt-caret" />
            </span>
          )}
        </span>
      </span>
    </SlayModeTip>
  )
}
