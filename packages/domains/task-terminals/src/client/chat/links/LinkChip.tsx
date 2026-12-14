import { useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { FileCode, Globe, Mail, MonitorSmartphone } from 'lucide-react'
import { TINTED_CHIP, TINTED_CHIP_ICON } from '@slayzone/refs/client'
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@slayzone/ui'
import type { ChatLinkKind, ChatLinkView } from './link-view'

/** Each kind's colour: theme tokens only, so every theme (and light/dark) tints its own way. */
const KIND_COLOR: Record<ChatLinkKind, string> = {
  web: 'var(--link)',
  docs: 'var(--chart-2)',
  github: 'var(--foreground)',
  figma: 'var(--agent)',
  linear: 'var(--info)',
  slack: 'var(--chart-4)',
  mail: 'var(--destructive)',
  gdoc: 'var(--chart-1)',
  video: 'var(--destructive)',
  qa: 'var(--warning)',
  local: 'var(--success)',
  file: 'var(--chart-3)'
}

/**
 * The chip: the reference chips' shape and tint (`@slayzone/refs` `TINTED_CHIP`), `--k` set
 * to the kind's colour, so a link out reads apart from a link into SlayZone by colour alone.
 */
const CHIP =
  'not-prose mx-px inline-flex max-w-72 min-w-0 items-center gap-[5px] rounded-md border px-2 py-px align-middle text-xs font-normal leading-[18px] text-foreground no-underline hover:no-underline ' +
  TINTED_CHIP

const ICON = 'size-3 shrink-0 text-(--k)'

/** `origin`s whose favicon failed: later chips draw the fallback at once (no flash per re-render). */
const missingFavicons = new Set<string>()

function Favicon({ origin }: { origin: string }): React.JSX.Element {
  const [missing, setMissing] = useState(() => missingFavicons.has(origin))
  const fail = (): void => {
    missingFavicons.add(origin)
    setMissing(true)
  }
  if (missing) return <Globe aria-hidden className={ICON} />
  return (
    <img
      src={`${origin}/favicon.ico`}
      alt=""
      aria-hidden
      draggable={false}
      referrerPolicy="no-referrer"
      data-chat-link-favicon=""
      // A dark favicon (GitHub's) disappears on a dark chip: dark mode puts it on a light plate.
      className="size-3 shrink-0 rounded-[2px] object-contain dark:size-[13px] dark:rounded-[3px] dark:bg-foreground dark:p-px"
      onLoad={(e) => {
        // A 1×1 answer is a placeholder, not an icon.
        if (e.currentTarget.naturalWidth <= 1) fail()
      }}
      onError={fail}
    />
  )
}

function KindIcon({ view }: { view: ChatLinkView }): React.JSX.Element {
  if (view.faviconOrigin) return <Favicon key={view.faviconOrigin} origin={view.faviconOrigin} />
  if (view.kind === 'file') return <FileCode aria-hidden className={ICON} />
  if (view.kind === 'mail') return <Mail aria-hidden className={ICON} />
  if (view.kind === 'local') return <MonitorSmartphone aria-hidden className={ICON} />
  return <Globe aria-hidden className={ICON} />
}

type AnchorProps = Omit<ComponentProps<'a'>, 'children'>

/**
 * A link in a chat message as a chip: the site's favicon (or its kind's icon), then the
 * link's own text, or for a bare URL a short form of it (`vercel/next.js #58421`). The
 * tooltip is the full target alone, after the same icon. A plain `<a href>`: the chat's click handling opens it
 * (`openChatLink`), so behaviour is the same as before chips.
 */
export function LinkChip({
  view,
  label,
  anchor
}: {
  view: ChatLinkView
  /** The link's own text; null for a bare URL. */
  label: ReactNode | null
  anchor: AnchorProps
}): React.JSX.Element {
  const { className, style, ...rest } = anchor
  const k = { '--k': KIND_COLOR[view.kind] } as CSSProperties
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          {...rest}
          data-chat-link={view.kind}
          className={cn(CHIP, className)}
          style={{ ...style, ...k }}
        >
          <span className={cn('inline-flex', TINTED_CHIP_ICON)}>
            <KindIcon view={view} />
          </span>
          {label != null ? (
            <span className="min-w-0 truncate">{label}</span>
          ) : (
            <>
              <span className="min-w-0 truncate">{view.main}</span>
              {view.sub && (
                <span className="min-w-0 shrink-[1000] truncate text-muted-foreground transition-colors group-hover/chip:text-[color-mix(in_oklch,var(--k)_55%,var(--foreground))]">
                  {view.sub}
                </span>
              )}
            </>
          )}
        </a>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={6}
        showArrow={false}
        style={k}
        className="flex max-w-[min(28rem,90vw)] items-center gap-1.5 rounded-[7px] border border-border bg-popover px-2 py-1 text-popover-foreground shadow-md"
      >
        <KindIcon view={view} />
        <span className="break-all font-mono text-2xs">{view.target}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * A link the chat colours but leaves inline: a URL inside code, a link around an image, a
 * thread link. `not-prose`: the prose link style (body colour, no underline) would win.
 */
export const INLINE_LINK =
  'not-prose text-link underline decoration-link/40 underline-offset-2 hover:decoration-link cursor-pointer'
