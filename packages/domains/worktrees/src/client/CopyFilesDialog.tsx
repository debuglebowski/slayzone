/**
 * "Copy files to worktree": before a task branches into a new worktree, pick which
 * git-ignored files (env files, caches, docs…) travel along.
 *
 * The ignored files come from a lazy index (`useIgnoredTree`): only the root page is
 * there at first, a folder's children load when it is expanded. The selection is a
 * set of ROOTS (see `CopyFilesDialog.utils`), so presets and whole-folder checks never
 * need the unloaded parts of the tree.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { ChevronRight, File, Folder, Loader2 } from 'lucide-react'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
  useDepsChanged
} from '@slayzone/ui'
import { useTRPC } from './trpc'
import { useIgnoredTree } from './useIgnoredTree'
import type { IgnoredDir, IgnoredTreeLoader } from './ignored-tree-loader'
import {
  ancestorRootOf,
  chainDirs,
  indexSelection,
  selectedCountOf,
  stateOf,
  toggleSelection,
  type NodeState,
  type Selection
} from './CopyFilesDialog.utils'
import { DEFAULT_COPY_PRESETS, type IgnoredEntry, type WorktreeCopyPreset } from '../shared/types'

export type CopyChoice = { mode: 'none' } | { mode: 'custom'; paths: string[] }

interface CopyFilesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  repoPath: string
  onConfirm: (choice: CopyChoice) => void
}

const PRESETS_SETTING = 'worktree_copy_presets'
/** The picker's value once the user hand-edits the selection. */
const CUSTOM = 'custom'
const NO_ROOTS: Selection = new Map()
const NO_FOLDERS: ReadonlySet<string> = new Set()

// Row geometry (px). A row is: indent, checkbox, chevron slot, icon, text.
const ROW_PAD = 8
const LEVEL_STEP = 16
const GAP = 6
const TEXT_INSET = 16 + GAP + 14 + GAP + 14 + GAP

const rowIndent = (depth: number): number => ROW_PAD + depth * LEVEL_STEP

function isPreset(value: unknown): value is WorktreeCopyPreset {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    Array.isArray(v.pathGlobs) &&
    v.pathGlobs.every((g) => typeof g === 'string')
  )
}

/** The stored preset list, or the defaults when it is missing, empty or malformed. */
function readPresets(stored: unknown): WorktreeCopyPreset[] {
  if (typeof stored !== 'string' || stored === '') return DEFAULT_COPY_PRESETS
  let parsed: unknown
  try {
    parsed = JSON.parse(stored)
  } catch {
    return DEFAULT_COPY_PRESETS
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every(isPreset))
    return DEFAULT_COPY_PRESETS
  return parsed
}

const countLabel = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB'] as const

function humanSize(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit > 0 && value < 10 ? value.toFixed(1) : String(Math.round(value))
  return `${digits} ${SIZE_UNITS[unit]}`
}

const checkedValue = (state: NodeState): boolean | 'indeterminate' =>
  state === 'indeterminate' ? 'indeterminate' : state === 'checked'

type FooterKind = 'loading' | 'failed' | 'more'

type TreeRow =
  | { kind: 'entry'; entry: IgnoredEntry; depth: number }
  | { kind: 'footer'; dir: string; depth: number; footer: FooterKind; busy: boolean }

function footerFor(dir: IgnoredDir | undefined): FooterKind | null {
  if (!dir || (dir.loading && dir.items.length === 0)) return 'loading'
  if (dir.failed) return 'failed'
  if (dir.nextCursor !== null) return 'more'
  return null
}

/**
 * The visible tree, top to bottom, plus the expanded folders the index has never
 * been asked about (they need their first page).
 */
function layoutTree(
  dirs: ReadonlyMap<string, IgnoredDir>,
  expanded: ReadonlySet<string>
): { rows: TreeRow[]; unrequested: string[] } {
  const rows: TreeRow[] = []
  const unrequested: string[] = []
  const walk = (dirPath: string, depth: number): void => {
    const dir = dirs.get(dirPath)
    if (!dir) unrequested.push(dirPath)
    for (const entry of dir?.items ?? []) {
      rows.push({ kind: 'entry', entry, depth })
      if (entry.isDirectory && expanded.has(entry.path)) walk(entry.path, depth + 1)
    }
    const footer = footerFor(dir)
    if (footer) rows.push({ kind: 'footer', dir: dirPath, depth, footer, busy: !!dir?.loading })
  }
  walk('', 0)
  return { rows, unrequested }
}

export function CopyFilesDialog({ open, onOpenChange, repoPath, onConfirm }: CopyFilesDialogProps) {
  const trpc = useTRPC()
  const presetsQuery = useQuery(
    trpc.settings.get.queryOptions({ key: PRESETS_SETTING }, { enabled: open })
  )
  const storedPresets: unknown = presetsQuery.data
  const presets = useMemo(() => readPresets(storedPresets), [storedPresets])

  const { loader, snapshot } = useIgnoredTree(repoPath, open)

  const [choice, setChoice] = useState<string>(() => presets[0]?.id ?? CUSTOM)
  const [roots, setRoots] = useState<Selection>(NO_ROOTS)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(NO_FOLDERS)
  const [matchFailed, setMatchFailed] = useState(false)
  const [matchAttempt, setMatchAttempt] = useState(0)
  /** Bumped by every user intent; an async result applies only if still the latest. */
  const intentSeq = useRef(0)

  // Each open starts over: first preset, empty selection, everything collapsed.
  const opened = useDepsChanged([open], true)
  if (opened && open) {
    setChoice(presets[0]?.id ?? CUSTOM)
    setRoots(NO_ROOTS)
    setExpanded(NO_FOLDERS)
    setMatchFailed(false)
  }
  // The stored list changed while open: it applies, from its first preset.
  const presetsChanged = useDepsChanged([presets])
  if (presetsChanged && open && !opened) {
    setChoice(presets[0]?.id ?? CUSTOM)
    setMatchFailed(false)
  }

  const activePreset = presets.find((p) => p.id === choice) ?? null
  const scanReady = snapshot.status === 'ready'

  // The selection follows the picked preset, matched by the index across all depths.
  useEffect(() => {
    if (!loader || !scanReady || !activePreset) return
    const mine = ++intentSeq.current
    let live = true
    loader.match(activePreset.pathGlobs).then(
      (found) => {
        if (!live || intentSeq.current !== mine) return
        setRoots(new Map(found.map((m) => [m.path, m.fileCount])))
        setMatchFailed(false)
      },
      () => {
        if (!live || intentSeq.current !== mine) return
        setMatchFailed(true)
      }
    )
    return () => {
      live = false
    }
  }, [loader, scanReady, activePreset, matchAttempt])

  const { rows, unrequested } = layoutTree(snapshot.dirs, expanded)
  const unrequestedKey = unrequested.join('\n')

  // Expanded folders the (possibly reopened) index has not loaded yet: first page.
  useEffect(() => {
    if (!loader || !scanReady || unrequestedKey === '') return
    for (const dir of unrequestedKey.split('\n')) void loader.loadMore(dir)
  }, [loader, scanReady, unrequestedKey])

  const index = indexSelection(roots)
  const total = index.total
  const rootDir = snapshot.dirs.get('')
  const topLevel = rootDir?.items ?? []
  const rootComplete =
    !!rootDir && !rootDir.loading && !rootDir.failed && rootDir.nextCursor === null
  const everythingChecked =
    rootComplete && topLevel.length > 0 && topLevel.every((e) => stateOf(index, e) === 'checked')
  const hasFiles = scanReady && snapshot.totalFiles > 0

  const beginManualEdit = (): number => {
    setChoice(CUSTOM)
    setMatchFailed(false)
    intentSeq.current += 1
    return intentSeq.current
  }

  const pickPreset = (value: string) => {
    if (value === CUSTOM) return
    setChoice(value)
    setMatchFailed(false)
  }

  const retryMatch = () => {
    setMatchFailed(false)
    setMatchAttempt((n) => n + 1)
  }

  const applyToggle = (tree: IgnoredTreeLoader | null, entry: IgnoredEntry) =>
    setRoots((current) =>
      toggleSelection(current, entry, stateOf(indexSelection(current), entry), (dir) =>
        tree ? tree.childrenOf(dir) : []
      )
    )

  const onToggle = (entry: IgnoredEntry) => {
    const mine = beginManualEdit()
    const holder = ancestorRootOf(roots, entry.path)
    const splitsAncestor = holder !== null && holder !== entry.path
    if (!splitsAncestor || !loader) {
      applyToggle(loader, entry)
      return
    }
    // Siblings along the way stay selected: every folder on the path must be complete.
    Promise.all(chainDirs(holder, entry.path).map((dir) => loader.loadAll(dir))).then(
      () => {
        if (intentSeq.current === mine) applyToggle(loader, entry)
      },
      () => undefined
    )
  }

  const onSelectAll = () => {
    if (!loader) return
    const mine = beginManualEdit()
    loader.loadAll('').then(
      (items) => {
        if (intentSeq.current !== mine) return
        setRoots(new Map(items.map((e) => [e.path, e.fileCount])))
      },
      () => undefined
    )
  }

  const onDeselectAll = () => {
    beginManualEdit()
    setRoots(NO_ROOTS)
  }

  const onFolderClick = (path: string) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  const confirmCustom = () => onConfirm({ mode: 'custom', paths: [...roots.keys()] })

  const renderEntry = (entry: IgnoredEntry, depth: number) => {
    const state = stateOf(index, entry)
    const checkbox = (
      <Checkbox checked={checkedValue(state)} onCheckedChange={() => onToggle(entry)} />
    )
    if (!entry.isDirectory) {
      return (
        <div
          key={`f:${entry.path}`}
          className="flex items-center gap-1.5 py-0.5 pr-2 text-sm"
          style={{ paddingLeft: rowIndent(depth) }}
        >
          {checkbox}
          <span className="w-3.5 shrink-0" />
          <File className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
          {entry.size > 0 && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {humanSize(entry.size)}
            </span>
          )}
        </div>
      )
    }
    const isOpen = expanded.has(entry.path)
    const picked = selectedCountOf(index, entry)
    const partial = picked > 0 && picked < entry.fileCount
    return (
      <div
        key={`d:${entry.path}`}
        className="flex items-center gap-1.5 py-0.5 pr-2 text-sm"
        style={{ paddingLeft: rowIndent(depth) }}
      >
        {checkbox}
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left hover:bg-muted/50"
          onClick={() => onFolderClick(entry.path)}
        >
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform',
              isOpen && 'rotate-90'
            )}
          />
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{entry.name}/</span>{' '}
          <span className="shrink-0 text-xs text-muted-foreground">
            {countLabel(entry.fileCount, 'file')}
            {partial && <span className="text-primary"> ({picked} selected)</span>}
          </span>
        </button>
      </div>
    )
  }

  const renderFooter = (row: Extract<TreeRow, { kind: 'footer' }>) => {
    const style = { paddingLeft: rowIndent(row.depth) + TEXT_INSET }
    const key = `${row.footer}:${row.dir}`
    if (row.footer === 'loading') {
      return (
        <div
          key={key}
          className="flex items-center gap-1.5 py-0.5 text-xs text-muted-foreground"
          style={style}
        >
          <Loader2 className="size-3 animate-spin" />
          Loading…
        </div>
      )
    }
    const action =
      row.footer === 'failed' ? (
        <button
          type="button"
          className="text-destructive hover:underline"
          onClick={() => void loader?.loadMore(row.dir)}
        >
          Could not load. Retry
        </button>
      ) : (
        <button
          type="button"
          className="text-primary hover:underline disabled:opacity-50"
          disabled={row.busy}
          onClick={() => void loader?.loadMore(row.dir)}
        >
          Load more
        </button>
      )
    return (
      <div key={key} className="py-0.5 text-xs" style={style}>
        {action}
      </div>
    )
  }

  let treeBody: ReactNode
  if (snapshot.status === 'loading') {
    treeBody = (
      <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Scanning ignored files…
      </div>
    )
  } else if (!hasFiles) {
    treeBody = (
      <div className="py-8 text-center text-sm text-muted-foreground">No ignored files found.</div>
    )
  } else {
    treeBody = rows.map((row) =>
      row.kind === 'entry' ? renderEntry(row.entry, row.depth) : renderFooter(row)
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy files to worktree</DialogTitle>
          <DialogDescription>
            Select which ignored files to include in the new worktree.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Preset</span>
          <Select value={choice} onValueChange={pickPreset}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {presets.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
              {choice === CUSTOM && <SelectItem value={CUSTOM}>Custom</SelectItem>}
            </SelectContent>
          </Select>
          {matchFailed && choice !== CUSTOM && (
            <button
              type="button"
              className="self-start text-xs text-destructive hover:underline"
              onClick={retryMatch}
            >
              Could not apply the preset. Retry
            </button>
          )}
        </div>

        <div className="flex min-h-0 flex-col gap-1">
          {hasFiles && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{countLabel(total, 'file')} selected</span>
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={everythingChecked ? onDeselectAll : onSelectAll}
              >
                {everythingChecked ? 'Deselect all' : 'Select all'}
              </button>
            </div>
          )}
          <div className="max-h-[40vh] min-h-0 overflow-y-auto rounded-md border border-border py-1">
            {treeBody}
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onConfirm({ mode: 'none' })}>
            Skip
          </Button>
          <Button disabled={total === 0} onClick={confirmCustom}>
            Copy {countLabel(total, 'file')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
