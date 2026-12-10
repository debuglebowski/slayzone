import { Swords } from 'lucide-react'
import { sessionLeftMs, type SuperSlayCorner as Corner } from '@slayzone/tabs-state'
import { useNow } from '@slayzone/ui'
import type { SuperSlaySession } from './superSlayStore'

/** The sparks rising off Ember's swords: where each starts, drifts, how long it takes. */
const EMBERS = [
  { x: 9, dx: -7, d: 2.2, delay: 0 },
  { x: 15, dx: 4, d: 2.8, delay: 0.7 },
  { x: 20, dx: 8, d: 2.4, delay: 1.4 },
  { x: 12, dx: -2, d: 3.1, delay: 1.9 },
  { x: 17, dx: -9, d: 2.6, delay: 0.35 }
]

/** How much of the session is left, 0–1; a session without a length is never used up. */
function useSessionLeft(session: SuperSlaySession | null, minutes: number): number {
  const now = useNow(1000)
  const left = session ? sessionLeftMs(session, minutes, now) : null
  if (left === null || !session) return 1
  return Math.min(1, Math.max(0, left / (minutes * 60_000 + session.extendedMs)))
}

/**
 * SuperSlay's name, top left: one of nine looks (`corner`, a different one each time
 * SuperSlay opens), each in the current task's project color and exactly as tall as
 * the others. Ring shows the session's time left, Badge the tasks waiting, Combo the
 * tasks slain. The looks are drawn in CSS (theme-css, `.ssc-*`).
 */
export function SuperSlayCorner({
  corner,
  session,
  sessionMinutes,
  waiting,
  slain
}: {
  corner: Corner
  session: SuperSlaySession | null
  sessionMinutes: number
  waiting: number
  slain: number
}): React.JSX.Element {
  const left = useSessionLeft(session, sessionMinutes)
  return (
    <span data-testid="superslay-title" data-corner={corner} className="ssc">
      <span className="sr-only">SuperSlay</span>
      <span aria-hidden="true" className="ssc-look">
        {corner === 'ring' && (
          <>
            <span className="ssc-ring-mark">
              <svg viewBox="0 0 36 36" className="ssc-ring">
                <circle cx="18" cy="18" r="15" className="ssc-ring-track" />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  className="ssc-ring-fill"
                  style={{ '--p': left } as React.CSSProperties}
                />
              </svg>
              <Swords className="ssc-ring-swords" />
            </span>
            <span className="ssc-word">
              Super<span className="ssc-sheen">Slay</span>
            </span>
          </>
        )}
        {corner === 'tile' && (
          <>
            <span className="ssc-tile">
              <Swords className="ssc-tile-ico" />
            </span>
            <span className="ssc-tile-word">SuperSlay</span>
          </>
        )}
        {corner === 'combo' && (
          <>
            <span className="ssc-combo-word">
              SUPER<em>SLAY</em>
            </span>
            <span className="ssc-combo" data-testid="superslay-corner-slain">
              <b>×{slain}</b>
              <i />
            </span>
          </>
        )}
        {corner === 'neon' && (
          <>
            <span className="ssc-neon-ico">
              <Swords />
            </span>
            <span className="ssc-neon">SuperSlay</span>
          </>
        )}
        {corner === 'blade' && (
          <>
            <Swords className="ssc-blade-ico" />
            <span className="ssc-blade">SuperSlay</span>
          </>
        )}
        {corner === 'badge' && (
          <span className="ssc-badge">
            <Swords className="ssc-badge-ico" />
            <span>SuperSlay</span>
            <span className="ssc-badge-n" data-testid="superslay-corner-waiting">
              {waiting}
            </span>
          </span>
        )}
        {corner === 'stack' && (
          <>
            <Swords className="ssc-stack-ico" />
            <span className="ssc-stack">
              <small>SUPER</small>
              <b>SLAY</b>
            </span>
          </>
        )}
        {corner === 'ember' && (
          <>
            <span className="ssc-ember">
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
            <span className="ssc-ember-word">SuperSlay</span>
          </>
        )}
        {corner === 'prompt' && (
          <span className="ssc-prompt">
            <span className="ssc-prompt-sig">❯</span>
            <span className="ssc-prompt-txt">superslay</span>
            <span className="ssc-prompt-caret" />
          </span>
        )}
      </span>
    </span>
  )
}
