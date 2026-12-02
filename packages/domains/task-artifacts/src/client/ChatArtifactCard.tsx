import { createElement, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Loader2 } from 'lucide-react'
import { useHubId, useSubscription } from '@slayzone/transport/client'
import { cn } from '@slayzone/ui'
import { Markdown, MermaidBlock } from '@slayzone/markdown/client'
import {
  getEffectiveRenderMode,
  getExtensionFromTitle,
  type RenderMode,
  type TaskArtifact
} from '@slayzone/task-contracts'
import {
  SLZ_ARTIFACT_SCHEME,
  toArtifactFileUrl,
  toHtmlArtifactPreviewUrl
} from '@slayzone/platform/slz-file-url'
import type { ChatArtifactCardProps } from '@slayzone/task/client/TaskPanels'
import { useTRPC, useTRPCClient } from './trpc'
import { getArtifactIcon } from './ArtifactsPanel.utils'
import { base64ToBytes } from './artifact-downloads'

/**
 * An artifact an agent created, inline in the chat under the turn that made it
 * (`ChatArtifactCardContext` in task-terminals). Shown whole when it fits the
 * chat; taller or wider than that, the card shows the top of it as a preview,
 * fading out, and a click opens it in the artifact panel. HTML lays itself out
 * for a viewport and its frame can't be measured (its own origin): it shows as
 * a thumbnail of a desktop-sized page. Files with nothing to show inline (PDF,
 * archive, font, binary) are the header alone. The header always opens it.
 */

/** Tallest a card's content shows before it becomes a preview. */
export const CHAT_ARTIFACT_MAX_HEIGHT = 360
/** The page size an HTML artifact is laid out at for its thumbnail. */
const HTML_VIEWPORT = { width: 1280, height: 800 }
/** Text read for the card: the start of the file (the card shows the top of anything longer). */
const TEXT_PREVIEW_BYTES = 64 * 1024

/** The artifact `ref` (an id or the CLI's short prefix) names; null when none or ambiguous. */
export function resolveArtifactRef(
  artifacts: readonly TaskArtifact[],
  ref: string
): TaskArtifact | null {
  let match: TaskArtifact | null = null
  for (const artifact of artifacts) {
    if (artifact.id === ref) return artifact
    if (artifact.id.startsWith(ref)) {
      if (match) return null
      match = artifact
    }
  }
  return match
}

/** A fence longer than any backtick run in `text`, so the text can't close it. */
function fenced(text: string, lang: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang}\n${text}\n${fence}`
}

type TextPreview =
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'binary' }
  | { kind: 'missing' }

/** Bumps when the artifact's file changes on disk (the panel's own watcher event). */
function useContentVersion(artifactId: string | undefined): number {
  const trpc = useTRPC()
  const [version, setVersion] = useState(0)
  useSubscription(
    trpc.artifacts.onContentChanged.subscriptionOptions(undefined, {
      enabled: artifactId !== undefined,
      onData: (changed) => {
        if (changed === artifactId) setVersion((v) => v + 1)
      }
    })
  )
  return version
}

function useTextPreview(artifactId: string, version: string): TextPreview | undefined {
  const client = useTRPCClient()
  return useQuery({
    queryKey: ['chat-artifact-text', artifactId, version],
    queryFn: async (): Promise<TextPreview> => {
      const piece = await client.artifacts.readBytesChunk.query({
        id: artifactId,
        offset: 0,
        length: TEXT_PREVIEW_BYTES
      })
      if (!piece) return { kind: 'missing' }
      const bytes = base64ToBytes(piece.data)
      if (bytes.includes(0)) return { kind: 'binary' }
      const truncated = piece.size > bytes.byteLength
      // A cut can split a character: decode leniently, only a whole file must be valid.
      try {
        const text = new TextDecoder('utf-8', { fatal: !truncated }).decode(bytes)
        return { kind: 'text', text, truncated }
      } catch {
        return { kind: 'binary' }
      }
    },
    staleTime: Infinity,
    gcTime: 60_000
  }).data
}

function useFileUrl(
  artifact: TaskArtifact,
  version: string,
  html: boolean
): string | null | undefined {
  const client = useTRPCClient()
  const hubId = useHubId()
  return useQuery({
    queryKey: [
      'chat-artifact-url',
      artifact.id,
      version,
      html,
      hubId,
      artifact.html_theme_override
    ],
    queryFn: async (): Promise<string | null> => {
      const path = await client.artifacts.getFilePath.query({ id: artifact.id })
      if (!path) return null
      if (!html) return toArtifactFileUrl(hubId, artifact.id, path, version)
      const theme = artifact.html_theme_override ?? undefined
      return hubId
        ? toHtmlArtifactPreviewUrl(hubId, artifact.id, path, version, theme)
        : toArtifactFileUrl(null, artifact.id, path, version, theme)
    },
    staleTime: Infinity,
    gcTime: 60_000
  }).data
}

/**
 * The content box: whole when it fits, else clipped to the chat's height with a
 * fade, and a click on it opens the artifact. Measured with a callback ref (the
 * content mounts after its loading state) and a ResizeObserver (images, diagrams
 * and fonts settle after mount).
 */
function FitBox({
  children,
  onOpen,
  label,
  clipped = false
}: {
  children: ReactNode
  onOpen: () => void
  label: string
  /** Only the start of it was read: a preview whatever its height. */
  clipped?: boolean
}) {
  const [measuredOverflow, setOverflows] = useState(false)
  const overflows = clipped || measuredOverflow
  const measure = (inner: HTMLDivElement | null): (() => void) | undefined => {
    if (!inner) return
    const outer = inner.parentElement
    const check = (): void =>
      setOverflows(
        inner.scrollHeight > CHAT_ARTIFACT_MAX_HEIGHT ||
          (outer !== null && inner.scrollWidth > outer.clientWidth + 1)
      )
    const observer = new ResizeObserver(check)
    observer.observe(inner)
    check()
    return () => observer.disconnect()
  }
  return (
    <div
      className={cn('relative overflow-hidden', overflows && 'cursor-pointer')}
      style={{ maxHeight: CHAT_ARTIFACT_MAX_HEIGHT }}
      data-testid="chat-artifact-body"
      data-preview={overflows ? 'true' : undefined}
      onClick={overflows ? onOpen : undefined}
    >
      <div ref={measure} className={cn('min-w-0', overflows && 'pointer-events-none')}>
        {children}
      </div>
      {overflows && (
        <button
          type="button"
          onClick={onOpen}
          className="absolute inset-x-0 bottom-0 flex h-20 items-end justify-center bg-linear-to-b from-transparent to-card pb-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <span className="rounded-md border border-border bg-card px-2 py-0.5 shadow-sm">
            Open {label} to see all
          </span>
        </button>
      )}
    </div>
  )
}

function MarkdownDoc({ text }: { text: string }) {
  return (
    <div className="mk-doc" data-variant="inline" data-readability="compact" data-width="wide">
      <div className="mk-doc-body">
        <Markdown>{text}</Markdown>
      </div>
    </div>
  )
}

function TextBody({
  artifact,
  mode,
  version,
  onOpen
}: {
  artifact: TaskArtifact
  mode: RenderMode
  version: string
  onOpen: () => void
}) {
  const preview = useTextPreview(artifact.id, version)
  if (!preview) return <BodyStatus>Loading…</BodyStatus>
  if (preview.kind !== 'text' || !preview.text.trim()) return null
  const { text, truncated } = preview
  const lang = artifact.language ?? getExtensionFromTitle(artifact.title).slice(1)
  const body =
    mode === 'markdown' ? (
      <MarkdownDoc text={text} />
    ) : mode === 'mermaid-preview' && !truncated ? (
      <div className="p-3">
        <MermaidBlock code={text} />
      </div>
    ) : (
      <MarkdownDoc
        text={fenced(
          text,
          mode === 'diff' ? 'diff' : mode === 'mermaid-preview' ? 'mermaid' : lang
        )}
      />
    )
  return (
    <FitBox onOpen={onOpen} label={artifact.title} clipped={truncated}>
      {body}
    </FitBox>
  )
}

function MediaBody({
  artifact,
  mode,
  version,
  onOpen
}: {
  artifact: TaskArtifact
  mode: 'image' | 'svg-preview' | 'video' | 'audio'
  version: string
  onOpen: () => void
}) {
  const src = useFileUrl(artifact, version, false)
  if (src === undefined) return <BodyStatus>Loading…</BodyStatus>
  if (src === null) return null
  if (mode === 'audio') return <audio controls src={src} className="w-full p-2" />
  if (mode === 'video')
    return (
      <video
        controls
        src={src}
        className="block w-full bg-muted/30 object-contain"
        style={{ maxHeight: CHAT_ARTIFACT_MAX_HEIGHT }}
      />
    )
  // Scaled down to fit when larger than the chat: a click shows it at full size.
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full cursor-pointer justify-center bg-muted/20 p-2"
      aria-label={`Open ${artifact.title}`}
    >
      <img
        src={src}
        alt={artifact.title}
        className="max-w-full object-contain"
        style={{ maxHeight: CHAT_ARTIFACT_MAX_HEIGHT - 16 }}
      />
    </button>
  )
}

/** A desktop-sized page, scaled down to the card's width; a click opens it. */
function HtmlThumbnail({
  artifact,
  version,
  onOpen
}: {
  artifact: TaskArtifact
  version: string
  onOpen: () => void
}) {
  const src = useFileUrl(artifact, version, true)
  const [width, setWidth] = useState(0)
  const measure = (el: HTMLButtonElement | null): (() => void) | undefined => {
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return () => observer.disconnect()
  }
  const scale = width / HTML_VIEWPORT.width
  const sandbox = src?.startsWith(`${SLZ_ARTIFACT_SCHEME}://`)
    ? 'allow-scripts allow-same-origin'
    : 'allow-scripts'
  return (
    <button
      type="button"
      ref={measure}
      onClick={onOpen}
      aria-label={`Open ${artifact.title}`}
      className="relative block w-full cursor-pointer overflow-hidden bg-muted/20"
      style={{ height: Math.min(HTML_VIEWPORT.height * scale, CHAT_ARTIFACT_MAX_HEIGHT) }}
      data-testid="chat-artifact-html"
    >
      {src && width > 0 && (
        <iframe
          src={src}
          sandbox={sandbox}
          title={artifact.title}
          tabIndex={-1}
          aria-hidden
          loading="lazy"
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-background"
          style={{
            width: HTML_VIEWPORT.width,
            height: HTML_VIEWPORT.height,
            transform: `scale(${scale})`
          }}
        />
      )}
      {/* Cut at the chat's height: fade out like a clipped text preview. */}
      {HTML_VIEWPORT.height * scale > CHAT_ARTIFACT_MAX_HEIGHT && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-transparent to-card"
        />
      )}
    </button>
  )
}

function BodyStatus({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
      <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
      {children}
    </div>
  )
}

function CardBody({
  artifact,
  version,
  onOpen
}: {
  artifact: TaskArtifact
  version: string
  onOpen: () => void
}) {
  const mode = getEffectiveRenderMode(artifact.title, artifact.render_mode)
  switch (mode) {
    case 'markdown':
    case 'code':
    case 'diff':
    case 'mermaid-preview':
      return <TextBody artifact={artifact} mode={mode} version={version} onOpen={onOpen} />
    case 'image':
    case 'svg-preview':
    case 'video':
    case 'audio':
      return <MediaBody artifact={artifact} mode={mode} version={version} onOpen={onOpen} />
    case 'html-preview':
      return <HtmlThumbnail artifact={artifact} version={version} onOpen={onOpen} />
    default:
      return null
  }
}

export function ChatArtifactCard({ taskId, artifactRef, title, onOpen }: ChatArtifactCardProps) {
  const trpc = useTRPC()
  const list = useQuery(trpc.artifacts.getByTask.queryOptions({ taskId })).data
  const artifact = list ? resolveArtifactRef(list, artifactRef) : null
  const changes = useContentVersion(artifact?.id)
  // A loaded list without it: another task's, a view's, or deleted — nothing to show.
  if (list && !artifact) return null
  const open = (): void => {
    if (artifact) onOpen(artifact.id)
  }
  return (
    <div
      className="w-full max-w-2xl overflow-hidden rounded-lg border border-border bg-card shadow-sm"
      data-testid="chat-artifact-card"
      data-artifact-id={artifact?.id}
    >
      <button
        type="button"
        onClick={open}
        disabled={!artifact}
        className="group/artifact flex w-full min-w-0 items-center gap-2 border-b border-border/60 px-3 py-2 text-left hover:bg-muted/50"
        title="Open in the artifact panel"
      >
        {artifact ? (
          // The icon component is a constant per render mode (no component made here).
          createElement(getArtifactIcon(artifact), {
            className: 'size-3.5 shrink-0 text-muted-foreground'
          })
        ) : (
          <Loader2 className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" />
        )}
        <span className="min-w-0 truncate text-xs font-medium text-foreground">
          {artifact?.title ?? title}
        </span>
        <span className="shrink-0 text-2xs text-muted-foreground">Artifact</span>
        <ArrowUpRight className="ml-auto size-3.5 shrink-0 text-muted-foreground group-hover/artifact:text-foreground" />
      </button>
      {artifact && (
        <CardBody artifact={artifact} version={`${artifact.updated_at}:${changes}`} onOpen={open} />
      )}
    </div>
  )
}
