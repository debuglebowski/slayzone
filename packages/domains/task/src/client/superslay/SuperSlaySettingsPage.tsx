import { use, type ReactNode } from 'react'
import { ChevronDown, Info, MessageCircleQuestion } from 'lucide-react'
import {
  SUPERSLAY_ADVANCES,
  SUPERSLAY_ORDERS,
  SUPERSLAY_REASONS,
  SUPERSLAY_SESSION_LENGTHS,
  SUPERSLAY_WHEN_UP,
  withProjectToggled,
  type SuperSlayReason
} from '@slayzone/tabs-state'
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  cn,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  TerminalProgressDot,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { SuperSlayBoardContext, useSuperSlayData, type SuperSlayBoard } from './useSuperSlayData'
import { useSuperSlaySettings } from './useSuperSlaySettings'

const NO_BOARD: SuperSlayBoard = { tasks: [], projects: [] }

const lengthLabel = (minutes: number): string => (minutes ? `${minutes} min` : 'No limit')

/**
 * Settings › SuperSlay (Workflow): which waiting tasks SuperSlay takes you through, how it
 * moves between them and how long a session runs. Laid out like Settings › Appearance:
 * cards, a label column with an ⓘ for the why, live counts of the tasks waiting now.
 */
export function SuperSlaySettingsPage(): React.JSX.Element {
  const board = use(SuperSlayBoardContext)
  const { settings, update } = useSuperSlaySettings()
  const data = useSuperSlayData(board ?? NO_BOARD, settings)
  const projects = [...(board?.projects ?? [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  )
  const allIds = projects.map((p) => p.id)
  const chosen = settings.projectIds
  const isChosen = (id: string): boolean => !chosen || chosen.includes(id)
  const waitingIn = (projectId: string): number =>
    data.waiting.filter((w) => w.task.project_id === projectId).length
  const waitingFor = (reason: SuperSlayReason): number =>
    data.waiting.filter((w) => w.reason === reason).length

  return (
    <div className="space-y-6" data-testid="superslay-settings-page">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">SuperSlay</h3>
        <p className="max-w-[80%] text-sm text-muted-foreground" style={{ textWrap: 'balance' }}>
          Which waiting tasks SuperSlay takes you through, and how it moves between them.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Tasks</CardTitle>
          {board && (
            <CardAction>
              <span
                className="text-xs whitespace-nowrap text-muted-foreground"
                data-testid="superslay-settings-count"
              >
                <b className="font-medium tabular-nums text-foreground">{data.queue.length}</b> of{' '}
                {data.waiting.length} waiting tasks
              </span>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <Line label="Projects" tip="Only waiting tasks in these projects">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid="superslay-settings-projects"
                  className="flex h-9 w-64 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex items-center">
                      {projects
                        .filter((p) => isChosen(p.id))
                        .slice(0, 5)
                        .map((p, i) => (
                          <span
                            key={p.id}
                            className="block size-2.5 shrink-0 rounded-full bg-muted-foreground ring-2 ring-card"
                            // A project's own colour is user data, not a theme colour.
                            style={{ backgroundColor: p.color, marginLeft: i ? -3 : 0 }}
                          />
                        ))}
                    </span>
                    <span className="truncate">
                      {!chosen
                        ? 'All projects'
                        : chosen.length
                          ? `${chosen.length} of ${projects.length} projects`
                          : 'No projects'}
                    </span>
                  </span>
                  <ChevronDown className="size-4 opacity-50" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {projects.map((p) => (
                  <DropdownMenuCheckboxItem
                    key={p.id}
                    checked={isChosen(p.id)}
                    // Stays open: pick several.
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={() =>
                      update({ projectIds: withProjectToggled(chosen, p.id, allIds) })
                    }
                    data-testid={`superslay-settings-project-${p.id}`}
                  >
                    <span
                      className="size-2.5 shrink-0 rounded-full bg-muted-foreground"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {waitingIn(p.id) > 0 && (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {waitingIn(p.id)}
                      </span>
                    )}
                  </DropdownMenuCheckboxItem>
                ))}
                {projects.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuCheckboxItem
                  checked={!chosen}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={() => update({ projectIds: chosen ? null : [] })}
                >
                  All projects
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </Line>
          <Line
            label="Waiting because"
            tip="Why the task waits on you. A task counts once: under the first reason that fits, top to bottom."
            alignTop
          >
            <div
              className="max-w-sm divide-y divide-border overflow-hidden rounded-md border border-border"
              data-testid="superslay-settings-reasons"
            >
              {SUPERSLAY_REASONS.map((r) => (
                <ReasonRow
                  key={r.key}
                  reason={r}
                  on={settings.reasons.includes(r.key)}
                  count={waitingFor(r.key)}
                  onToggle={(on) =>
                    update((s) => ({
                      reasons: SUPERSLAY_REASONS.map((x) => x.key).filter((k) =>
                        k === r.key ? on : s.reasons.includes(k)
                      )
                    }))
                  }
                />
              ))}
            </div>
          </Line>
          <Line
            label="Skip orchestrated tasks"
            tip="Tasks another task controls. Their questions go to it first."
          >
            <Switch
              checked={settings.skipControlled}
              onCheckedChange={(on) => update({ skipControlled: on })}
              data-testid="superslay-settings-skip-controlled"
            />
          </Line>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Moving on</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Line label="Order" tip="Which waiting task comes first">
            <Choice
              value={settings.order}
              options={SUPERSLAY_ORDERS}
              onChange={(order) => update({ order })}
              testId="superslay-settings-order"
            />
          </Line>
          <Line label="After you reply" tip="When SuperSlay moves on to the next task">
            <Choice
              value={settings.advance}
              options={SUPERSLAY_ADVANCES}
              onChange={(advance) => update({ advance })}
              testId="superslay-settings-advance"
            />
          </Line>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Session</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Line label="Length" tip="A session counts down from this. No limit: no countdown.">
            <Choice
              value={String(settings.sessionMinutes)}
              options={SUPERSLAY_SESSION_LENGTHS.map((m) => ({
                key: String(m),
                label: lengthLabel(m)
              }))}
              onChange={(m) => update({ sessionMinutes: Number(m) })}
              testId="superslay-settings-length"
            />
          </Line>
          <Line label="When time is up" tip="Ask to keep going, or end the session">
            <Choice
              value={settings.whenUp}
              options={SUPERSLAY_WHEN_UP}
              onChange={(whenUp) => update({ whenUp })}
              testId="superslay-settings-when-up"
            />
          </Line>
        </CardContent>
      </Card>
    </div>
  )
}

/** A setting's row: its label with an ⓘ for the why, then its control. */
function Line({
  label,
  tip,
  alignTop = false,
  children
}: {
  label: string
  tip: string
  /** The label sits at the top of a tall control (a list), not beside its middle. */
  alignTop?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'grid grid-cols-[220px_minmax(0,1fr)] gap-4',
        alignTop ? 'items-start' : 'items-center'
      )}
    >
      <span className={cn('flex items-center gap-1.5 text-sm', alignTop && 'pt-2.5')}>
        {label}
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="size-3 shrink-0 cursor-default text-muted-foreground/50 hover:text-muted-foreground" />
          </TooltipTrigger>
          <TooltipContent side="top" className="text-xs leading-relaxed">
            {tip}
          </TooltipContent>
        </Tooltip>
      </span>
      {children}
    </div>
  )
}

/** The mark a task carries elsewhere in the app (tab, sidebar) when it waits for `reason`. */
function ReasonMark({ reason }: { reason: SuperSlayReason }): React.JSX.Element {
  if (reason === 'asks') return <MessageCircleQuestion className="size-3.5 text-warning" />
  return (
    <TerminalProgressDot
      state={reason === 'finished' ? undefined : reason}
      needsAttention={reason === 'finished'}
      noTooltip
      size={10}
    />
  )
}

/** One reason a task waits on you: tick it to take those tasks, with how many wait now. */
function ReasonRow({
  reason,
  on,
  count,
  onToggle
}: {
  reason: { key: SuperSlayReason; label: string; hint: string }
  on: boolean
  count: number
  onToggle: (on: boolean) => void
}): React.JSX.Element {
  const id = `superslay-reason-${reason.key}`
  return (
    <label
      htmlFor={id}
      className="flex h-9 cursor-pointer items-center gap-3 px-3 transition-colors hover:bg-accent/50"
    >
      <Checkbox
        id={id}
        checked={on}
        onCheckedChange={(v) => onToggle(v === true)}
        data-testid={`superslay-settings-reason-${reason.key}`}
      />
      <span className={cn('flex w-4 shrink-0 justify-center', !on && 'opacity-40')}>
        <ReasonMark reason={reason.key} />
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={cn('min-w-0 flex-1 truncate text-sm', !on && 'text-muted-foreground')}>
            {reason.label}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">
          {reason.hint}
        </TooltipContent>
      </Tooltip>
      <span
        className={cn(
          'shrink-0 text-xs tabular-nums',
          on && count > 0 ? 'text-foreground' : 'text-muted-foreground'
        )}
        data-testid={`superslay-settings-reason-${reason.key}-count`}
      >
        {count}
      </span>
    </label>
  )
}

function Choice<K extends string>({
  value,
  options,
  onChange,
  testId
}: {
  value: K
  options: ReadonlyArray<{ key: K; label: string }>
  onChange: (value: K) => void
  testId: string
}): React.JSX.Element {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as K)}>
      <SelectTrigger className="w-56" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="bottom" className="max-h-none">
        {options.map((o) => (
          <SelectItem key={o.key} value={o.key}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
