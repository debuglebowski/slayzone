import { use, useState } from 'react'
import {
  Bell,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  GitPullRequest,
  Hash,
  Inbox,
  LayoutGrid,
  Plus,
  Smartphone
} from 'lucide-react'
import { useTabStore, type ViewDef, type ViewTemplate } from '@slayzone/tabs-state'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Label,
  Switch
} from '@slayzone/ui'
import { ViewSettingsForm } from './ConfigureViewDialog'
import { ViewBoardContext } from './ViewContext'
import { VIEW_ICON, VIEW_TASK_FILTER_LABEL } from './viewIcons'

/**
 * Settings › Views (docs/plans/spaces-and-views.md, "Views"): every view, in the
 * sidebar's order, with what it shows and its signals. A click opens its settings in
 * place — the Configure view form, applied at once — and ＋ New view adds one, open.
 * Views are off until turned on here (Use views), as spaces are: off, only the switch
 * shows, and the views wait unchanged.
 */
export function ViewsSettingsPage(): React.JSX.Element {
  const views = useTabStore((s) => s.views)
  const enabled = useTabStore((s) => s.viewsEnabled)
  const board = use(ViewBoardContext)
  const [openId, setOpenId] = useState<string | null>(null)
  const nameOf = (id: string): string | undefined => board?.projects.find((p) => p.id === id)?.name
  const add = (template: ViewTemplate): void =>
    setOpenId(useTabStore.getState().createView(undefined, template))
  return (
    <div className="space-y-4" data-testid="settings-views">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold">Views</h3>
            <span
              title="Configuration and behavior might change in future releases"
              className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning-foreground"
            >
              <FlaskConical className="size-3" />
              Experimental
            </span>
          </div>
          <p className="text-sm text-muted-foreground" style={{ textWrap: 'balance' }}>
            Workspaces the Home tab shows: each picks its projects and tasks and how it gets your
            attention. The sidebar lists them in this order.
          </p>
        </div>
        <div data-testid="views-enabled" className="flex items-center gap-2">
          <Label htmlFor="views-enabled" className="cursor-pointer text-sm font-normal">
            Use views
          </Label>
          <Switch
            id="views-enabled"
            aria-label="Use views"
            checked={enabled}
            onCheckedChange={(on) => useTabStore.getState().setViewsEnabled(on)}
          />
        </div>
        {enabled && (
          // A blank view, or one from a template (Reviews: my pull requests across GitHub;
          // Triage: new tasks to accept or decline).
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" data-testid="settings-new-view">
                <Plus className="size-3.5" />
                New view
                <ChevronDown className="size-3 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem data-testid="settings-new-view-blank" onSelect={() => add('blank')}>
                <LayoutGrid className="size-3.5" />
                Blank view
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="settings-new-view-reviews"
                onSelect={() => add('reviews')}
              >
                <GitPullRequest className="size-3.5" />
                Reviews
                <span className="ml-auto pl-3 text-[11px] text-muted-foreground">
                  pull requests
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="settings-new-view-triage"
                onSelect={() => add('triage')}
              >
                <Inbox className="size-3.5" />
                Triage
                <span className="ml-auto pl-3 text-[11px] text-muted-foreground">new tasks</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {enabled && (
        <div className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface-0/30">
          {views.map((view) => (
            <ViewEntry
              key={view.id}
              view={view}
              summary={summaryOf(view, nameOf)}
              open={openId === view.id}
              onToggle={() => setOpenId(openId === view.id ? null : view.id)}
              onClose={() => setOpenId(null)}
              onDuplicated={setOpenId}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** "Alpha, Beta · Bugs": a view's projects and its task filters, in a line. */
function summaryOf(view: ViewDef, nameOf: (id: string) => string | undefined): string {
  const { projectIds, taskFilters } = view
  const projects =
    projectIds.length === 0
      ? 'All projects'
      : projectIds.length > 2
        ? `${projectIds.length} projects`
        : projectIds.map((id) => nameOf(id) ?? 'A project').join(', ')
  const tasks =
    taskFilters.length === 0
      ? 'All tasks'
      : taskFilters.map((f) => VIEW_TASK_FILTER_LABEL[f]).join(', ')
  return `${projects} · ${tasks}`
}

const BADGE_LABEL = {
  needs: 'Counts tasks that need you',
  all: 'Counts all tasks',
  prs: 'Counts pull requests to act on',
  triage: 'Counts tasks in triage'
} as const
const NOTIFY_LABEL = {
  needs: 'Notifies when a task needs you',
  all: 'Notifies everything',
  prs: 'Notifies pull requests',
  triage: 'Notifies new tasks in triage'
} as const

function ViewEntry({
  view,
  summary,
  open,
  onToggle,
  onClose,
  onDuplicated
}: {
  view: ViewDef
  summary: string
  open: boolean
  onToggle: () => void
  onClose: () => void
  onDuplicated: (copyId: string) => void
}): React.JSX.Element {
  const Icon = VIEW_ICON[view.icon]
  // Its signals, as the icons of Configure view: shown only when on.
  const signals = [
    view.badge !== 'off' && { icon: Hash, label: BADGE_LABEL[view.badge] },
    view.notify !== 'off' && { icon: Bell, label: NOTIFY_LABEL[view.notify] },
    view.phone && { icon: Smartphone, label: 'On the phone' }
  ].filter((s) => s !== false)
  return (
    <div data-testid="settings-view-row" data-view-id={view.id} data-open={open}>
      <button
        type="button"
        data-testid="settings-view-open"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-accent/50',
          open && 'bg-accent/30'
        )}
      >
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted-foreground">
          <Icon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span data-testid="settings-view-name" className="block truncate text-sm font-medium">
            {view.name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{summary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          {signals.map(({ icon: S, label }) => (
            <span key={label} title={label} aria-label={label}>
              <S className="size-3.5" />
            </span>
          ))}
        </span>
        <ChevronRight
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90'
          )}
        />
      </button>
      {open && (
        <div className="border-t border-border/70 px-4 py-4">
          <ViewSettingsForm view={view} onClose={onClose} onDuplicated={onDuplicated} />
        </div>
      )}
    </div>
  )
}
