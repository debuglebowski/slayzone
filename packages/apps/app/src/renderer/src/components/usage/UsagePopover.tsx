import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Circle, RefreshCw } from 'lucide-react'
import {
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { useTRPCClient } from '../../trpc'
import type { ProviderUsage, UsageWindow } from '@slayzone/terminal-contracts'

type PinnedBars = Record<string, string[]>

interface UsagePopoverProps {
  data: ProviderUsage[]
  onRefresh: (force?: boolean) => void
  /** Stacked mini bars without labels (the sidebar footer, opening upward); the names show on hover. */
  compact?: boolean
  /** The popover's edge lined up with the bars; by default `start` when compact, else `end` (the toolbar's right side). */
  align?: 'start' | 'end'
}

/** Theme-token fills. Opaque: a translucent fill would blend with the grey track beneath it. */
function barColor(pct: number) {
  if (pct >= 85) return 'bg-destructive'
  if (pct >= 60) return 'bg-warning'
  return 'bg-success'
}

/** Track in the toolbar icons' colour (text-muted-foreground) at low strength, so it reads beside them without competing with the fill. */
const BAR_TRACK = 'rounded-full bg-muted-foreground/35 overflow-hidden'

function formatDuration(ms: number): string {
  if (ms <= 0) return 'now'
  const mins = Math.floor(ms / 60_000)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ${mins % 60}m`
  const days = Math.floor(hrs / 24)
  return `${days}d ${hrs % 24}h`
}

function formatReset(iso: string): string {
  return formatDuration(new Date(iso).getTime() - Date.now())
}

function formatAgo(epochMs: number): string {
  return formatDuration(Date.now() - epochMs)
}

function InlineBar({ pct, label }: { pct: number; label: string }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <span className="text-[10px] text-muted-foreground leading-none">{label}</span>
      <div className={cn('w-12 h-1.5', BAR_TRACK)}>
        <div
          className={cn('h-full rounded-full transition-all', barColor(pct))}
          style={{ width: `${Math.min(pct, 100)}%` }}
        />
      </div>
    </div>
  )
}

function MiniBar({ pct }: { pct: number }) {
  return (
    <div className={cn('w-7 h-1', BAR_TRACK)}>
      <div
        className={cn('h-full rounded-full transition-all', barColor(pct))}
        style={{ width: `${Math.min(pct, 100)}%` }}
      />
    </div>
  )
}

function WindowRow({
  label,
  w,
  pinned,
  onTogglePin
}: {
  label: string
  w: UsageWindow
  pinned?: boolean
  onTogglePin?: () => void
}) {
  const reset = formatReset(w.resetsAt)
  return (
    <div className="flex items-center gap-2">
      {onTogglePin && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            onTogglePin()
          }}
          className={cn(
            'shrink-0 transition-colors outline-none',
            pinned ? 'text-foreground' : 'text-muted-foreground/30 hover:text-muted-foreground/60'
          )}
        >
          <Circle className={cn('size-2.5', pinned && 'fill-current')} />
        </button>
      )}
      <span className="text-xs text-muted-foreground w-8 shrink-0">{label}</span>
      <div className={cn('flex-1 h-2', BAR_TRACK)}>
        <div
          className={cn('h-full rounded-full transition-all', barColor(w.utilization))}
          style={{ width: `${Math.min(w.utilization, 100)}%` }}
        />
      </div>
      <span className="text-xs tabular-nums w-8 text-right">{Math.round(w.utilization)}%</span>
      <span className="text-[10px] text-muted-foreground w-16 shrink-0 text-right">{reset}</span>
    </div>
  )
}

function ProviderSection({
  usage,
  pinned,
  onTogglePin
}: {
  usage: ProviderUsage
  pinned: string[]
  onTogglePin: (key: string) => void
}) {
  const hasWindows = usage.windows.length > 0
  const isStale = hasWindows && usage.error !== null
  const staleAge = isStale ? formatAgo(usage.fetchedAt) : null

  // Error-only (no cached data to show)
  if (usage.error && !hasWindows) {
    return (
      <div className="space-y-1">
        <div className="text-xs font-medium">{usage.label}</div>
        <div className="flex items-start gap-1.5 text-xs text-yellow-500">
          <AlertTriangle className="size-3 shrink-0 mt-0.5" />
          <span>{usage.error}</span>
        </div>
      </div>
    )
  }

  if (!hasWindows) return null

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium flex-1">{usage.label}</span>
        <span className="text-[10px] text-muted-foreground w-16 shrink-0 text-right">
          Resets in
        </span>
      </div>
      {isStale && (
        <div className="flex items-center gap-1 text-[10px] text-yellow-500/80">
          <AlertTriangle className="size-2.5 shrink-0" />
          <span>
            {usage.error} · {staleAge} old
          </span>
        </div>
      )}
      {[...usage.windows]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((w) => (
          <WindowRow
            key={w.key}
            label={w.label}
            w={w}
            pinned={pinned.includes(w.key)}
            onTogglePin={() => onTogglePin(w.key)}
          />
        ))}
    </div>
  )
}

function defaultPins(data: ProviderUsage[]): PinnedBars {
  const pins: PinnedBars = {}
  for (const p of data) {
    if (p.windows.length === 0) continue
    pins[p.provider] = [p.windows[0].key]
  }
  return pins
}

function totalPinCount(pins: PinnedBars): number {
  return Object.values(pins).reduce((sum, arr) => sum + arr.length, 0)
}

export function UsagePopover({
  data,
  onRefresh,
  compact = false,
  align = compact ? 'start' : 'end'
}: UsagePopoverProps) {
  const trpcClient = useTRPCClient()
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(null)
  const [pinned, setPinned] = useState<PinnedBars | null>(null)

  useEffect(() => {
    trpcClient.settings.get.query({ key: 'usage_pinned_bars' }).then((raw) => {
      if (raw) {
        try {
          setPinned(JSON.parse(raw))
        } catch {
          /* ignore corrupt */
        }
      }
    })
  }, [trpcClient])

  // Resolve effective pins: saved or default (first window per provider)
  const effectivePinned = pinned ?? defaultPins(data)

  const togglePin = useCallback(
    (provider: string, windowKey: string) => {
      setPinned((prev) => {
        const base = prev ?? defaultPins(data)
        const next = { ...base }
        const arr = [...(next[provider] ?? [])]
        const idx = arr.indexOf(windowKey)
        if (idx >= 0) {
          // Prevent unpinning the very last one across all providers
          if (totalPinCount(next) <= 1) return base
          arr.splice(idx, 1)
          if (arr.length === 0) delete next[provider]
          else next[provider] = arr
        } else {
          next[provider] = [...arr, windowKey]
        }
        void trpcClient.settings.set.mutate({
          key: 'usage_pinned_bars',
          value: JSON.stringify(next)
        })
        return next
      })
    },
    [data, trpcClient]
  )

  const handleEnter = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
  }
  const handleLeave = () => {
    closeTimer.current = setTimeout(() => setOpen(false), 200)
  }

  const inlineBars: { label: string; pct: number }[] = data
    .flatMap((p) => {
      const keys = effectivePinned[p.provider]
      if (!keys) return []
      return keys
        .map((k) => {
          const w = p.windows.find((w) => w.key === k)
          return w ? { label: `${p.label} ${w.label}`, pct: w.utilization } : null
        })
        .filter(Boolean) as { label: string; pct: number }[]
    })
    .sort((a, b) => a.label.localeCompare(b.label))

  const hasError = data.some((p) => p.error !== null)

  if (data.length === 0) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="flex items-center gap-2 h-7 px-1 transition-colors text-muted-foreground hover:text-foreground"
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
        >
          {hasError && (
            <Tooltip>
              <TooltipTrigger asChild>
                <AlertTriangle className="size-3 text-yellow-500 shrink-0" />
              </TooltipTrigger>
              <TooltipContent side={compact ? 'top' : 'bottom'} className="text-xs max-w-64">
                {data
                  .filter((p) => p.error)
                  .map((p) => `${p.label}: ${p.error}`)
                  .join('\n')}
              </TooltipContent>
            </Tooltip>
          )}
          {inlineBars.length > 0 && compact ? (
            <div
              className="flex flex-col gap-1"
              aria-label={inlineBars.map((b) => `${b.label} ${Math.round(b.pct)}%`).join(', ')}
            >
              {inlineBars.map((b) => (
                <MiniBar key={b.label} pct={b.pct} />
              ))}
            </div>
          ) : inlineBars.length > 0 ? (
            inlineBars.map((b) => <InlineBar key={b.label} pct={b.pct} label={b.label} />)
          ) : (
            <span className="text-[10px]">Usage</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={compact ? 'top' : 'bottom'}
        align={align}
        className="w-72 p-3 space-y-3"
        // A hover card: opening or closing it moves no focus (the terminal, SuperSlay keep their keys).
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
      >
        {[...data]
          .sort((a, b) => a.label.localeCompare(b.label))
          .map((p) => (
            <ProviderSection
              key={p.provider}
              usage={p}
              pinned={effectivePinned[p.provider] ?? []}
              onTogglePin={(key) => togglePin(p.provider, key)}
            />
          ))}
        <div className="flex items-center justify-between pt-1 border-t">
          <span className="text-[10px] text-muted-foreground">
            {data[0]?.fetchedAt ? `Updated ${formatAgo(data[0].fetchedAt)} ago` : ''}
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation()
              onRefresh(true)
            }}
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            <RefreshCw className="size-3" />
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
