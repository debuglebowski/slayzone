import { useState, useCallback } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useTRPC } from '../trpc'
import { Plus, Trash2 } from 'lucide-react'
import {
  Input,
  Label,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Button,
  Switch,
  toast
} from '@slayzone/ui'
import type { WorktreeCopyBehavior, WorktreeSubmoduleInit } from '@slayzone/projects-contracts'
import { PR_MERGE_MARKS_DONE_SETTING, parsePrMergeMarksDone } from '@slayzone/task-contracts'
import { OverrideCount } from '../view/OverrideCount'
import { SettingsTabIntro } from './SettingsTabIntro'

interface CopyPreset {
  id: string
  name: string
  pathGlobs: string[]
}

const FALLBACK_PRESETS: CopyPreset[] = [
  { id: 'all-ignored', name: 'All ignored files', pathGlobs: [] },
  { id: 'env-only', name: 'Env files only', pathGlobs: ['.env*', '*.local'] },
  {
    id: 'docs-and-env',
    name: 'Docs + env',
    pathGlobs: ['docs/**', '*.md', '.env*', '*.local']
  }
]

/** The stored presets, or the built-in ones when unset, empty or unparseable. */
function presetsFromSetting(value: string | null): CopyPreset[] {
  try {
    const parsed = value ? (JSON.parse(value) as CopyPreset[]) : null
    return parsed && parsed.length > 0 ? parsed : FALLBACK_PRESETS
  } catch {
    return FALLBACK_PRESETS
  }
}

export function WorktreesSettingsTab() {
  return (
    <>
      <SettingsTabIntro
        title="Worktrees"
        description="Configure how git worktrees are created, what files are carried over, and what a merged pull request does."
      />
      <WorktreeHubSettings />
      <PullRequestHubSettings />
      <WorktreeCopyPresets />
    </>
  )
}

/** Read by the hub's own task-create and worktree-create code (`scope.ts` `hub` keys). */
function WorktreeHubSettings() {
  const trpc = useTRPC()
  const [worktreeBasePath, setWorktreeBasePath] = useState('')
  const [autoCreateWorktreeOnTaskCreate, setAutoCreateWorktreeOnTaskCreate] = useState(false)
  const [copyBehavior, setCopyBehavior] = useState<WorktreeCopyBehavior>('ask')
  const [submoduleInit, setSubmoduleInit] = useState<WorktreeSubmoduleInit>('auto')

  const basePathQuery = useQuery(trpc.settings.get.queryOptions({ key: 'worktree_base_path' }))
  const autoCreateQuery = useQuery(
    trpc.settings.get.queryOptions({
      key: 'auto_create_worktree_on_task_create'
    })
  )
  const copyBehaviorQuery = useQuery(
    trpc.settings.get.queryOptions({ key: 'worktree_copy_behavior' })
  )
  const submoduleInitQuery = useQuery(
    trpc.settings.get.queryOptions({ key: 'worktree_submodule_init' })
  )
  const { mutate: setSetting } = useMutation(
    trpc.settings.set.mutationOptions({
      onError: (err) => toast.error(`Could not save: ${err.message}`)
    })
  )

  // Each new stored value re-seeds its control (which local edits override in
  // between) — adjusted while rendering, one block per setting.
  const [seenBasePath, setSeenBasePath] = useState<typeof basePathQuery.data>()
  if (basePathQuery.data !== seenBasePath) {
    setSeenBasePath(basePathQuery.data)
    if (basePathQuery.data !== undefined) setWorktreeBasePath(basePathQuery.data ?? '')
  }

  const [seenAutoCreate, setSeenAutoCreate] = useState<typeof autoCreateQuery.data>()
  if (autoCreateQuery.data !== seenAutoCreate) {
    setSeenAutoCreate(autoCreateQuery.data)
    if (autoCreateQuery.data !== undefined) {
      setAutoCreateWorktreeOnTaskCreate(autoCreateQuery.data === '1')
    }
  }

  const [seenCopyBehavior, setSeenCopyBehavior] = useState<typeof copyBehaviorQuery.data>()
  if (copyBehaviorQuery.data !== seenCopyBehavior) {
    setSeenCopyBehavior(copyBehaviorQuery.data)
    if (copyBehaviorQuery.data !== undefined) {
      setCopyBehavior((copyBehaviorQuery.data as WorktreeCopyBehavior) ?? 'ask')
    }
  }

  const [seenSubmoduleInit, setSeenSubmoduleInit] = useState<typeof submoduleInitQuery.data>()
  if (submoduleInitQuery.data !== seenSubmoduleInit) {
    setSeenSubmoduleInit(submoduleInitQuery.data)
    if (submoduleInitQuery.data !== undefined) {
      setSubmoduleInit((submoduleInitQuery.data as WorktreeSubmoduleInit) ?? 'auto')
    }
  }

  return (
    <>
      <div className="space-y-3">
        <Label className="text-base font-semibold">Creation</Label>
        <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-sm cursor-default">Base path</span>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-w-64">
              Where git worktrees are created when starting a task on a new branch. Tokens:{' '}
              {'{project}'} = project path, {'{project-folder-name}'} = project basename.
            </TooltipContent>
          </Tooltip>
          <Input
            className="w-full max-w-lg"
            placeholder="../{project-folder-name}-workspaces"
            value={worktreeBasePath}
            onChange={(e) => setWorktreeBasePath(e.target.value)}
            onBlur={() => {
              setSetting({
                key: 'worktree_base_path',
                value: worktreeBasePath.trim()
              })
            }}
          />
        </div>
        <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
          <span className="text-sm">Auto-create worktree</span>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={autoCreateWorktreeOnTaskCreate}
              onChange={(e) => {
                const enabled = e.target.checked
                setAutoCreateWorktreeOnTaskCreate(enabled)
                setSetting({
                  key: 'auto_create_worktree_on_task_create',
                  value: enabled ? '1' : '0'
                })
              }}
            />
            <span>Create worktree for every new task</span>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          Tokens: {'{project}'} (full project path), {'{project-folder-name}'} (basename). Leave
          empty to use {'../{project-folder-name}-workspaces'}. Project settings can override
          auto-create behavior.
        </p>
      </div>

      <div className="space-y-3">
        <Label className="text-base font-semibold">File copy behavior</Label>
        <p className="text-sm text-muted-foreground">
          When creating a worktree, what should happen with local files?
        </p>
        <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
          <span className="text-sm">Default behavior</span>
          <Select
            value={copyBehavior}
            onValueChange={(value) => {
              const v = value as WorktreeCopyBehavior
              setCopyBehavior(v)
              setSetting({ key: 'worktree_copy_behavior', value: v })
            }}
          >
            <SelectTrigger className="max-w-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ask">Ask every time</SelectItem>
              <SelectItem value="none">Don't copy</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-3">
        <Label className="text-base font-semibold">Submodules</Label>
        <p className="text-sm text-muted-foreground">
          When creating a worktree in a repo with <code className="font-mono">.gitmodules</code>,
          should submodules be initialized automatically?
        </p>
        <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
          <span className="text-sm">Submodule init</span>
          <Select
            value={submoduleInit}
            onValueChange={(value) => {
              const v = value as WorktreeSubmoduleInit
              setSubmoduleInit(v)
              setSetting({ key: 'worktree_submodule_init', value: v })
            }}
          >
            <SelectTrigger className="max-w-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto-init when .gitmodules present</SelectItem>
              <SelectItem value="skip">Skip</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </>
  )
}

/**
 * What a merged pull request does to its task — read by the hub's own merge watcher
 * (worktrees `pr-merge-done-watcher.ts`), so it edits the hub this page scopes to.
 * On by default (unset = on); a project may set its own value (its Tasks tab).
 */
function PullRequestHubSettings() {
  const trpc = useTRPC()
  const [marksDone, setMarksDone] = useState(true)
  const marksDoneQuery = useQuery(
    trpc.settings.get.queryOptions({ key: PR_MERGE_MARKS_DONE_SETTING })
  )
  const { mutate: setSetting } = useMutation(
    trpc.settings.set.mutationOptions({
      onError: (err) => toast.error(`Could not save: ${err.message}`)
    })
  )

  const [seenMarksDone, setSeenMarksDone] = useState<typeof marksDoneQuery.data>()
  if (marksDoneQuery.data !== seenMarksDone) {
    setSeenMarksDone(marksDoneQuery.data)
    if (marksDoneQuery.data !== undefined) setMarksDone(parsePrMergeMarksDone(marksDoneQuery.data))
  }

  return (
    <div className="space-y-3">
      <Label className="text-base font-semibold">Pull requests</Label>
      <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
        <span className="flex flex-col items-start gap-1">
          <span className="text-sm">Mark task done when its PR merges</span>
          <OverrideCount settingKey={PR_MERGE_MARKS_DONE_SETTING} />
        </span>
        <div className="flex items-center gap-2">
          <Switch
            checked={marksDone}
            data-testid="pr-merge-marks-done"
            onCheckedChange={(enabled) => {
              setMarksDone(enabled)
              setSetting({ key: PR_MERGE_MARKS_DONE_SETTING, value: enabled ? '1' : '0' })
            }}
          />
          <span className="text-xs text-muted-foreground">
            When a task's pull request is merged — in the app, on GitHub or by auto-merge — move the
            task to its project's done column. Checked every few minutes; a task you reopen stays
            open.
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * A `user` key, but read through the TASK's hub (`CopyFilesDialog` runs inside that
 * hub's scope), so it lives with the worktree settings of the picked hub.
 */
function WorktreeCopyPresets() {
  const trpc = useTRPC()
  const [presets, setPresets] = useState<CopyPreset[]>([])
  const presetsQuery = useQuery(trpc.settings.get.queryOptions({ key: 'worktree_copy_presets' }))
  const { mutate: setSetting } = useMutation(
    trpc.settings.set.mutationOptions({
      onError: (err) => toast.error(`Could not save: ${err.message}`)
    })
  )

  const [seenPresets, setSeenPresets] = useState<{
    data: typeof presetsQuery.data
    isError: boolean
  }>()
  if (
    !seenPresets ||
    seenPresets.data !== presetsQuery.data ||
    seenPresets.isError !== presetsQuery.isError
  ) {
    setSeenPresets({ data: presetsQuery.data, isError: presetsQuery.isError })
    if (presetsQuery.isError) setPresets(FALLBACK_PRESETS)
    else if (presetsQuery.data !== undefined) setPresets(presetsFromSetting(presetsQuery.data))
  }

  const savePresets = useCallback(
    (updated: CopyPreset[]) => {
      setPresets(updated)
      setSetting({
        key: 'worktree_copy_presets',
        value: JSON.stringify(updated)
      })
    },
    [setSetting]
  )

  const addPreset = () => {
    const id = `preset-${Date.now()}`
    savePresets([
      ...presets,
      {
        id,
        name: 'New preset',
        pathGlobs: []
      }
    ])
  }

  const removePreset = (id: string) => {
    savePresets(presets.filter((p) => p.id !== id))
  }

  const updatePreset = (id: string, patch: Partial<CopyPreset>) => {
    savePresets(presets.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label className="text-base font-semibold">Copy presets</Label>
        <Button variant="outline" size="sm" onClick={addPreset} className="gap-1.5 h-7">
          <Plus className="h-3 w-3" />
          Add preset
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Presets define which files to copy into new worktrees. They appear in the copy dialog when
        creating a worktree.
      </p>

      <div className="space-y-2">
        {presets.map((preset) => (
          <PresetCard
            key={preset.id}
            preset={preset}
            onUpdate={(patch) => updatePreset(preset.id, patch)}
            onRemove={() => removePreset(preset.id)}
          />
        ))}
        {presets.length === 0 && (
          <p className="text-xs text-muted-foreground py-4 text-center">
            No presets. Click "Add preset" to create one.
          </p>
        )}
      </div>
    </div>
  )
}

function PresetCard({
  preset,
  onUpdate,
  onRemove
}: {
  preset: CopyPreset
  onUpdate: (patch: Partial<CopyPreset>) => void
  onRemove: () => void
}) {
  return (
    <div className="rounded-md border p-3 space-y-3">
      <div className="flex items-center gap-2">
        <Input
          value={preset.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          className="h-7 text-sm font-medium flex-1"
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={onRemove}
          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] text-muted-foreground">
          Path filter (comma-separated globs, empty = all ignored files)
        </label>
        <Input
          value={preset.pathGlobs.join(', ')}
          onChange={(e) =>
            onUpdate({
              pathGlobs: e.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            })
          }
          placeholder="docs/**, *.md, .env*"
          className="h-7 text-xs font-mono"
        />
      </div>
    </div>
  )
}
