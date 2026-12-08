import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { MediaView } from './MediaView'
import { mermaidInitOptions } from '../mermaid-config'

/**
 * Reads `dark`/`light` from the `<html>` element and re-subscribes when the
 * `class` attribute mutates. Provider-free so MermaidBlock works in detached
 * React roots (e.g. ProseMirror NodeViews) where ThemeContext isn't reachable.
 */
function useThemeVariant(): 'dark' | 'light' {
  return useSyncExternalStore(
    (onChange) => {
      const obs = new MutationObserver(onChange)
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
      return () => obs.disconnect()
    },
    () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'),
    () => 'dark'
  )
}

const MAX_CACHE = 50

type Mermaid = typeof import('mermaid')['default']

let mermaidInflight: Promise<Mermaid> | null = null
let mermaidTheme: 'dark' | 'default' | null = null
let mermaidIdCounter = 0
const svgCache = new Map<string, string>()

// Options: `mermaidInitOptions` (shared with the phone's artifact pages).
async function getMermaid(theme: 'dark' | 'light'): Promise<Mermaid> {
  const target: 'dark' | 'default' = theme === 'dark' ? 'dark' : 'default'

  if (!mermaidInflight) {
    mermaidInflight = import('mermaid').then((mod) => {
      mod.default.initialize(mermaidInitOptions(theme))
      mermaidTheme = target
      return mod.default
    })
    return mermaidInflight
  }

  const m = await mermaidInflight
  if (mermaidTheme !== target) {
    svgCache.clear()
    m.initialize(mermaidInitOptions(theme))
    mermaidTheme = target
  }
  return m
}

export interface MermaidBlockProps {
  code: string
  fill?: boolean
}

/** Renders already in flight, keyed like `svgCache` — one render per diagram. */
const pendingRenders = new Map<string, Promise<string | null>>()

const diagramKey = (theme: 'dark' | 'light', code: string) => `${theme}\u0000${code}`

function rememberSvg(key: string, svg: string) {
  svgCache.delete(key)
  svgCache.set(key, svg)
  while (svgCache.size > MAX_CACHE) {
    const oldest = svgCache.keys().next().value
    if (oldest === undefined) break
    svgCache.delete(oldest)
  }
}

/** Resolves to the SVG markup, or `null` when Mermaid rejects or yields nothing. */
function renderDiagram(key: string, code: string, theme: 'dark' | 'light'): Promise<string | null> {
  const pending = pendingRenders.get(key)
  if (pending) return pending
  const job = getMermaid(theme)
    .then((mermaid) => mermaid.render(`slz-mermaid-${++mermaidIdCounter}`, code))
    .then(({ svg }) => {
      if (!svg) throw new Error('Mermaid produced an empty diagram')
      rememberSvg(key, svg)
      return svg
    })
    .catch((err: unknown) => {
      console.warn('[MermaidBlock] could not render diagram:', err)
      return null
    })
    .finally(() => pendingRenders.delete(key))
  pendingRenders.set(key, job)
  return job
}

/** Outcome of the last finished render, tagged with the diagram it belongs to. */
interface Rendered {
  key: string
  svg: string | null
}

export function MermaidBlock({ code, fill = false }: MermaidBlockProps) {
  const theme = useThemeVariant()
  const key = diagramKey(theme, code)
  const [rendered, setRendered] = useState<Rendered | null>(null)

  // Only an outcome for *this* key counts — a stale diagram/error is never shown.
  const cachedSvg = svgCache.get(key)
  const own = rendered?.key === key ? rendered : null
  const svg = cachedSvg ?? own?.svg ?? null
  const failed = cachedSvg === undefined && own !== null && own.svg === null

  useEffect(() => {
    if (svgCache.has(key)) return
    let current = true
    void renderDiagram(key, code, theme).then((out) => {
      if (current) setRendered({ key, svg: out })
    })
    return () => {
      current = false
    }
  }, [key, code, theme])

  if (failed) {
    return (
      <pre className="my-2 overflow-x-auto rounded-md border border-border bg-muted/30 p-3 text-xs">
        <code>{code}</code>
      </pre>
    )
  }

  if (svg === null) {
    return (
      <div
        aria-busy="true"
        className={
          fill
            ? 'flex-1 min-h-0 animate-pulse bg-muted/40'
            : 'my-2 h-12 w-full animate-pulse rounded-md bg-muted/40'
        }
      />
    )
  }

  if (fill) return <FillMermaid svg={svg} />

  return (
    <div
      className="my-2 overflow-x-auto rounded-md border border-border bg-muted/30 p-3 [&>svg]:h-auto! [&>svg]:w-full! [&>svg]:max-w-full! [&>svg]:bg-transparent!"
      // Mermaid output, rendered with securityLevel 'strict'
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

function FillMermaid({ svg }: { svg: string }) {
  const source = useMemo(() => ({ kind: 'svg' as const, svg }), [svg])
  return (
    <div className="flex-1 min-h-0 bg-muted/30 relative overflow-hidden">
      <MediaView source={source} className="absolute inset-0" />
    </div>
  )
}
