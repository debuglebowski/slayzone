import {
  createElement,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode
} from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUpRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  Loader2,
  Minus,
  Plus
} from 'lucide-react'
import { useHubId, useSubscription } from '@slayzone/transport/client'
import {
  cn,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useStableCallback
} from '@slayzone/ui'
import { useHtmlPreviewLinks } from '@slayzone/editor'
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
import {
  parseHtmlPreviewSizeMessage,
  type HtmlPreviewSizeMessage
} from '@slayzone/platform/html-preview-size'
import type { ChatArtifactCardProps } from '@slayzone/task/client/TaskPanels'
import { useTRPC, useTRPCClient } from './trpc'
import { getArtifactIcon } from './ArtifactsPanel.utils'
import { base64ToBytes } from './artifact-downloads'

/**
 * An artifact an agent created, inline in the chat under the turn that made it
 * (`ChatArtifactHostContext` in task-terminals). Shown whole when it fits the
 * chat; taller or wider than that, the card shows the top of it as a preview,
 * fading out, that expands in place (a click on it, or the header's expand). HTML
 * that fits shows at its real size, usable in place; bigger, a thumbnail of a
 * desktop-sized page that expands into the live page (`HtmlBody`). Files with
 * nothing to show inline (PDF, archive, font, binary) are the header alone. The
 * header opens it in the artifact panel or a new panel of its own, and minimizes
 * the card to the header alone (and restores it).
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

/** What every body gets: how it shows, and where to say it is cut down. */
interface BodyProps {
  artifact: TaskArtifact
  version: string
  /** Shown whole rather than as a preview the chat's height. */
  expanded: boolean
  /** Show it whole (a click on a preview). */
  onExpand: () => void
  /** Open it in the artifact panel. */
  onOpen: () => void
  /** The body shows less than all of it: the header offers to expand it. */
  onClipped: (clipped: boolean) => void
}

/** Tell the card whether this body is cut down. */
function useReportClipped(clipped: boolean, onClipped: (clipped: boolean) => void): void {
  useEffect(() => onClipped(clipped), [clipped, onClipped])
}

/**
 * The content box: whole when it fits, else clipped to the chat's height with a
 * fade, and a click on it expands it. Measured with a callback ref (the content
 * mounts after its loading state) and a ResizeObserver (images, diagrams and
 * fonts settle after mount). Expanded, it shows all of it — all that was read:
 * of a file longer than that, it says so and offers the panel.
 */
function FitBox({
  children,
  expanded,
  onExpand,
  onOpen,
  onClipped,
  label,
  truncated = false
}: Omit<BodyProps, 'artifact' | 'version'> & {
  children: ReactNode
  label: string
  /** Only the start of it was read. */
  truncated?: boolean
}) {
  const [measuredOverflow, setOverflows] = useState(false)
  const clipped = truncated || measuredOverflow
  useReportClipped(clipped, onClipped)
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
  const preview = clipped && !expanded
  return (
    <div
      className={cn(
        'relative',
        expanded ? 'overflow-x-auto' : 'overflow-hidden',
        preview && 'cursor-pointer'
      )}
      style={expanded ? undefined : { maxHeight: CHAT_ARTIFACT_MAX_HEIGHT }}
      data-testid="chat-artifact-body"
      data-preview={preview ? 'true' : undefined}
      data-expanded={expanded ? 'true' : undefined}
      onClick={preview ? onExpand : undefined}
    >
      <div ref={measure} className={cn('min-w-0', preview && 'pointer-events-none')}>
        {children}
      </div>
      {preview && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onExpand()
          }}
          className="absolute inset-x-0 bottom-0 flex h-20 items-end justify-center bg-linear-to-b from-transparent to-card pb-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <span className="rounded-md border border-border bg-card px-2 py-0.5 shadow-sm">
            Show all
          </span>
        </button>
      )}
      {expanded && truncated && (
        <div className="border-t border-border/60 px-3 py-1.5 text-center text-xs text-muted-foreground">
          This is the start of it.{' '}
          <button type="button" onClick={onOpen} className="underline hover:text-foreground">
            Open {label}
          </button>{' '}
          to see all.
        </div>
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

function TextBody({ mode, ...props }: BodyProps & { mode: RenderMode }) {
  const { artifact, version } = props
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
    <FitBox
      expanded={props.expanded}
      onExpand={props.onExpand}
      onOpen={props.onOpen}
      onClipped={props.onClipped}
      label={artifact.title}
      truncated={truncated}
    >
      {body}
    </FitBox>
  )
}

/** Tallest an image shows in a preview (the box's padding fits under the chat's height). */
const IMAGE_PREVIEW_HEIGHT = CHAT_ARTIFACT_MAX_HEIGHT - 16

function MediaBody({
  mode,
  artifact,
  version,
  expanded,
  onExpand,
  onOpen,
  onClipped
}: BodyProps & { mode: 'image' | 'svg-preview' | 'video' | 'audio' }) {
  const src = useFileUrl(artifact, version, false)
  // Taller than the preview once scaled to the card's width: it can expand.
  const [tall, setTall] = useState(false)
  useReportClipped(tall, onClipped)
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
  // Scaled down to fit when larger than the chat: a click shows it whole, then opens it.
  return (
    <button
      type="button"
      onClick={tall && !expanded ? onExpand : onOpen}
      className="flex w-full cursor-pointer justify-center bg-muted/20 p-2"
      aria-label={tall && !expanded ? `Show all of ${artifact.title}` : `Open ${artifact.title}`}
    >
      <img
        src={src}
        alt={artifact.title}
        onLoad={(event) => {
          const img = event.currentTarget
          const width = (img.parentElement?.clientWidth ?? 0) - 16
          if (!img.naturalWidth || width <= 0) return
          setTall(img.naturalHeight * Math.min(1, width / img.naturalWidth) > IMAGE_PREVIEW_HEIGHT)
        }}
        className="max-w-full object-contain"
        style={expanded ? undefined : { maxHeight: IMAGE_PREVIEW_HEIGHT }}
      />
    </button>
  )
}

/**
 * How an HTML artifact shows in the card, decided once from the size its page
 * reports (`@slayzone/platform/html-preview-size`) when laid out at the card's
 * width: `inline` — it fits the chat, so it shows at its real size and the user
 * can use it right there; `thumbnail` — taller or wider than the chat, so a
 * desktop-sized page scaled down to the card. `null` while measuring. The fit is
 * decided once: an inline page that grows afterwards stays inline and scrolls
 * inside its frame from the chat's height on — flipping a page the user is using
 * into a thumbnail would take it out from under them. Either way it can expand:
 * the live page at the card's width, at its full height.
 */
export interface HtmlLayout {
  fit: 'inline' | 'thumbnail' | null
  /** The page's content height, px, as last reported. */
  height: number
  /** The last reported size fit the chat. */
  fits: boolean
}

export const HTML_MEASURING: HtmlLayout = {
  fit: null,
  height: CHAT_ARTIFACT_MAX_HEIGHT,
  fits: false
}

/** Apply a size report: decides once the page has loaded. */
export function nextHtmlLayout(prev: HtmlLayout, size: HtmlPreviewSizeMessage): HtmlLayout {
  const height = Math.max(1, size.height)
  if (prev.fit) return { ...prev, height }
  const fits = size.height <= CHAT_ARTIFACT_MAX_HEIGHT && size.width <= size.viewportWidth + 1
  return { fit: size.complete ? (fits ? 'inline' : 'thumbnail') : null, height, fits }
}

/** Stop waiting for a settled size: decide on the last one (none = thumbnail). */
export function settleHtmlLayout(prev: HtmlLayout): HtmlLayout {
  return prev.fit ? prev : { ...prev, fit: prev.fits ? 'inline' : 'thumbnail' }
}

/** Less than all of the page shows: a thumbnail, or an inline page grown past the chat's height. */
export function htmlLayoutClipped(layout: HtmlLayout): boolean {
  return (
    layout.fit === 'thumbnail' ||
    (layout.fit === 'inline' && layout.height > CHAT_ARTIFACT_MAX_HEIGHT)
  )
}

/** How long a loaded page may take to report a settled size before the card decides. */
const HTML_SETTLE_MS = 3000

/**
 * An HTML artifact: inline at its real size when it fits the chat, else a
 * thumbnail of a desktop-sized page; expanded, the live page whole (see
 * `HtmlLayout`). One iframe throughout, so nothing reloads the page. No size
 * report at all (a host that does not inject the reporter): a thumbnail, once
 * the page has loaded.
 */
function HtmlBody({
  artifact,
  version,
  expanded,
  onExpand,
  onClipped,
  onOpenUrl
}: BodyProps & { onOpenUrl?: (url: string) => void }) {
  const src = useFileUrl(artifact, version, true)
  const client = useTRPCClient()
  const [width, setWidth] = useState(0)
  const [layout, setLayout] = useState(HTML_MEASURING)
  const [loaded, setLoaded] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  useReportClipped(htmlLayoutClipped(layout), onClipped)
  const measure = (el: HTMLDivElement | null): (() => void) | undefined => {
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return () => observer.disconnect()
  }
  useHtmlPreviewLinks(iframeRef, (url, target) => {
    if (target === 'in-app-browser' && onOpenUrl) onOpenUrl(url)
    else void client.app.shell.openExternal.mutate({ url })
  })
  const handleMessage = useStableCallback((event: MessageEvent) => {
    const frame = iframeRef.current?.contentWindow
    if (!frame || event.source !== frame) return
    const size = parseHtmlPreviewSizeMessage(event.data)
    if (size) setLayout((prev) => nextHtmlLayout(prev, size))
  })
  useEffect(() => {
    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [handleMessage])
  const decided = layout.fit !== null
  useEffect(() => {
    if (!loaded || decided) return
    const timer = window.setTimeout(() => setLayout(settleHtmlLayout), HTML_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [loaded, decided])

  const show = !decided ? 'measuring' : expanded ? 'whole' : layout.fit
  const scale = width / HTML_VIEWPORT.width
  const thumbnailHeight = Math.min(HTML_VIEWPORT.height * scale, CHAT_ARTIFACT_MAX_HEIGHT)
  // The live page's frame: measured at the chat's height (a page fits when its
  // content does), then its content's height — whole, or up to the chat's.
  const frameHeight =
    show === 'measuring'
      ? CHAT_ARTIFACT_MAX_HEIGHT
      : show === 'whole'
        ? layout.height
        : Math.min(layout.height, CHAT_ARTIFACT_MAX_HEIGHT)
  const sandbox = src?.startsWith(`${SLZ_ARTIFACT_SCHEME}://`)
    ? 'allow-scripts allow-same-origin'
    : 'allow-scripts'
  return (
    <div
      ref={measure}
      className="relative w-full overflow-hidden bg-muted/20"
      style={{ height: show === 'thumbnail' ? thumbnailHeight : frameHeight }}
      data-testid="chat-artifact-html"
      data-fit={layout.fit ?? undefined}
      data-expanded={expanded ? 'true' : undefined}
    >
      {src && width > 0 && (
        <iframe
          ref={iframeRef}
          src={src}
          sandbox={sandbox}
          title={artifact.title}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          {...(show === 'thumbnail' ? { tabIndex: -1, 'aria-hidden': true } : {})}
          className={cn(
            'absolute left-0 top-0 border-0 bg-background',
            show === 'thumbnail' && 'pointer-events-none origin-top-left',
            show === 'measuring' && 'invisible'
          )}
          style={
            show === 'thumbnail'
              ? {
                  width: HTML_VIEWPORT.width,
                  height: HTML_VIEWPORT.height,
                  transform: `scale(${scale})`
                }
              : { width, height: frameHeight }
          }
        />
      )}
      {show === 'thumbnail' && (
        <button
          type="button"
          onClick={onExpand}
          aria-label={`Show all of ${artifact.title}`}
          className="absolute inset-0 block cursor-pointer"
        >
          {/* Cut at the chat's height: fade out like a clipped text preview. */}
          {HTML_VIEWPORT.height * scale > CHAT_ARTIFACT_MAX_HEIGHT && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-transparent to-card"
            />
          )}
        </button>
      )}
    </div>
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

function CardBody(props: BodyProps & { onOpenUrl?: (url: string) => void }) {
  const { artifact, onOpenUrl, ...rest } = props
  const mode = getEffectiveRenderMode(artifact.title, artifact.render_mode)
  switch (mode) {
    case 'markdown':
    case 'code':
    case 'diff':
    case 'mermaid-preview':
      return <TextBody artifact={artifact} mode={mode} {...rest} />
    case 'image':
    case 'svg-preview':
    case 'video':
    case 'audio':
      return <MediaBody artifact={artifact} mode={mode} {...rest} />
    case 'html-preview':
      return <HtmlBody artifact={artifact} onOpenUrl={onOpenUrl} {...rest} />
    default:
      return null
  }
}

function HeaderAction({
  label,
  icon: Icon,
  onClick
}: {
  label: string
  icon: ComponentType<{ className?: string }>
  onClick: () => void
}) {
  return (
    <HeaderTooltip label={label}>
      <IconButton
        variant="ghost"
        className="size-6 text-muted-foreground hover:text-foreground"
        aria-label={label}
        onClick={onClick}
      >
        <Icon className="size-3.5" />
      </IconButton>
    </HeaderTooltip>
  )
}

function HeaderTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

export function ChatArtifactCard({
  taskId,
  artifactRef,
  title,
  onOpen,
  onOpenInNewPanel,
  onOpenUrl,
  expanded,
  onExpandedChange,
  minimized,
  onMinimizedChange
}: ChatArtifactCardProps) {
  const trpc = useTRPC()
  const list = useQuery(trpc.artifacts.getByTask.queryOptions({ taskId })).data
  const artifact = list ? resolveArtifactRef(list, artifactRef) : null
  const changes = useContentVersion(artifact?.id)
  // The body shows less than all of it: the header offers to expand it.
  const [clipped, setClipped] = useState(false)
  // A loaded list without it: another task's, a view's, or deleted — nothing to show.
  if (list && !artifact) return null
  const open = (): void => {
    if (artifact) onOpen(artifact.id)
  }
  return (
    <div
      className="w-full max-w-2xl overflow-hidden rounded-lg border-2 border-border bg-card shadow-sm"
      data-testid="chat-artifact-card"
      data-artifact-id={artifact?.id}
    >
      <div
        className={cn(
          'flex min-w-0 items-center gap-0.5 pr-1.5',
          !minimized && artifact && 'border-b border-border/60'
        )}
      >
        <HeaderTooltip label="Open in artifact panel">
          <button
            type="button"
            onClick={open}
            disabled={!artifact}
            className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3 pr-1 text-left"
          >
            {artifact ? (
              // The icon component is a constant per render mode (no component made here).
              createElement(getArtifactIcon(artifact), {
                className: 'size-3.5 shrink-0 text-muted-foreground'
              })
            ) : (
              <Loader2 className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" />
            )}
            <span className="min-w-0 truncate text-xs font-medium text-foreground hover:underline">
              {artifact?.title ?? title}
            </span>
            <span className="shrink-0 text-2xs text-muted-foreground">Artifact</span>
          </button>
        </HeaderTooltip>
        {artifact && !minimized && (clipped || expanded) && (
          <HeaderAction
            label={expanded ? 'Collapse' : 'Expand'}
            icon={expanded ? ChevronsDownUp : ChevronsUpDown}
            onClick={() => onExpandedChange(!expanded)}
          />
        )}
        {artifact && (
          <HeaderAction label="Open in artifact panel" icon={ArrowUpRight} onClick={open} />
        )}
        {artifact && onOpenInNewPanel && (
          <HeaderAction
            label="Open in new panel"
            icon={Columns2}
            onClick={() => onOpenInNewPanel(artifact.id)}
          />
        )}
        <HeaderAction
          label={minimized ? 'Restore' : 'Minimize'}
          icon={minimized ? Plus : Minus}
          onClick={() => onMinimizedChange(!minimized)}
        />
      </div>
      {artifact && !minimized && (
        <CardBody
          artifact={artifact}
          version={`${artifact.updated_at}:${changes}`}
          expanded={expanded}
          onExpand={() => onExpandedChange(true)}
          onOpen={open}
          onClipped={setClipped}
          onOpenUrl={onOpenUrl}
        />
      )}
    </div>
  )
}
