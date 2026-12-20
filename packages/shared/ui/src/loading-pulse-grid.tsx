import { useEffect, useState, type CSSProperties } from 'react'

const LOADING_TEXTS = [
  'Reticulating splines...',
  'Warming up the hamsters...',
  'Convincing electrons to cooperate...',
  'Bribing the CPU...',
  'Downloading more RAM...',
  'Asking ChatGPT for help... jk',
  'Untangling the spaghetti code...',
  'Feeding the neural network...',
  'Compiling excuses...',
  'Reversing the polarity...',
  'Spinning up the flux capacitor...',
  'Negotiating with the kernel...',
  'Teaching bits to be bytes...',
  'Consulting the magic 8-ball...',
  'Adjusting the vibes...'
]

/** One line shows this long; it fades out for the last {@link FADE_MS} of it. */
const LINE_MS = 3000
const FADE_MS = 300
/** The wave's period (`pulse-grid-wave` in @slayzone/theme-css). */
const WAVE_MS = 2000
/** Which line the window starts at: random per window, then shared by every loader in it. */
const LINE_OFFSET = Math.floor(Math.random() * LOADING_TEXTS.length)

const now = (): number => performance.now()

/** The line and whether it shows (not mid-fade) at `t`. */
export function pulseGridLineAt(t: number): { text: string; shown: boolean } {
  const index = (Math.floor(t / LINE_MS) + LINE_OFFSET) % LOADING_TEXTS.length
  return { text: LOADING_TEXTS[index], shown: t % LINE_MS < LINE_MS - FADE_MS }
}

/**
 * The loader's line and wave run on one clock for the whole window, not from each
 * loader's mount: a pane whose loading hands from one stage to the next (its chat's
 * restoration slot, then its history load) unmounts one loader and mounts another,
 * and with per-mount state that read as a new loader — a new random line, the wave
 * starting over. On the shared clock the next loader continues exactly where the
 * last one was, so the stages read as one.
 */
function usePulseGridLine(): { text: string; shown: boolean } {
  const [line, setLine] = useState(() => pulseGridLineAt(now()))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const next = (): void => {
      const t = now()
      setLine(pulseGridLineAt(t))
      const into = t % LINE_MS
      // The next change: the fade-out, else the next line.
      const wait = into < LINE_MS - FADE_MS ? LINE_MS - FADE_MS - into : LINE_MS - into
      timer = setTimeout(next, wait + 1)
    }
    next()
    return () => clearTimeout(timer)
  }, [])
  return line
}

/**
 * The dot field is a tiled background rather than one element per dot, so its
 * cost is two elements and one disc of pixels no matter how large the pane is.
 * What kills the old square outline is that the field's edge is now the mask,
 * not the last row of dots: a fixed-radius circle fading to nothing, landing on
 * dots that keep going underneath it. The layer is sized to that circle so no
 * dot is painted only to be masked away; the second mask layer takes over in
 * panes too small to hold it, fading to the box instead of being clipped.
 *
 * Its CSS (the `.pulse-grid-*` rules, the `--pulse-grid-wave` @property and its
 * @keyframes) lives in @slayzone/theme-css, not in a <style> rendered here: every
 * hidden terminal shows this loader while it boots, and inserting or removing a
 * stylesheet that registers a property / declares keyframes restyles the WHOLE
 * document — once per loader mount and once per unmount.
 */
export function PulseGrid() {
  const { text, shown } = usePulseGridLine()
  // The wave's phase from the shared clock: a negative delay starts it mid-cycle.
  const [wave] = useState<CSSProperties>(() => ({ animationDelay: `${-(now() % WAVE_MS)}ms` }))

  return (
    <div className="relative h-full w-full overflow-hidden text-muted-foreground">
      <div className="pulse-grid-field">
        <div className="pulse-grid-dots absolute inset-0 opacity-15" />
        <div
          className="pulse-grid-dots pulse-grid-dots--wave absolute inset-0 opacity-80"
          style={wave}
        />
      </div>
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <span
          className="text-xs font-mono text-muted-foreground transition-opacity duration-300 whitespace-nowrap backdrop-blur-sm rounded-full px-3 py-1"
          style={{ opacity: shown ? 1 : 0 }}
        >
          {text}
        </span>
      </div>
    </div>
  )
}
