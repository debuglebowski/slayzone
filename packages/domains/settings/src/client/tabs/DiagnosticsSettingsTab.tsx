import { useEffect, useState } from 'react'
import { formatDateTime } from '@slayzone/date-format'
import {
  hubCallStats,
  hubSocketCloses,
  resetHubCallStats,
  subscribeHubSocketCloses,
  useHubRegistryStore
} from '@slayzone/transport/client'
import { directLinkStatus, directUseCounts } from '@slayzone/transport/direct-client'
import { describeDirectLink } from './direct-link-status'
import { describeHubCalls } from './hub-calls'
import { describeHubSocketCloses } from './hub-socket-closes'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useTRPC, useTRPCClient } from '../trpc'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useVisibleInterval
} from '@slayzone/ui'
import type { DiagnosticsConfig } from '@slayzone/diagnostics/shared'
import { SettingsTabIntro } from './SettingsTabIntro'

export function DiagnosticsSettingsTab() {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const [diagnosticsConfig, setDiagnosticsConfig] = useState<DiagnosticsConfig | null>(null)
  const [retentionDaysInput, setRetentionDaysInput] = useState('14')
  const [exportRange, setExportRange] = useState<'15m' | '1h' | '24h' | '7d'>('1h')
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false)
  const [diagnosticsMessage, setDiagnosticsMessage] = useState('')

  const diagnosticsConfigQuery = useQuery(trpc.diagnostics.getConfig.queryOptions())
  const setDiagnosticsConfigMutation = useMutation(trpc.diagnostics.setConfig.mutationOptions())

  // Each new config result re-seeds the form (which local edits override in
  // between) — adjusted while rendering.
  const [seenConfig, setSeenConfig] = useState<typeof diagnosticsConfigQuery.data>()
  if (diagnosticsConfigQuery.data !== seenConfig) {
    setSeenConfig(diagnosticsConfigQuery.data)
    const config = diagnosticsConfigQuery.data
    if (config) {
      setDiagnosticsConfig(config)
      setRetentionDaysInput(String(config.retentionDays))
    }
  }

  // Poll the dark-launch side-car status while this tab is mounted. 5s feels
  // live; the interval pauses while the window is unfocused (react-query
  // default), matching the old useVisibleInterval behavior.
  const sidecarStatusQuery = useQuery(
    trpc.app.meta.getSidecarStatus.queryOptions(undefined, { refetchInterval: 5000 })
  )
  const sidecarStatus = sidecarStatusQuery.data ?? null
  const revealSidecarLogMutation = useMutation(trpc.app.meta.revealSidecarLog.mutationOptions())

  const updateDiagnosticsConfig = async (partial: Partial<DiagnosticsConfig>) => {
    const next = await setDiagnosticsConfigMutation.mutateAsync(partial)
    setDiagnosticsConfig(next)
    setRetentionDaysInput(String(next.retentionDays))
    return next
  }

  const handleExportDiagnostics = async () => {
    setExportingDiagnostics(true)
    setDiagnosticsMessage('')
    try {
      const now = Date.now()
      const fromByRange: Record<typeof exportRange, number> = {
        '15m': now - 15 * 60 * 1000,
        '1h': now - 60 * 60 * 1000,
        '24h': now - 24 * 60 * 60 * 1000,
        '7d': now - 7 * 24 * 60 * 60 * 1000
      }
      const appVersion = await trpcClient.app.meta.getVersion.query()
      const bundle = await trpcClient.diagnostics.exportBundle.query({
        fromTsMs: fromByRange[exportRange],
        toTsMs: now,
        appVersion
      })
      if (!bundle) {
        setDiagnosticsMessage('Export failed')
        return
      }
      // Browser-native download (replaces the IPC save-dialog path).
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `slayzone-diagnostics-${exportRange}-${new Date(now)
        .toISOString()
        .replace(/[:.]/g, '-')}.json`
      anchor.click()
      URL.revokeObjectURL(url)
      setDiagnosticsMessage(`Exported ${bundle.events.length} events`)
    } catch (err) {
      setDiagnosticsMessage(err instanceof Error ? err.message : 'Export failed')
    } finally {
      setExportingDiagnostics(false)
    }
  }

  return (
    <div className="space-y-6">
      <SettingsTabIntro
        title="Diagnostics"
        description="Control debug logging and export diagnostic bundles for troubleshooting."
      />
      <DirectLinkCard />
      <HubConnectionsCard />
      <HubCallsCard />
      <Card>
        <CardHeader>
          <CardTitle>Logging</CardTitle>
          <CardDescription>Control debug logging captured for diagnostics.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Diagnostics enabled</span>
            <input
              type="checkbox"
              checked={diagnosticsConfig?.enabled ?? true}
              onChange={(e) => {
                updateDiagnosticsConfig({ enabled: e.target.checked })
              }}
            />
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Verbose logging</span>
            <input
              type="checkbox"
              checked={diagnosticsConfig?.verbose ?? false}
              onChange={(e) => {
                updateDiagnosticsConfig({ verbose: e.target.checked })
              }}
            />
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Include PTY output content</span>
            <input
              type="checkbox"
              checked={diagnosticsConfig?.includePtyOutput ?? false}
              onChange={(e) => {
                updateDiagnosticsConfig({ includePtyOutput: e.target.checked })
              }}
            />
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Retention days</span>
            <Input
              className="w-full max-w-24"
              inputMode="numeric"
              value={retentionDaysInput}
              onChange={(e) => setRetentionDaysInput(e.target.value)}
              onBlur={() => {
                const parsed = Number.parseInt(retentionDaysInput, 10)
                if (Number.isFinite(parsed) && parsed > 0) {
                  updateDiagnosticsConfig({ retentionDays: parsed })
                } else if (diagnosticsConfig) {
                  setRetentionDaysInput(String(diagnosticsConfig.retentionDays))
                }
              }}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Export</CardTitle>
          <CardDescription>Export a diagnostic bundle for troubleshooting.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Time range</span>
            <Select
              value={exportRange}
              onValueChange={(v) => setExportRange(v as typeof exportRange)}
            >
              <SelectTrigger className="w-full max-w-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="15m">Last 15 minutes</SelectItem>
                <SelectItem value="1h">Last 1 hour</SelectItem>
                <SelectItem value="24h">Last 24 hours</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button onClick={handleExportDiagnostics} disabled={exportingDiagnostics}>
            {exportingDiagnostics ? 'Exporting…' : 'Export Diagnostics'}
          </Button>
          {diagnosticsMessage ? (
            <p className="text-xs text-muted-foreground">{diagnosticsMessage}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Background server</CardTitle>
          <CardDescription>
            A supervised local server runs alongside the app. It is not yet serving the UI — this is
            informational only.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Status</span>
            <span className="text-sm text-muted-foreground flex items-center gap-1.5">
              {(() => {
                const health = sidecarStatus?.health ?? 'starting'
                const dot =
                  health === 'ready'
                    ? 'text-green-500'
                    : health === 'failed'
                      ? 'text-destructive'
                      : health === 'restarting'
                        ? 'text-yellow-500'
                        : 'text-muted-foreground'
                const label =
                  health === 'ready'
                    ? `Running · port ${sidecarStatus?.port ?? '—'}`
                    : health === 'restarting'
                      ? 'Restarting…'
                      : health === 'failed'
                        ? 'Failed'
                        : 'Starting…'
                return (
                  <>
                    <span className={dot}>●</span>
                    {label}
                  </>
                )
              })()}
            </span>
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Uptime</span>
            <span className="text-sm text-muted-foreground">
              {sidecarStatus?.uptimeMs != null ? formatUptime(sidecarStatus.uptimeMs) : '—'}
            </span>
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Restarts</span>
            <span className="text-sm text-muted-foreground">{sidecarStatus?.restarts ?? 0}</span>
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
            <span className="text-sm">Process ID</span>
            <span className="text-sm text-muted-foreground">{sidecarStatus?.pid ?? '—'}</span>
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-4">
            <span className="text-sm">Build</span>
            <span className="text-xs text-muted-foreground flex flex-col gap-1 break-all">
              <span>{sidecarStatus?.runningBuildId ?? '—'}</span>
              {sidecarStatus?.stale && (
                <span className="text-destructive">
                  ⚠ STALE — a newer build is on disk ({sidecarStatus.diskBuildId}). Restart the app
                  to load it.
                </span>
              )}
            </span>
          </div>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-4">
            <span className="text-sm">Database</span>
            <span className="text-xs text-muted-foreground break-all">
              {sidecarStatus?.dbPath ?? '—'}
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={() => revealSidecarLogMutation.mutate()}>
            Reveal log file
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}

/** How this client reaches each computer (docs/direct-link.md). Polled: it is cheap. */
function DirectLinkCard() {
  const read = () => describeDirectLink(directLinkStatus(), directUseCounts())
  const [view, setView] = useState(read)
  useVisibleInterval(() => setView(read()), 2_000, { runOnVisible: true })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Direct link</CardTitle>
        <CardDescription>
          Terminals and chats reach their computer directly when they can, and through the hub
          otherwise. {view.summary}
        </CardDescription>
      </CardHeader>
      {view.rows.length > 0 && (
        <CardContent className="space-y-2">
          {view.rows.map((row) => (
            <div
              key={`${row.hubId ?? ''}:${row.computerId}`}
              className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4 text-sm"
            >
              <span className="truncate font-mono text-xs text-muted-foreground">
                {row.hubId ? `${row.hubId} / ` : ''}
                {row.computerId}
              </span>
              <span>
                <span className="font-medium text-foreground">{row.path}</span>
                <span className="text-muted-foreground"> · {row.detail}</span>
              </span>
            </div>
          ))}
        </CardContent>
      )}
    </Card>
  )
}

/** How many closes the card lists (the log keeps more; the export has them all). */
const HUB_CLOSES_SHOWN = 20

/**
 * Every hub socket of this window that closed: when, which hub, the code (`4401` =
 * the hub ended the sign-in), how long it was open and who closed it
 * (`hubSocketLog.ts`). Each close is in the diagnostics export too.
 */
function HubConnectionsCard() {
  const [closes, setCloses] = useState(hubSocketCloses)
  useEffect(() => subscribeHubSocketCloses(() => setCloses(hubSocketCloses())), [])
  const hubs = useHubRegistryStore((s) => s.hubs)
  const rows = describeHubSocketCloses(
    closes,
    (id) => hubs.find((h) => h.id === id)?.label ?? null
  ).slice(0, HUB_CLOSES_SHOWN)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Hub connections</CardTitle>
        <CardDescription>
          Connections to a hub that closed in this window, newest first.{' '}
          {rows.length === 0 ? 'None so far.' : ''}
        </CardDescription>
      </CardHeader>
      {rows.length > 0 && (
        <CardContent className="space-y-1" data-testid="hub-socket-closes">
          {rows.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-[150px_120px_minmax(0,1fr)] items-center gap-4 text-sm"
            >
              <span className="font-mono text-xs text-muted-foreground">
                {formatDateTime(row.at)}
              </span>
              <span className="truncate">{row.hub}</span>
              <span className="truncate" title={row.reason || undefined}>
                <span className="font-medium text-foreground">{row.code}</span>
                <span className="text-muted-foreground">
                  {' '}
                  · open {row.lived} · closed by {row.by}
                  {row.reason ? ` · ${row.reason}` : ''}
                </span>
              </span>
            </div>
          ))}
        </CardContent>
      )}
    </Card>
  )
}

/**
 * What this window asks each hub for: per procedure, the calls, how long they take and
 * how much the hub sent back (`hubCallStats.ts`). Polled: reading it is cheap.
 */
function HubCallsCard() {
  const hubs = useHubRegistryStore((s) => s.hubs)
  const read = () =>
    describeHubCalls(
      hubCallStats(),
      (id) => hubs.find((h) => h.id === id)?.label ?? null,
      Date.now()
    )
  const [views, setViews] = useState(read)
  useVisibleInterval(() => setViews(read()), 2_000, { runOnVisible: true })
  const reset = () => {
    resetHubCallStats()
    setViews(read())
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Hub calls</CardTitle>
        <CardDescription>
          What this window asks each hub for, biggest answers first. Sizes are JSON characters
          received (about bytes); latencies are upper bounds.{' '}
          {views.length === 0 ? 'None so far.' : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4" data-testid="hub-calls">
        {views.map((view) => (
          <div key={view.key} className="space-y-1">
            <div className="text-sm">
              <span className="font-medium text-foreground">{view.hub}</span>
              <span className="text-muted-foreground"> · {view.summary}</span>
            </div>
            {view.rows.map((row) => (
              <div
                key={row.key}
                className="grid grid-cols-[minmax(0,1fr)_140px_200px_100px] items-center gap-4 text-sm"
              >
                <span className="truncate font-mono text-xs" title={row.path}>
                  {row.path}
                </span>
                <span className="text-muted-foreground">{row.calls}</span>
                <span className="text-muted-foreground">{row.latency}</span>
                <span className="text-right text-muted-foreground">{row.received}</span>
              </div>
            ))}
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={reset}>
          Reset counts
        </Button>
      </CardContent>
    </Card>
  )
}

function formatUptime(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  if (totalSec < 60) return `${totalSec}s`
  const totalMin = Math.floor(totalSec / 60)
  if (totalMin < 60) return `${totalMin}m`
  const hours = Math.floor(totalMin / 60)
  return `${hours}h ${totalMin % 60}m`
}
