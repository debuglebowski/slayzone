import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileDiff,
  FileText,
  Folder,
  GitCommitHorizontal,
  History,
  ListTree,
  Loader2,
  Plus,
  Rows2,
  Search,
  SlidersHorizontal
} from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  cn,
  useAppearance,
  useSetAppearanceSetting
} from '@slayzone/ui'
import type { PrViewPrefs } from '@slayzone/ui'
import { DiffView } from '@slayzone/diff-view'
import type { DiffLine } from '@slayzone/diff-view'
import type { GhPrDetail } from '../../shared/types'
import { formatRelativeTime } from '../pr-utils'
import { SinceReviewChip } from './SinceReview'
import {
  classifyFile,
  commitRuns,
  type SinceReviewRange,
  fileListRows,
  orderFiles,
  startsMinimized,
  threadKey,
  threadsByLine
} from './pr-view-model'
import { LineCommentComposer, PrThread } from './PrThread'
import { usePrDiff, type PrDiffFile, type PrViewActions } from './usePrView'

interface Composing {
  path: string
  side: 'old' | 'new'
  line: number
}

export function PrDiffTab({
  detail,
  projectPath,
  prefs,
  setPrefs,
  actions,
  selectedCommits,
  onSelectCommits,
  since,
  sinceReviewShown,
  onPickSinceReview,
  focusPath,
  onFocused
}: {
  detail: GhPrDetail
  projectPath: string
  prefs: PrViewPrefs
  setPrefs: (patch: Partial<PrViewPrefs>) => void
  actions: PrViewActions
  selectedCommits: ReadonlySet<string> | null
  onSelectCommits: (sel: Set<string> | null) => void
  /** What changed since the viewer's last review; null = no such range. */
  since: SinceReviewRange | null
  /** Show `since` instead of the commit selection. */
  sinceReviewShown: boolean
  onPickSinceReview: (on: boolean) => void
  /** Scroll to this file once it's rendered (set by "View in diff"). */
  focusPath: string | null
  onFocused: () => void
}) {
  const { diffSideBySide, diffWrap, diffContextLines } = useAppearance()
  const runs =
    sinceReviewShown && since
      ? [since]
      : commitRuns(detail.commits, selectedCommits, detail.baseRefName)
  const { files, loading, error } = usePrDiff({
    projectPath,
    prNumber: detail.number,
    headRefOid: detail.headRefOid,
    runs,
    enabled: true
  })
  const wholePr = runs === null

  // Viewed: GitHub's state, with this session's toggles laid over it until the
  // next detail read agrees.
  const [viewedOverride, setViewedOverride] = useState<Map<string, boolean>>(new Map())
  const serverViewed = new Map(detail.files.map((f) => [f.path, f.viewed === 'VIEWED']))
  const isViewed = (path: string) => viewedOverride.get(path) ?? serverViewed.get(path) ?? false
  const toggleViewed = (path: string) => {
    const next = !isViewed(path)
    setViewedOverride((m) => new Map(m).set(path, next))
    setOpenOverride((m) => new Map(m).set(path, !next))
    void actions.setViewed(detail.id, path, next)
  }

  const [openOverride, setOpenOverride] = useState<Map<string, boolean>>(new Map())
  const isOpen = (f: PrDiffFile) =>
    openOverride.get(f.key) ??
    openOverride.get(f.diff.path) ??
    !startsMinimized(f.diff.path, isViewed(f.diff.path), prefs)

  const [query, setQuery] = useState('')
  const ordered = orderFiles(
    files.map((f) => ({
      ...f,
      path: f.diff.path,
      additions: f.diff.additions,
      deletions: f.diff.deletions
    })),
    prefs
  )
  const stack = prefs.hideViewed ? ordered.filter((f) => !isViewed(f.path)) : ordered
  const listed = query
    ? ordered.filter((f) => f.path.toLowerCase().includes(query.toLowerCase()))
    : ordered
  const viewedCount = detail.files.filter((f) => isViewed(f.path)).length

  const threadMap = threadsByLine(detail.threads)
  const [composing, setComposing] = useState<Composing | null>(null)
  const canComment = wholePr && detail.state === 'OPEN'

  const blockRefs = useRef(new Map<string, HTMLDivElement>())
  const goto = (key: string, path: string) => {
    setOpenOverride((m) => new Map(m).set(key, true).set(path, true))
    requestAnimationFrame(() =>
      blockRefs.current.get(key)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    )
  }

  // "View in diff" from the Overview: scroll there once the file is rendered.
  useEffect(() => {
    if (!focusPath || loading) return
    const f = files.find((x) => x.diff.path === focusPath)
    if (f) {
      setOpenOverride((m) => new Map(m).set(f.key, true))
      requestAnimationFrame(() => blockRefs.current.get(f.key)?.scrollIntoView({ block: 'start' }))
    }
    onFocused()
  }, [focusPath, loading, files, onFocused])

  return (
    <div className="px-6 pb-6 pt-2 @max-[640px]/pr:px-4">
      <div className="sticky top-0 z-20 -mx-6 mb-3 flex items-center gap-2 bg-surface-1 px-6 py-3 @max-[640px]/pr:-mx-4 @max-[640px]/pr:px-4">
        <Chip
          active={prefs.fileList}
          onClick={() => setPrefs({ fileList: !prefs.fileList })}
          title={prefs.fileList ? 'Hide file list' : 'Show file list'}
        >
          <ListTree className="h-3.5 w-3.5" />
          Files
          <span className="rounded-full bg-surface-3 px-1.5 text-[11px] tabular-nums text-muted-foreground">
            {files.length}
          </span>
        </Chip>
        <CommitPicker
          detail={detail}
          selected={sinceReviewShown ? null : selectedCommits}
          onSelect={onSelectCommits}
        />
        <SinceReviewChip since={since} active={sinceReviewShown} onPick={onPickSinceReview} />
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {viewedCount}/{detail.files.length} viewed
        </span>
        <DiffSettings prefs={prefs} setPrefs={setPrefs} />
      </div>

      {sinceReviewShown && since ? (
        <div
          className="mb-3 flex items-center gap-2 rounded-xl border border-border bg-surface-2 px-3.5 py-2 text-xs text-muted-foreground"
          data-testid="pr-diff-since-review-note"
        >
          <History className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            Changes since your last review ({since.base.slice(0, 7)}
            {since.rewritten ? ', history rewritten since' : ''}) · comments are shown on the full
            diff
          </span>
          <button
            type="button"
            onClick={() => onPickSinceReview(false)}
            className="shrink-0 hover:text-foreground"
          >
            Show all
          </button>
        </div>
      ) : (
        !wholePr && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-border bg-surface-2 px-3.5 py-2 text-xs text-muted-foreground">
            <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">
              Showing {selectedCommits?.size} of {detail.commits.length} commits · comments are
              shown on the full diff
            </span>
            <button
              type="button"
              onClick={() => onSelectCommits(null)}
              className="shrink-0 hover:text-foreground"
            >
              Show all
            </button>
          </div>
        )
      )}

      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <p className="py-4 text-[13px] text-destructive">{error.message}</p>
      ) : files.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-12 text-[13px] text-muted-foreground">
          <FileDiff className="h-5 w-5" />
          No file changes
        </div>
      ) : (
        <div className="flex items-start gap-4">
          {prefs.fileList && (
            <nav className="sticky top-16 hidden w-60 shrink-0 @min-[560px]/pr:block">
              <label className="mb-2 flex h-8 items-center gap-2 rounded-lg border border-input px-2.5 text-muted-foreground focus-within:border-ring dark:bg-input/30">
                <Search className="h-3.5 w-3.5" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter files"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none"
                />
              </label>
              <div className="max-h-[60vh] overflow-y-auto">
                {fileListRows(listed, prefs).map((row) =>
                  row.kind === 'group' ? (
                    <div
                      key={row.key}
                      className="px-2 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                    >
                      {row.label}
                    </div>
                  ) : row.kind === 'dir' ? (
                    <div
                      key={row.key}
                      className="flex h-7 items-center gap-1.5 text-[13px] text-muted-foreground"
                      style={{ paddingLeft: 8 + row.depth * 14 }}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{row.name}</span>
                    </div>
                  ) : (
                    <button
                      key={row.key + row.file.key}
                      type="button"
                      onClick={() => goto(row.file.key, row.file.path)}
                      title={row.file.path}
                      className={cn(
                        'flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-[13px] hover:bg-accent/60',
                        isViewed(row.file.path) && 'text-muted-foreground'
                      )}
                      style={{ paddingLeft: 8 + row.depth * 14 }}
                    >
                      {isViewed(row.file.path) ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{row.name}</span>
                      {prefs.fileCounts && (
                        <span className="shrink-0 font-mono text-[11px]">
                          <span className="text-diff-added-foreground">+{row.file.additions}</span>{' '}
                          <span className="text-diff-removed-foreground">
                            −{row.file.deletions}
                          </span>
                        </span>
                      )}
                    </button>
                  )
                )}
              </div>
            </nav>
          )}
          <div className="min-w-0 flex-1 space-y-3">
            {stack.map((f) => (
              <FileBlock
                key={f.key}
                file={f}
                open={isOpen(f)}
                viewed={isViewed(f.path)}
                onToggle={() => setOpenOverride((m) => new Map(m).set(f.key, !isOpen(f)))}
                onToggleViewed={() => toggleViewed(f.path)}
                setRef={(el) => {
                  if (el) blockRefs.current.set(f.key, el)
                  else blockRefs.current.delete(f.key)
                }}
                sideBySide={diffSideBySide}
                wrap={diffWrap}
                contextLines={diffContextLines}
                renderLineAction={
                  canComment
                    ? (line: DiffLine) => (
                        <button
                          type="button"
                          aria-label="Comment on this line"
                          title="Comment on this line"
                          onClick={() => {
                            const side = line.type === 'delete' ? 'old' : 'new'
                            const n = side === 'old' ? line.oldLineNo : line.newLineNo
                            if (n !== null) setComposing({ path: f.path, side, line: n })
                          }}
                          className="grid h-4 w-4 place-items-center rounded bg-primary text-primary-foreground"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      )
                    : undefined
                }
                renderLineAfter={
                  wholePr
                    ? (line: DiffLine, side: 'old' | 'new') => {
                        const n = side === 'old' ? line.oldLineNo : line.newLineNo
                        if (n === null) return null
                        const threads = threadMap.get(threadKey(f.path, side, n))
                        const isComposing =
                          composing?.path === f.path &&
                          composing.side === side &&
                          composing.line === n
                        if (!threads && !isComposing) return null
                        return (
                          <div className="space-y-2 border-y border-border bg-surface-1 py-2 pl-14 pr-3">
                            {threads?.map((t) => (
                              <PrThread key={t.id} thread={t} actions={actions} inDiff />
                            ))}
                            {isComposing && (
                              <LineCommentComposer
                                reviewing={!!detail.pendingReview}
                                onCancel={() => setComposing(null)}
                                onSubmit={(body, mode) => {
                                  const comment = {
                                    commitId: detail.headRefOid,
                                    path: f.path,
                                    line: n,
                                    side: side === 'old' ? ('LEFT' as const) : ('RIGHT' as const),
                                    body
                                  }
                                  return mode === 'draft'
                                    ? actions.draftComment(comment)
                                    : actions.lineComment(comment)
                                }}
                              />
                            )}
                          </div>
                        )
                      }
                    : undefined
                }
              />
            ))}
            {prefs.hideViewed && stack.length < ordered.length && (
              <button
                type="button"
                onClick={() => setPrefs({ hideViewed: false })}
                className="w-full rounded-xl border border-dashed border-border py-2.5 text-center text-xs text-muted-foreground hover:text-foreground"
              >
                {ordered.length - stack.length} viewed file
                {ordered.length - stack.length === 1 ? '' : 's'} hidden · Show
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function FileBlock({
  file,
  open,
  viewed,
  onToggle,
  onToggleViewed,
  setRef,
  sideBySide,
  wrap,
  contextLines,
  renderLineAction,
  renderLineAfter
}: {
  file: PrDiffFile & { path: string }
  open: boolean
  viewed: boolean
  onToggle: () => void
  onToggleViewed: () => void
  setRef: (el: HTMLDivElement | null) => void
  sideBySide: boolean
  wrap: boolean
  contextLines: '0' | '3' | '5' | 'all'
  renderLineAction?: (line: DiffLine) => React.ReactNode
  renderLineAfter?: (line: DiffLine, side: 'old' | 'new') => React.ReactNode
}) {
  const kind = classifyFile(file.path)
  return (
    <div
      ref={setRef}
      data-testid="pr-diff-file"
      className="scroll-mt-16 overflow-clip rounded-xl border border-border bg-surface-2"
    >
      <div
        className={cn(
          'sticky top-14 z-10 flex h-11 min-w-0 items-center gap-2.5 bg-surface-2 px-3',
          open && 'border-b border-border'
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronRight
            className={cn(
              'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90'
            )}
          />
          <span className="min-w-0 truncate font-mono text-[13px]" title={file.path}>
            {file.diff.oldPath && file.diff.oldPath !== file.path
              ? `${file.diff.oldPath} → ${file.path}`
              : file.path}
          </span>
          {file.diff.isNew && <Tag tone="ok">New</Tag>}
          {file.diff.isDeleted && <Tag tone="bad">Deleted</Tag>}
          {kind !== 'source' && <Tag>{kind === 'test' ? 'Test' : 'Generated'}</Tag>}
          {file.runLabel && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {file.runLabel}
            </span>
          )}
        </button>
        <span className="shrink-0 font-mono text-xs">
          <span className="text-diff-added-foreground">+{file.diff.additions}</span>{' '}
          <span className="text-diff-removed-foreground">−{file.diff.deletions}</span>
        </span>
        <button
          type="button"
          onClick={onToggleViewed}
          aria-pressed={viewed}
          title={viewed ? 'Mark as not viewed' : 'Mark as viewed (collapses the file)'}
          className={cn(
            'flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-input px-2 text-xs hover:bg-accent dark:bg-input/30',
            viewed ? 'bg-accent text-foreground' : 'text-muted-foreground'
          )}
        >
          <span
            className={cn(
              'grid h-3.5 w-3.5 place-items-center rounded-[3px] border',
              viewed ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
            )}
          >
            {viewed && <Check className="h-2.5 w-2.5" />}
          </span>
          Viewed
        </button>
      </div>
      {open && (
        <DiffView
          diff={file.diff}
          sideBySide={sideBySide}
          wrap={wrap}
          contextLines={contextLines}
          renderLineAction={renderLineAction}
          renderLineAfter={renderLineAfter}
        />
      )}
    </div>
  )
}

function Tag({ tone, children }: { tone?: 'ok' | 'bad'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-2 text-[11px] font-semibold leading-[18px]',
        tone === 'ok'
          ? 'bg-success/15 text-success'
          : tone === 'bad'
            ? 'bg-destructive/15 text-destructive'
            : 'bg-muted text-muted-foreground'
      )}
    >
      {children}
    </span>
  )
}

function Chip({
  active,
  onClick,
  title,
  children
}: {
  active?: boolean
  onClick?: () => void
  title?: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors',
        active
          ? 'border-input bg-accent text-foreground'
          : 'border-input text-muted-foreground hover:bg-accent hover:text-foreground dark:bg-input/30'
      )}
    >
      {children}
    </button>
  )
}

function CommitPicker({
  detail,
  selected,
  onSelect
}: {
  detail: GhPrDetail
  selected: ReadonlySet<string> | null
  onSelect: (sel: Set<string> | null) => void
}) {
  const all = selected === null || selected.size === 0
  const toggle = (oid: string) => {
    const next = new Set(all ? detail.commits.map((c) => c.oid) : selected)
    if (next.has(oid)) next.delete(oid)
    else next.add(oid)
    onSelect(next.size === 0 || next.size === detail.commits.length ? null : next)
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-2.5 text-xs hover:bg-accent',
            all
              ? 'text-muted-foreground hover:text-foreground dark:bg-input/30'
              : 'bg-accent text-foreground'
          )}
        >
          <GitCommitHorizontal className="h-3.5 w-3.5" />
          {all ? 'All commits' : `${selected?.size} of ${detail.commits.length} commits`}
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[360px] p-1.5">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className={cn(
            'flex h-9 w-full items-center gap-2 rounded-md border px-2.5 text-left text-xs',
            all ? 'border-primary' : 'border-border hover:bg-accent'
          )}
        >
          <span className="flex-1">All commits</span>
          {all && <Check className="h-3.5 w-3.5" />}
          <span className="text-muted-foreground">{detail.commits.length} commits</span>
        </button>
        <div className="px-2.5 pb-1 pt-2.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          Specific commits
        </div>
        <div className="max-h-80 overflow-y-auto">
          {[...detail.commits].reverse().map((c) => {
            const on = !all && !!selected?.has(c.oid)
            return (
              <div
                key={c.oid}
                className="flex items-start gap-2 rounded-md px-2.5 py-1.5 hover:bg-accent/50"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label="Include this commit"
                  title="Include or exclude this commit"
                  onClick={() => toggle(c.oid)}
                  className={cn(
                    'mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[3px] border',
                    on ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
                  )}
                >
                  {on && <Check className="h-2.5 w-2.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => onSelect(new Set([c.oid]))}
                  title="Show only this commit"
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-xs">{c.messageHeadline}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    <span className="font-mono">{c.abbreviatedOid}</span> ·{' '}
                    {formatRelativeTime(c.committedDate)}
                  </span>
                </button>
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function DiffSettings({
  prefs,
  setPrefs
}: {
  prefs: PrViewPrefs
  setPrefs: (patch: Partial<PrViewPrefs>) => void
}) {
  const { diffSideBySide, diffWrap } = useAppearance()
  const setSetting = useSetAppearanceSetting()
  const toggle = (label: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label className="flex h-8 cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-xs hover:bg-accent/50">
      {label}
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  )
  const seg = <K extends 'fileListMode' | 'fileGrouping' | 'fileOrder'>(
    label: string,
    key: K,
    options: Array<[PrViewPrefs[K], string]>
  ) => (
    <div className="flex h-8 items-center justify-between gap-3 px-2.5 text-xs">
      {label}
      <div className="inline-flex gap-0.5 rounded-md bg-muted p-0.5">
        {options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            onClick={() => setPrefs({ [key]: v } as Partial<PrViewPrefs>)}
            className={cn(
              'h-6 rounded px-2 text-[11px]',
              prefs[key] === v
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Diff settings"
          title="Diff settings"
          className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-1.5">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/50 p-1">
          {(
            [
              [true, 'Split', Columns2],
              [false, 'Unified', Rows2]
            ] as const
          ).map(([v, l, Icon]) => (
            <button
              key={l}
              type="button"
              onClick={() => void setSetting('diff_side_by_side', v ? '1' : '0')}
              className={cn(
                'flex h-8 items-center justify-center gap-1.5 rounded-md text-xs',
                diffSideBySide === v
                  ? 'bg-accent text-foreground shadow-[inset_0_0_0_1px_var(--color-border)]'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {l}
            </button>
          ))}
        </div>
        <div className="my-1.5 border-t border-border" />
        {toggle('Wrap lines', diffWrap, (v) => void setSetting('diff_wrap', v ? '1' : '0'))}
        {toggle('Show changed lines per file', prefs.fileCounts, (v) =>
          setPrefs({ fileCounts: v })
        )}
        <div className="my-1.5 border-t border-border" />
        {seg('File list', 'fileListMode', [
          ['flat', 'Flat'],
          ['tree', 'Tree']
        ])}
        {seg('Grouping', 'fileGrouping', [
          ['none', 'None'],
          ['kind', 'By kind']
        ])}
        {seg('Ordering', 'fileOrder', [
          ['path', 'Path'],
          ['changes', 'Changes']
        ])}
        {toggle('Minimize generated', prefs.minimizeGenerated, (v) =>
          setPrefs({ minimizeGenerated: v })
        )}
        {toggle('Minimize tests', prefs.minimizeTests, (v) => setPrefs({ minimizeTests: v }))}
        {toggle('Hide viewed', prefs.hideViewed, (v) => setPrefs({ hideViewed: v }))}
      </PopoverContent>
    </Popover>
  )
}
