/**
 * All slain's particles (`SuperSlayVictory`), drawn on canvases over the panel: the
 * burst (sparks thrown out from the emblem, with a flash over the panel) and the rising
 * embers behind it all. Colors are the theme's (`--warning`, `--ring`, `--foreground`,
 * `--warning-foreground`). Each returns its stop: it cancels its frames and removes
 * what it added — a new question takes the panel at once.
 */

const palette = (el: Element): string[] => {
  const cs = getComputedStyle(el)
  return ['--warning', '--ring', '--foreground', '--warning-foreground'].map((v) =>
    cs.getPropertyValue(v).trim()
  )
}

/** A canvas filling `host`, at the screen's pixel ratio. */
function fill(
  host: HTMLElement
): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; w: number; h: number } | null {
  const canvas = document.createElement('canvas')
  canvas.className = 'ssv-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  const r = host.getBoundingClientRect()
  const g = canvas.getContext('2d')
  if (!g || r.width === 0 || r.height === 0) return null
  const dpr = window.devicePixelRatio || 1
  canvas.width = r.width * dpr
  canvas.height = r.height * dpr
  g.scale(dpr, dpr)
  host.prepend(canvas)
  return { canvas, g, w: r.width, h: r.height }
}

const BURST_SPARKS = 260

/** Sparks thrown out from (`cx`, `cy`) in `host`, and a flash; gone by themselves. */
export function playVictoryBurst(host: HTMLElement, cx: number, cy: number): () => void {
  const flash = document.createElement('div')
  flash.className = 'ssv-flash'
  flash.style.setProperty('--ssv-fx', `${cx}px`)
  flash.style.setProperty('--ssv-fy', `${cy}px`)
  flash.addEventListener('animationend', () => flash.remove())
  host.append(flash)
  const area = fill(host)
  if (!area) return () => flash.remove()
  const { canvas, g, w, h } = area
  const colors = palette(host)
  const sparks = Array.from({ length: BURST_SPARKS }, () => {
    const a = Math.random() * Math.PI * 2
    const v = 4 + Math.random() ** 0.6 * 16
    return {
      x: cx + Math.cos(a) * 40,
      y: cy + Math.sin(a) * 40,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 3,
      r: 1.2 + Math.random() * 3,
      life: 1,
      decay: 0.006 + Math.random() * 0.01,
      color: colors[Math.floor(Math.random() * colors.length)],
      streak: Math.random() < 0.35
    }
  })
  let frame = 0
  const step = (): void => {
    g.clearRect(0, 0, w, h)
    let alive = 0
    for (const p of sparks) {
      if (p.life <= 0) continue
      alive++
      p.vx *= 0.965
      p.vy = p.vy * 0.965 + 0.07
      p.x += p.vx
      p.y += p.vy
      p.life -= p.decay
      g.globalAlpha = Math.max(0, p.life)
      g.fillStyle = p.color
      g.strokeStyle = p.color
      g.shadowColor = p.color
      g.shadowBlur = 10
      g.beginPath()
      if (p.streak) {
        g.lineWidth = p.r * 0.8
        g.moveTo(p.x, p.y)
        g.lineTo(p.x - p.vx * 3, p.y - p.vy * 3)
        g.stroke()
      } else {
        g.arc(p.x, p.y, p.r, 0, Math.PI * 2)
        g.fill()
      }
    }
    if (alive) frame = requestAnimationFrame(step)
    else canvas.remove()
  }
  frame = requestAnimationFrame(step)
  return () => {
    cancelAnimationFrame(frame)
    canvas.remove()
    flash.remove()
  }
}

const EMBERS = 70

/** Embers rising behind all slain, for as long as it shows. */
export function playVictoryEmbers(host: HTMLElement): () => void {
  const area = fill(host)
  if (!area) return () => undefined
  const { canvas, g, w, h } = area
  const colors = palette(host)
  const ember = (y?: number) => ({
    x: Math.random() * w,
    y: y ?? h + 10,
    vy: 0.25 + Math.random() * 0.6,
    sway: Math.random() * Math.PI * 2,
    r: 0.6 + Math.random() * 1.8,
    a: 0.15 + Math.random() * 0.55,
    color: Math.random() < 0.8 ? colors[0] : colors[3]
  })
  const embers = Array.from({ length: EMBERS }, () => ember(Math.random() * h))
  let frame = 0
  const step = (t: number): void => {
    g.clearRect(0, 0, w, h)
    for (const p of embers) {
      p.y -= p.vy
      p.x += Math.sin(t / 1400 + p.sway) * 0.25
      if (p.y < -10) Object.assign(p, ember())
      g.globalAlpha = p.a * Math.min(1, p.y / (h * 0.6))
      g.fillStyle = p.color
      g.shadowColor = p.color
      g.shadowBlur = 8
      g.beginPath()
      g.arc(p.x, p.y, p.r, 0, Math.PI * 2)
      g.fill()
    }
    frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
  return () => {
    cancelAnimationFrame(frame)
    canvas.remove()
  }
}
