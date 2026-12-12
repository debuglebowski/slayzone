import { formatDateTime } from '@slayzone/date-format'
import { useState, useCallback, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTRPC, useTRPCClient } from '../trpc'
import { hubHasFeature } from '@slayzone/transport/client'
import { FolderOpen, Trash2, RotateCcw, Download, Loader2, Pencil, Check, X } from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Input,
  Label,
  Switch,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  toast
} from '@slayzone/ui'
import type { BackupInfo, BackupSettings, RestoreStatus } from '@slayzone/settings/shared'
import { useTrack } from '@slayzone/telemetry/client'
import { SettingsTabIntro } from './SettingsTabIntro'
import { ComputerChatBackups } from './ComputerChatBackups'

const INTERVAL_OPTIONS = [
  { value: '15', label: '15 minutes' },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '240', label: '4 hours' },
  { value: '720', label: '12 hours' },
  { value: '1440', label: '24 hours' }
]

const MAX_BACKUPS_OPTIONS = [
  { value: '5', label: '5' },
  { value: '10', label: '10' },
  { value: '25', label: '25' },
  { value: '50', label: '50' },
  { value: '0', label: 'Unlimited' }
]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatTimestamp(iso: string): string {
  return formatDateTime(iso)
}

export function BackupSettingsTab() {
  const { track } = useTrack()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const backupsQuery = useQuery(trpc.app.backup.list.queryOptions())
  const backupSettingsQuery = useQuery(trpc.app.backup.getSettings.queryOptions())
  const backups: BackupInfo[] = backupsQuery.data ?? []
  const [settings, setSettings] = useState<BackupSettings>({
    autoEnabled: false,
    intervalMinutes: 60,
    maxAutoBackups: 10,
    nextBackupNumber: 1
  })
  const [creating, setCreating] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<BackupInfo | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<BackupInfo | null>(null)
  // Set while the hub restarts to apply a restore: the boot it is leaving.
  const [restartingFrom, setRestartingFrom] = useState<string | null>(null)
  const [editingFilename, setEditingFilename] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')

  const createMutation = useMutation(trpc.app.backup.create.mutationOptions())
  const deleteMutation = useMutation(trpc.app.backup.delete.mutationOptions())
  const restoreMutation = useMutation(trpc.app.backup.restore.mutationOptions())
  // A hub that restarts itself to apply a restore (`hub-restart-restore`). An older
  // hub relaunched the desktop app instead and has no status to wait on.
  const trpcClient = useTRPCClient()
  const restartRestoreQuery = useQuery({
    queryKey: ['hub-feature', 'hub-restart-restore'],
    queryFn: () => hubHasFeature(trpcClient, 'hub-restart-restore')
  })
  const hubRestartsItself = restartRestoreQuery.data === true
  // The hub restarts itself to apply a restore. While it does, ask it every second
  // which boot it is: a new boot id = it is back (errors = still down, retried).
  const restoreStatusQuery = useQuery({
    ...trpc.app.backup.restoreStatus.queryOptions(),
    enabled: hubRestartsItself,
    refetchInterval: restartingFrom ? 1_000 : false,
    retry: restartingFrom ? true : 3
  })
  const restoreStatus: RestoreStatus | undefined = restoreStatusQuery.data
  // Back from the restart (a new boot id): the data underneath every open view
  // changed, so reload the whole app (it used to relaunch); a refused backup keeps
  // this view and says why. State is adjusted while rendering; the effect only acts.
  const [restoreOutcome, setRestoreOutcome] = useState<
    { kind: 'applied' } | { kind: 'refused'; error: string } | null
  >(null)
  if (restartingFrom && restoreStatus && restoreStatus.bootId !== restartingFrom) {
    setRestartingFrom(null)
    const last = restoreStatus.lastRestore
    setRestoreOutcome(
      last?.status === 'refused' ? { kind: 'refused', error: last.error } : { kind: 'applied' }
    )
  }
  useEffect(() => {
    if (!restoreOutcome) return
    if (restoreOutcome.kind === 'refused') {
      toast.error(`Restore refused: ${restoreOutcome.error}. Your data was kept.`)
    } else {
      window.location.reload()
    }
  }, [restoreOutcome])
  const renameMutation = useMutation(trpc.app.backup.rename.mutationOptions())
  const setSettingsMutation = useMutation(trpc.app.backup.setSettings.mutationOptions())
  const revealInFinderMutation = useMutation(trpc.app.backup.revealInFinder.mutationOptions())

  // Each new settings result re-seeds the form (which local edits override in
  // between) — adjusted while rendering.
  const [seenSettings, setSeenSettings] = useState<typeof backupSettingsQuery.data>()
  if (backupSettingsQuery.data !== seenSettings) {
    setSeenSettings(backupSettingsQuery.data)
    if (backupSettingsQuery.data) setSettings(backupSettingsQuery.data)
  }

  const reloadBackups = useCallback(() => {
    void queryClient.invalidateQueries(trpc.app.backup.list.queryFilter())
    void queryClient.invalidateQueries(trpc.app.backup.getSettings.queryFilter())
  }, [queryClient, trpc])

  const handleCreate = async () => {
    setCreating(true)
    try {
      const backup = await createMutation.mutateAsync(undefined)
      toast.success(`Backup created (${formatBytes(backup.sizeBytes)})`)
      reloadBackups()
    } catch (err) {
      toast.error(`Backup failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync({ filename: deleteTarget.filename })
      toast.success('Backup deleted')
      reloadBackups()
    } catch (err) {
      toast.error(`Delete failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    setDeleteTarget(null)
  }

  const handleRestore = async () => {
    if (!restoreTarget) return
    const bootId = restoreStatus?.bootId ?? null
    try {
      // The hub keeps a copy of the current data first (a `restore` backup), then
      // restarts itself to swap the backup in.
      const result = await restoreMutation.mutateAsync({ filename: restoreTarget.filename })
      // An older hub answers nothing: it relaunches the desktop app itself.
      if (!hubRestartsItself || !result) return
      if (!result.restarting) {
        toast.info('Restore staged. Restart the hub to apply it.')
      } else if (result.respawner === null) {
        toast.info('The hub is stopping to restore. Start it again to finish the restore.')
      } else {
        toast.info('Restoring — the hub is restarting…')
      }
      if (result.restarting && bootId) setRestartingFrom(bootId)
    } catch (err) {
      toast.error(`Restore failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    setRestoreTarget(null)
  }

  const updateSettings = async (partial: Partial<BackupSettings>) => {
    try {
      const updated = await setSettingsMutation.mutateAsync(partial)
      setSettings(updated)
    } catch (err) {
      toast.error(`Failed to save settings: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return (
    <div className="space-y-6">
      <SettingsTabIntro
        title="Backups"
        description="Back up hub metadata and computer chat history separately. Older hub backups may contain conversations saved before migration."
      />

      <ComputerChatBackups />
      <h3 className="font-medium">Hub metadata backups</h3>
      <p className="text-sm text-muted-foreground">
        Tasks, projects and settings. New hub backups exclude chat history and drafts. Restoring
        restarts the app.
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={handleCreate} disabled={creating}>
          {creating ? (
            <Loader2 className="mr-2 size-4 animate-spin" />
          ) : (
            <Download className="mr-2 size-4" />
          )}
          Create Backup
        </Button>
        <Button variant="ghost" onClick={() => revealInFinderMutation.mutate()}>
          <FolderOpen className="mr-2 size-4" />
          Open Folder
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Auto-Backup</CardTitle>
          <CardDescription>Automatically back up hub metadata on a schedule.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <Switch
              checked={settings.autoEnabled}
              onCheckedChange={(checked) => {
                track('auto_backup_toggled')
                updateSettings({ autoEnabled: checked })
              }}
            />
            <span className="text-sm">Enable automatic backups</span>
          </div>

          {settings.autoEnabled && (
            <div className="ml-[52px] space-y-3">
              <div className="flex items-center gap-3">
                <Label className="text-sm w-16">Every</Label>
                <Select
                  value={String(settings.intervalMinutes)}
                  onValueChange={(v) => updateSettings({ intervalMinutes: parseInt(v) })}
                >
                  <SelectTrigger className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INTERVAL_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-3">
                <Label className="text-sm w-16">Keep</Label>
                <Select
                  value={String(settings.maxAutoBackups)}
                  onValueChange={(v) => updateSettings({ maxAutoBackups: parseInt(v) })}
                >
                  <SelectTrigger className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MAX_BACKUPS_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-muted-foreground text-sm">auto-backups</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Backups</CardTitle>
          <CardDescription>
            {backups.length === 0
              ? 'No backups yet. Create one to get started.'
              : `${backups.length} backup${backups.length === 1 ? '' : 's'}`}
          </CardDescription>
        </CardHeader>
        {backups.length > 0 && (
          <CardContent className="space-y-1">
            {backups.map((backup) => (
              <div
                key={backup.filename}
                className="group/row flex items-center justify-between rounded-md border px-3 py-2"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {editingFilename === backup.filename ? (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={async (e) => {
                        e.preventDefault()
                        if (editingName.trim()) {
                          await renameMutation.mutateAsync({
                            filename: backup.filename,
                            name: editingName.trim()
                          })
                          reloadBackups()
                        }
                        setEditingFilename(null)
                      }}
                    >
                      <Input
                        className="h-7 w-48 text-sm"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingFilename(null)
                        }}
                      />
                      <Button type="submit" variant="ghost" size="sm" className="size-7 p-0">
                        <Check className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="size-7 p-0"
                        onClick={() => setEditingFilename(null)}
                      >
                        <X className="size-3.5" />
                      </Button>
                    </form>
                  ) : (
                    <span className="text-sm font-medium truncate">{backup.name}</span>
                  )}
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${
                      {
                        auto: 'bg-blue-500/10 text-blue-500',
                        manual: 'bg-emerald-500/10 text-emerald-500',
                        migration: 'bg-amber-500/10 text-amber-500',
                        restore: 'bg-muted text-muted-foreground'
                      }[backup.type]
                    }`}
                  >
                    {backup.type}
                  </span>
                  <span className="text-muted-foreground text-xs shrink-0">
                    {formatTimestamp(backup.timestamp)}
                  </span>
                  <span className="text-muted-foreground text-xs shrink-0">
                    {formatBytes(backup.sizeBytes)}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0 ml-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={restartingFrom !== null}
                    onClick={() => setRestoreTarget(backup)}
                  >
                    <RotateCcw className="mr-1 size-3.5" />
                    Restore
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditingFilename(backup.filename)
                      setEditingName(backup.name)
                    }}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(backup)}>
                    <Trash2 className="size-3.5 text-destructive" />
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        )}
      </Card>

      {/* Restore confirmation */}
      <AlertDialog open={!!restoreTarget} onOpenChange={(open) => !open && setRestoreTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore Backup</AlertDialogTitle>
            <AlertDialogDescription>
              This replaces the hub's data with <strong>{restoreTarget?.name}</strong> (
              {restoreTarget && formatTimestamp(restoreTarget.timestamp)}) — for every user of this
              hub — and restarts the hub. A copy of the current data is kept as a backup first.
              Backups can contain content erased later. Reapply those erasures before reopening
              access.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {restoreStatus && restoreStatus.respawner === null && (
            <p
              data-testid="restore-no-respawner-warning"
              className="rounded-md border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              Nothing restarts this hub automatically. It stops to apply the restore: start it again
              to finish.
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRestore}>Restore & restart hub</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Backup</AlertDialogTitle>
            <AlertDialogDescription>
              Delete <strong>{deleteTarget?.name}</strong> (
              {deleteTarget && formatTimestamp(deleteTarget.timestamp)})? This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
