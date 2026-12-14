/**
 * The Pull requests view panel (review-inbox plan, phase 2): my PRs across GitHub, in
 * two tabs — To review (asked of me) and Created (mine) — as a list beside the picked
 * PR, or a board of the tab's sections with the PR in a drawer. The PR shows in the
 * full `PrView` (review, merge, checks, threads) when its repo is one of my projects;
 * above it, its task (open, unlink) or New task / Link….
 *
 * Its settings (the panel instance's): `display` list | board, `tab` review | created,
 * `onlyDirect` (only reviews asked of me by name). A view of some projects asks only
 * their hubs and shows only their repos' PRs; a view of all projects asks every hub. A
 * hub too old or failing is named above the sync bar; the other hubs' PRs still show.
 *
 * Keys (focus in the panel, not in a field or the PR view): J/K or ↓/↑ move, Enter opens
 * the task (making it when there is none), T new task, L link, E hide until it changes,
 * O open on GitHub, 1/2 the tabs, B list/board.
 *
 * The picked PR is the inbox's shared selection (`selection.ts`): a pick here marks
 * that PR's row in the Reviews space block too. A request from outside (a block row, a
 * notification) is answered once the PR is in the data: its tab, its section open, the
 * row scrolled to; then the request is cleared.
 *
 * @module worktrees/client/reviews/ReviewsPanel
 */
import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BellOff,
  ChevronDown,
  ChevronRight,
  Columns3,
  List,
  RefreshCw
} from 'lucide-react'
import type { Project } from '@slayzone/projects-contracts'
import { PanelFrame, useLayoutHost } from '@slayzone/task/client'
import { useFederationOrNull, useHubOwnershipStore } from '@slayzone/transport/client'
import type { PanelInstance, Task } from '@slayzone/task-contracts'
import { Button, cn, isTextEntryElement, Label, Switch, useNow } from '@slayzone/ui'
import {
  REVIEW_SECTION_LABELS,
  REVIEW_TABS,
  reviewTabOf,
  type ReviewSection,
  type ReviewTabId
} from '../../shared/review-prs'
import { ReviewDetail, ReviewNone, ReviewState, TaskStatusMark } from './ReviewDetail'
import { ReviewStateIcon, ReviewStatusTag } from './ReviewBits'
import {
  reviewHubIdsOf,
  reviewNavOrder,
  reviewRowsInView,
  reviewSectionsOf,
  reviewStep,
  reviewTabCounts
} from './review-panel-model'
import type { ReviewPrRow } from './review-rows'
import { isAttentionSection, shortAge, syncedLabel } from './review-status'
import {
  clearReviewRequest,
  selectReviewPr,
  useReviewRequest,
  useReviewSelection
} from './selection'
import { useReviewActions } from './useReviewActions'
import { useReviewPrs, type ReviewGhComputer } from './useReviewPrs'
import { GhComputerPicker } from './GhComputerPicker'

export interface ReviewsPanelProps {
  panelId: string
  instance: PanelInstance
  /** The view's projects; empty: every project, and the PRs of no project ("Other"). */
  projectIds: readonly string[]
  /** Every project the user has (any hub): a PR's project, path and computer. */
  projects: readonly Project[]
  /** Every task the user has (any hub): Link…'s candidates. */
  tasks: readonly Task[]
  onOpenTask: (taskId: string) => void
}

type Display = 'list' | 'board'
const NO_COLLAPSED: ReadonlySet<ReviewSection> = new Set()

const isNoComputer = (error: string): boolean =>
  /^Connect a computer|No computer/i.test(error.trim())

function CountBadge({ count, hot }: { count: number; hot: boolean }): React.JSX.Element {
  return (
    <span
      className={cn(
        'min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-medium tabular-nums',
        hot && count > 0
          ? 'bg-warning/15 text-warning-foreground'
          : 'bg-muted-foreground/15 text-muted-foreground'
      )}
    >
      {count}
    </span>
  )
}

function Tabs({
  tab,
  counts,
  known,
  onTab
}: {
  tab: ReviewTabId
  counts: Record<ReviewTabId, number>
  known: boolean
  onTab: (tab: ReviewTabId) => void
}): React.JSX.Element {
  return (
    <div role="tablist" className="flex min-w-0 flex-1 rounded-lg bg-muted p-[3px]">
      {REVIEW_TABS.map((t, i) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          title={`${t.label} (${i + 1})`}
          data-testid={`prs-tab-${t.id}`}
          onClick={() => onTab(t.id)}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors',
            tab === t.id
              ? 'bg-background text-foreground shadow-sm dark:bg-input/30'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t.label}
          {known && (
            <span data-testid={`prs-count-${t.id}`} data-count={counts[t.id]} className="contents">
              <CountBadge count={counts[t.id]} hot={t.id === 'review'} />
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

function DisplayToggle({
  display,
  onDisplay
}: {
  display: Display
  onDisplay: (display: Display) => void
}): React.JSX.Element {
  const options: [Display, string, typeof List][] = [
    ['list', 'List', List],
    ['board', 'Board', Columns3]
  ]
  return (
    <div
      role="radiogroup"
      aria-label="Display"
      className="flex shrink-0 rounded-lg bg-muted p-[3px]"
    >
      {options.map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={display === value}
          aria-label={label}
          title={`${label} (B)`}
          data-testid={`prs-display-${value}`}
          onClick={() => onDisplay(value)}
          className={cn(
            'rounded-md p-1 transition-colors',
            display === value
              ? 'bg-background text-foreground shadow-sm dark:bg-input/30'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Icon className="size-3.5" />
        </button>
      ))}
    </div>
  )
}

/** The asked hubs that show nothing new: too old (update them), or failing (why). */
function HubNotes({
  tooOld,
  errors
}: {
  tooOld: readonly string[]
  errors: readonly { hubId: string; error: string }[]
}): React.JSX.Element | null {
  const fed = useFederationOrNull()
  if (tooOld.length === 0 && errors.length === 0) return null
  const name = (hubId: string): string => fed?.hubs.find((h) => h.id === hubId)?.label ?? 'A hub'
  const old = tooOld.map(name)
  return (
    <div
      data-testid="prs-hub-notes"
      className="flex flex-col gap-1 border-t border-border px-2.5 py-2 text-[11px] text-muted-foreground"
    >
      {old.length > 0 && (
        <span data-testid="prs-hub-too-old" className="flex gap-1.5">
          <AlertTriangle className="mt-px size-3 shrink-0" />
          <span>
            <span className="font-medium text-foreground">{old.join(', ')}</span>{' '}
            {old.length === 1 ? 'needs' : 'need'} an update to show{' '}
            {old.length === 1 ? 'its' : 'their'} pull requests.
          </span>
        </span>
      )}
      {errors.map(({ hubId, error }) => (
        <span key={hubId} data-testid="prs-hub-error" className="flex gap-1.5">
          <AlertTriangle className="mt-px size-3 shrink-0" />
          <span className="min-w-0 break-words">
            <span className="font-medium text-foreground">{name(hubId)}</span>: {error}
          </span>
        </span>
      ))}
    </div>
  )
}

/**
 * "Only requests to me", and when GitHub last answered (via which computer — a picker
 * per hub, GhComputerPicker), ↻.
 */
function SyncBar({
  onlyDirect,
  onOnlyDirect,
  synced,
  computers,
  hubLabel,
  refreshing,
  onRefresh,
  inline
}: {
  onlyDirect: boolean
  onOnlyDirect: (on: boolean) => void
  synced: string
  computers: ReviewGhComputer[]
  /** A hub's label, for when several answered. */
  hubLabel: (hubId: string) => string
  refreshing: boolean
  onRefresh: () => void
  inline?: boolean
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex text-[11px] text-muted-foreground',
        inline ? 'items-center gap-3' : 'flex-col gap-1.5 border-t border-border px-2.5 py-2'
      )}
    >
      <div className="flex items-center gap-2">
        <Switch
          id="prs-only-direct"
          data-testid="prs-only-direct"
          checked={onlyDirect}
          onCheckedChange={onOnlyDirect}
        />
        <Label htmlFor="prs-only-direct" className="cursor-pointer text-[11px] font-normal">
          Only requests to me
        </Label>
      </div>
      <div className="flex min-w-0 items-center gap-1.5" data-testid="prs-synced">
        <span className="shrink-0">{synced}</span>
        {computers.map((c) => (
          <span key={c.hubId} className="flex min-w-0 items-center gap-1">
            <span aria-hidden>·</span>
            <GhComputerPicker
              computer={c}
              hubLabel={computers.length > 1 ? hubLabel(c.hubId) : null}
              onChanged={onRefresh}
            />
          </span>
        ))}
        <button
          type="button"
          aria-label="Refresh"
          title="Ask GitHub now"
          data-testid="prs-refresh"
          onClick={onRefresh}
          className="shrink-0 rounded p-0.5 hover:text-foreground"
        >
          <RefreshCw className={cn('size-3', refreshing && 'animate-spin')} />
        </button>
      </div>
    </div>
  )
}

/** The list column when it holds nothing: faded slots, so it still reads as a list. */
function EmptySlots(): React.JSX.Element {
  return (
    <div data-testid="prs-empty-slots" aria-hidden className="flex flex-col gap-1.5 px-1.5 pt-1">
      {[1, 0.6, 0.3].map((opacity) => (
        <div
          key={opacity}
          style={{ opacity }}
          className="flex flex-col gap-1.5 rounded-md border border-dashed border-border px-2.5 py-2.5"
        >
          <span className="h-2 w-4/5 rounded-full bg-muted" />
          <span className="h-1.5 w-2/5 rounded-full bg-muted/70" />
        </div>
      ))}
    </div>
  )
}

export function ReviewsPanel({
  panelId,
  instance,
  projectIds,
  projects,
  tasks,
  onOpenTask
}: ReviewsPanelProps): React.JSX.Element {
  const host = useLayoutHost()
  const settings = instance.settings
  const display: Display = settings.display === 'board' ? 'board' : 'list'
  const tab: ReviewTabId = settings.tab === 'created' ? 'created' : 'review'
  const onlyDirect = settings.onlyDirect === true
  const setSettings = (patch: Record<string, unknown>): void =>
    host.panels.updateInstanceSettings(panelId, patch)

  // A view of some projects asks their hubs; of all projects, every hub.
  const hubIdByProject = useHubOwnershipStore((s) => s.hubIdByProject)
  const fed = useFederationOrNull()
  const data = useReviewPrs({ onlyDirect, hubIds: reviewHubIdsOf(projectIds, hubIdByProject) })
  const actions = useReviewActions(projects)
  const now = useNow(30_000)
  const picked = useReviewSelection()
  const requested = useReviewRequest()
  const [collapsed, setCollapsed] = useState<ReadonlySet<ReviewSection>>(NO_COLLAPSED)
  const [linkOpen, setLinkOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  // The PR to scroll to once its row is on screen (after a request switched the tab).
  const scrollTo = useRef<string | null>(null)

  const rows = reviewRowsInView(data.rows, projectIds)
  const counts = reviewTabCounts(rows)
  const sections = reviewSectionsOf(rows, tab)
  const order = reviewNavOrder(rows, tab, display === 'board' ? NO_COLLAPSED : collapsed)
  const current = rows.find((r) => r.pr.url === picked && reviewTabOf(r.section) === tab) ?? null
  const projectOf = (row: ReviewPrRow): Project | null =>
    (row.project && projects.find((p) => p.id === row.project?.projectId)) || null
  const visible = !!host.isActive

  const pick = (url: string | null): void => {
    selectReviewPr(url)
    setLinkOpen(false)
  }
  const setTab = (next: ReviewTabId): void =>
    setSettings({ tab: next === 'review' ? undefined : next })
  const setDisplay = (next: Display): void =>
    setSettings({ display: next === 'list' ? undefined : next })
  const toggleSection = (section: ReviewSection): void => {
    const next = new Set(collapsed)
    if (next.has(section)) next.delete(section)
    else next.add(section)
    setCollapsed(next)
  }
  const refresh = (): void => {
    setRefreshing(true)
    void data.refresh().then(
      () => setRefreshing(false),
      () => setRefreshing(false)
    )
  }
  const createTask = (row: ReviewPrRow, open: boolean): void => {
    void actions.createTask(row).then((task) => {
      if (task && open) onOpenTask(task.id)
    })
  }
  const openTask = (row: ReviewPrRow): void => {
    if (row.task) onOpenTask(row.task.taskId)
    else if (row.project) createTask(row, true)
  }
  const hide = (row: ReviewPrRow): void => {
    // The selection moves on to the next PR (or the one before, at the end).
    if (row.pr.url === current?.pr.url) {
      const next = reviewStep(order, row.pr.url, 1)
      const after = next && next.pr.url !== row.pr.url ? next : reviewStep(order, row.pr.url, -1)
      pick(after && after.pr.url !== row.pr.url ? after.pr.url : null)
    }
    actions.hide(row)
  }
  const reveal = (url: string): void => {
    listRef.current
      ?.querySelector(`[data-pr-url="${CSS.escape(url)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }

  // A request from outside (a Reviews block row): show that PR — its tab, its section
  // open, scrolled to — once the data has it; gone or hidden (not in the data once
  // loaded): dropped. Its section opens and Link… closes right here, in render.
  const requestedRow = requested ? (rows.find((r) => r.pr.url === requested) ?? null) : null
  const requestSettled = requested !== null && (requestedRow !== null || !data.loading)
  if (requestedRow && collapsed.has(requestedRow.section)) {
    const next = new Set(collapsed)
    next.delete(requestedRow.section)
    setCollapsed(next)
  }
  if (requestedRow && linkOpen) setLinkOpen(false)
  useEffect(() => {
    if (!requestSettled) return
    clearReviewRequest()
    if (!requestedRow) return
    const tabOfRow = reviewTabOf(requestedRow.section)
    if (tabOfRow !== tab) setTab(tabOfRow)
    scrollTo.current = requestedRow.pr.url
  })
  const currentUrl = current?.pr.url ?? null
  useEffect(() => {
    if (!scrollTo.current || currentUrl !== scrollTo.current) return
    reveal(scrollTo.current)
    scrollTo.current = null
  })

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
    const target = e.target as Element
    // A field, the PR view (its own keys) and an open picker keep their keys.
    if (isTextEntryElement(target) || target.closest('[data-testid="pr-view"], [role="dialog"]'))
      return
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (key === 'ArrowDown' || key === 'j' || key === 'ArrowUp' || key === 'k') {
      const next = reviewStep(
        order,
        current?.pr.url ?? null,
        key === 'ArrowDown' || key === 'j' ? 1 : -1
      )
      if (next) {
        pick(next.pr.url)
        reveal(next.pr.url)
      }
    } else if (key === 'Enter' && current) openTask(current)
    else if (key === 't' && current && !current.task && current.project) createTask(current, false)
    else if (key === 'l' && current && !current.task && current.project) setLinkOpen(true)
    else if (key === 'e' && current) hide(current)
    else if (key === 'o' && current) actions.openOnGitHub(current.pr)
    else if (key === '1') setTab('review')
    else if (key === '2') setTab('created')
    else if (key === 'b') setDisplay(display === 'list' ? 'board' : 'list')
    else return
    e.preventDefault()
    e.stopPropagation()
    // The focused row may go (another tab, hidden, the board): keys stay in the panel.
    e.currentTarget.focus()
  }

  const blocking = data.unsupported ? (
    <ReviewState
      testId="prs-unsupported"
      icon="warn"
      title="This hub needs an update"
      text="Update it to see your pull requests here."
    />
  ) : data.error && rows.length === 0 ? (
    isNoComputer(data.error) ? (
      <ReviewState
        testId="prs-no-computer"
        icon="warn"
        title="Connect a computer"
        text="Your pull requests are read with GitHub's gh on your default computer."
      />
    ) : (
      <ReviewState
        testId="prs-error"
        icon="warn"
        title="Could not read your pull requests"
        text={data.error}
        action={
          <Button size="sm" variant="outline" onClick={refresh}>
            Try again
          </Button>
        }
      />
    )
  ) : data.loading ? (
    <ReviewState testId="prs-loading" icon="loading" title="Reading your pull requests…" />
  ) : null

  const detail = (row: ReviewPrRow, onClose?: () => void): React.JSX.Element => (
    <ReviewDetail
      key={row.pr.url}
      row={row}
      project={projectOf(row)}
      tasks={tasks}
      actions={actions}
      visible={visible}
      linkOpen={linkOpen}
      onLinkOpenChange={setLinkOpen}
      onOpenTask={onOpenTask}
      onCreateTask={() => createTask(row, false)}
      onClose={onClose}
    />
  )

  const rowView = (row: ReviewPrRow): React.JSX.Element => {
    const { pr } = row
    const project = projectOf(row)
    const selected = current?.pr.url === pr.url
    return (
      <div key={pr.url} className="group relative">
        <button
          type="button"
          data-testid="prs-row"
          data-pr={pr.number}
          data-pr-url={pr.url}
          data-section={row.section}
          data-selected={selected ? 'true' : undefined}
          onClick={() => pick(pr.url)}
          className={cn(
            'flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left',
            selected ? 'bg-accent' : 'hover:bg-accent/50'
          )}
        >
          <ReviewStateIcon pr={pr} className="mt-0.5" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm text-foreground">{pr.title}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              {project && (
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: project.color }}
                />
              )}
              <span className="truncate" data-testid="prs-row-ref">
                {project ? `${project.name} #${pr.number}` : `${pr.repository}#${pr.number}`}
              </span>
              {row.task && <TaskStatusMark status={row.task.status} project={project} />}
              <span className="flex-1" />
              <ReviewStatusTag pr={pr} section={row.section} viewer={row.source?.viewer ?? null} />
              <span className="shrink-0 tabular-nums group-hover:invisible">
                {shortAge(pr.updatedAt, now)}
              </span>
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Hide until it changes"
          title="Hide until it changes (E)"
          data-testid="prs-row-hide"
          onClick={() => hide(row)}
          className="invisible absolute right-2 bottom-1.5 rounded p-0.5 text-muted-foreground group-hover:visible hover:text-foreground"
        >
          <BellOff className="size-3" />
        </button>
      </div>
    )
  }

  const list = (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
      {blocking || counts[tab] === 0 ? (
        <EmptySlots />
      ) : (
        sections.map(({ section, rows: inSection }) =>
          inSection.length === 0 ? null : (
            <div key={section} data-testid="prs-section" data-section={section}>
              <button
                type="button"
                data-testid="prs-section-header"
                aria-expanded={!collapsed.has(section)}
                onClick={() => toggleSection(section)}
                className={cn(
                  'flex w-full items-center gap-1 px-1.5 pt-3 pb-1 text-[10px] font-medium tracking-wider uppercase',
                  isAttentionSection(section)
                    ? 'text-warning'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {collapsed.has(section) ? (
                  <ChevronRight className="size-3" />
                ) : (
                  <ChevronDown className="size-3" />
                )}
                {REVIEW_SECTION_LABELS[section]}
                <span className="tracking-normal">· {inSection.length}</span>
              </button>
              {!collapsed.has(section) && inSection.map(rowView)}
            </div>
          )
        )
      )}
    </div>
  )

  const syncBar = (inline: boolean): React.JSX.Element => (
    <SyncBar
      inline={inline}
      onlyDirect={onlyDirect}
      onOnlyDirect={(on) => setSettings({ onlyDirect: on ? true : undefined })}
      synced={syncedLabel(data.syncedAt, now)}
      computers={data.ghComputers}
      hubLabel={(hubId) => fed?.hubs.find((h) => h.id === hubId)?.label ?? 'A hub'}
      refreshing={refreshing}
      onRefresh={refresh}
    />
  )
  const hubNotes = <HubNotes tooOld={data.tooOld} errors={data.hubErrors} />
  const tabs = <Tabs tab={tab} counts={counts} known={!blocking} onTab={(t) => setTab(t)} />

  const board = (
    <div className="relative min-h-0 flex-1">
      {blocking ?? (
        <div
          ref={listRef}
          className="flex h-full gap-2 overflow-x-auto p-2"
          data-testid="prs-board"
        >
          {sections.map(({ section, rows: inSection }) => (
            <div
              key={section}
              data-testid="prs-column"
              data-section={section}
              className="flex w-64 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-1"
            >
              <div
                className={cn(
                  'flex items-center gap-1.5 px-2.5 pt-2 pb-1 text-[10px] font-medium tracking-wider uppercase',
                  isAttentionSection(section) ? 'text-warning' : 'text-muted-foreground'
                )}
              >
                <span className="truncate">{REVIEW_SECTION_LABELS[section]}</span>
                <span className="tracking-normal">{inSection.length}</span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-1.5">
                {inSection.length === 0 && (
                  <span className="px-1 py-1.5 text-[11px] text-muted-foreground">Empty</span>
                )}
                {inSection.map((row) => {
                  const project = projectOf(row)
                  const selected = current?.pr.url === row.pr.url
                  return (
                    <button
                      key={row.pr.url}
                      type="button"
                      data-testid="prs-card"
                      data-pr={row.pr.number}
                      data-pr-url={row.pr.url}
                      data-selected={selected ? 'true' : undefined}
                      onClick={() => pick(row.pr.url)}
                      className={cn(
                        'flex flex-col gap-1 rounded-md border bg-card px-2 py-1.5 text-left text-[11px]',
                        selected ? 'border-ring' : 'border-border hover:bg-accent/50'
                      )}
                    >
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <ReviewStateIcon pr={row.pr} />
                        {project && (
                          <span
                            aria-hidden
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: project.color }}
                          />
                        )}
                        <span className="tabular-nums">#{row.pr.number}</span>
                        <span className="flex-1" />
                        <ReviewStatusTag
                          pr={row.pr}
                          section={row.section}
                          viewer={row.source?.viewer ?? null}
                        />
                      </span>
                      <span className="line-clamp-2 text-xs text-foreground">{row.pr.title}</span>
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        {row.task && <TaskStatusMark status={row.task.status} project={project} />}
                        <span className="flex-1" />
                        <span className="tabular-nums">{shortAge(row.pr.updatedAt, now)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      {current && !blocking && (
        <div
          data-testid="prs-drawer"
          className="absolute inset-y-0 right-0 flex w-[min(760px,72%)] flex-col border-l border-border bg-background shadow-xl"
        >
          {detail(current, () => pick(null))}
        </div>
      )}
    </div>
  )

  return (
    <PanelFrame
      kind="prs"
      panelId={panelId}
      testId="view-prs-panel"
      className="flex overflow-hidden"
    >
      {/* Keys work anywhere in the panel but a field; the root takes focus on click. */}
      <div
        tabIndex={-1}
        data-testid="prs-keys"
        data-display={display}
        data-tab={tab}
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 outline-none"
      >
        {display === 'board' ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <div data-panel-header className="flex items-center gap-2 border-b border-border p-2">
              <div className="flex w-72 shrink-0">{tabs}</div>
              <DisplayToggle display={display} onDisplay={setDisplay} />
              <span className="flex-1" />
              {syncBar(true)}
            </div>
            {!blocking && hubNotes}
            {board}
          </div>
        ) : (
          <>
            <div className="flex w-80 shrink-0 flex-col border-r border-border">
              <div data-panel-header className="flex items-center gap-1.5 p-2">
                {tabs}
                <DisplayToggle display={display} onDisplay={setDisplay} />
              </div>
              {list}
              {!blocking && hubNotes}
              {syncBar(false)}
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              {blocking ?? (current ? detail(current) : <ReviewNone count={counts[tab]} />)}
            </div>
          </>
        )}
      </div>
    </PanelFrame>
  )
}
