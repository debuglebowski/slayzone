import { use, useState, type ReactNode } from 'react'
import {
  Bell,
  Check,
  ChevronDown,
  Copy,
  Filter,
  Folder,
  Hash,
  MoreHorizontal,
  Smartphone,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { useDialogStore } from '@slayzone/dialogs'
import {
  VIEW_ICONS,
  VIEW_TASK_FILTERS,
  useTabStore,
  type ViewBadge,
  type ViewDef,
  type ViewNotify,
  type ViewSettingsPatch,
  type ViewTaskFilter
} from '@slayzone/tabs-state'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  cn,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  toast
} from '@slayzone/ui'
import { ViewBoardContext } from './ViewContext'
import { useDeleteView } from './viewInjected'
import {
  VIEW_ICON,
  VIEW_TASK_FILTER_HINT,
  VIEW_TASK_FILTER_ICON,
  VIEW_TASK_FILTER_LABEL
} from './viewIcons'

/**
 * Configure view (docs/plans/spaces-and-views.md, "Views"): a view's name and icon, then
 * what it shows (its projects, which tasks) and its signals (sidebar badge, notifications,
 * whether the phone lists it). Every change applies at once; Duplicate and Delete sit in ⋯.
 */

/** Show a view and open its settings over it (the view's ⋯, its header, a new view). */
export function configureView(viewId: string): void {
  useTabStore.getState().openView(viewId)
  useDialogStore.getState().openConfigureView(viewId)
}

const BADGES: ReadonlyArray<readonly [ViewBadge, string]> = [
  ['asks', 'Questions'],
  ['all', 'All tasks'],
  ['prs', 'Pull requests'],
  ['triage', 'Triage'],
  ['off', 'Off']
]
const NOTIFIES: ReadonlyArray<readonly [ViewNotify, string]> = [
  ['asks', 'New questions'],
  ['all', 'Everything'],
  ['prs', 'Pull requests'],
  ['triage', 'Triage'],
  ['off', 'Off']
]

/** A segmented control: one radio button per option. */
function Seg<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex shrink-0 rounded-lg bg-input/30 p-0.5"
    >
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs transition-colors',
            value === v
              ? 'bg-accent text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

/** A titled group of settings, framed. */
function Group({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
      </h3>
      <div className="divide-y divide-border/70 rounded-lg border border-border bg-surface-0/30 px-3">
        {children}
      </div>
    </section>
  )
}

/** One setting: its icon, what it is and does, and its control on the right. */
function Setting({
  icon: Icon,
  label,
  hint,
  children
}: {
  icon: LucideIcon
  label: string
  hint: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted-foreground">
        <Icon className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{label}</div>
        <div className="truncate text-xs text-muted-foreground">{hint}</div>
      </div>
      {children}
    </div>
  )
}

/** The view's icon; a click opens the icons to pick from. */
function IconPicker({
  view,
  onPick
}: {
  view: ViewDef
  onPick: (icon: ViewDef['icon']) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const Current = VIEW_ICON[view.icon]
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Icon"
          data-testid="view-config-icon"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-input bg-surface-2 text-foreground transition-colors hover:bg-accent data-[state=open]:border-ring"
        >
          <Current className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1.5">
        <div role="radiogroup" aria-label="Icon" className="grid grid-cols-4 gap-1">
          {VIEW_ICONS.map((icon) => {
            const Icon = VIEW_ICON[icon]
            const on = view.icon === icon
            return (
              <button
                key={icon}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={icon}
                onClick={() => {
                  onPick(icon)
                  setOpen(false)
                }}
                className={cn(
                  'inline-flex size-8 items-center justify-center rounded-md transition-colors',
                  on
                    ? 'bg-accent text-foreground ring-1 ring-ring'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                )}
              >
                <Icon className="size-4" />
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface PickOption {
  id: string
  name: string
  color?: string
  icon?: LucideIcon
}

/** An option's mark: its project colour or its icon (a blank of the same width if none). */
function PickMark({ option }: { option: PickOption | undefined }): React.JSX.Element {
  if (option?.icon) return <option.icon className="size-3.5 shrink-0" />
  return option?.color ? (
    <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: option.color }} />
  ) : (
    <span className="size-2 shrink-0" />
  )
}

/**
 * Any number of a list, or none for all of it: a dropdown of checkable rows that stays
 * open while you tick, its first row ("All …") clearing the picks.
 */
function MultiPicker({
  label,
  allLabel,
  countLabel,
  options,
  value,
  onChange,
  search,
  testId,
  itemTestId
}: {
  label: string
  allLabel: string
  countLabel: (n: number) => string
  options: PickOption[]
  value: readonly string[]
  onChange: (next: string[]) => void
  /** A search field, for a list that can be long. */
  search?: string
  testId: string
  itemTestId: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const picked = options.filter((o) => value.includes(o.id))
  const summary =
    picked.length === 0
      ? allLabel
      : picked.length <= 2
        ? picked.map((o) => o.name).join(', ')
        : countLabel(picked.length)
  const toggle = (id: string): void => {
    const next = new Set(value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(options.filter((o) => next.has(o.id)).map((o) => o.id))
  }
  const row = (
    key: string,
    on: boolean,
    onSelect: () => void,
    content: ReactNode,
    keywords?: string[]
  ): React.JSX.Element => (
    <CommandItem
      key={key}
      value={key}
      keywords={keywords}
      data-testid={itemTestId}
      data-pick={key}
      data-checked={on}
      onSelect={onSelect}
    >
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-sm border',
          on ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
        )}
      >
        {on && <Check className="size-3" />}
      </span>
      {content}
    </CommandItem>
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          data-testid={testId}
          aria-label={label}
          className="w-48 shrink-0 justify-between gap-2 font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            {picked.length === 1 && <PickMark option={picked[0]} />}
            <span className="truncate">{summary}</span>
          </span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-0">
        <Command label={label}>
          {search && <CommandInput placeholder={search} className="h-9 py-0 text-sm" />}
          {/* Up to 80vh, never past the screen edge (less the search field above it). */}
          <CommandList className="max-h-[min(80vh,calc(var(--radix-popover-content-available-height)-3rem))] p-1">
            <CommandEmpty>Nothing matches.</CommandEmpty>
            {row('all', value.length === 0, () => onChange([]), allLabel, [allLabel])}
            {options.map((o) =>
              row(
                o.id,
                value.includes(o.id),
                () => toggle(o.id),
                <>
                  <PickMark option={o} />
                  <span className="flex-1 truncate">{o.name}</span>
                </>,
                [o.name]
              )
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

const TASK_FILTER_OPTIONS: PickOption[] = VIEW_TASK_FILTERS.map((f) => ({
  id: f,
  name: VIEW_TASK_FILTER_LABEL[f],
  icon: VIEW_TASK_FILTER_ICON[f]
}))

/** What the Tasks setting lets through, in a line. */
function taskFiltersHint(filters: readonly ViewTaskFilter[]): string {
  if (filters.length === 0) return 'Every task'
  if (filters.length === 1) return VIEW_TASK_FILTER_HINT[filters[0]]
  return 'Tasks that match any of them'
}

export function ConfigureViewDialog({ view }: { view: ViewDef }): React.JSX.Element {
  const open = useDialogStore((s) => s.configuringViewId === view.id)
  const close = (): void => useDialogStore.getState().closeConfigureView()
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-w-xl" data-testid="view-config">
        <DialogHeader>
          <DialogTitle>Configure view</DialogTitle>
          <DialogDescription className="sr-only">
            The view&apos;s name, icon, projects, what it shows, its badge and notifications.
          </DialogDescription>
        </DialogHeader>
        <ViewSettingsForm view={view} onClose={close} />
      </DialogContent>
    </Dialog>
  )
}

/**
 * A view's settings, each applied at once: the Configure view dialog's body, and a view's
 * row opened in Settings › Views. Done (and Enter in the name) calls `onClose`, as does
 * deleting it; a copy made with Duplicate goes to `onDuplicated` (by default: shown, its
 * settings open over it).
 */
export function ViewSettingsForm({
  view,
  onClose,
  onDuplicated = configureView
}: {
  view: ViewDef
  onClose: () => void
  onDuplicated?: (copyId: string) => void
}): React.JSX.Element {
  const board = use(ViewBoardContext)
  const [name, setName] = useState(view.name)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const deleteView = useDeleteView()
  const update = (patch: ViewSettingsPatch): void =>
    useTabStore.getState().updateView(view.id, patch)
  const projects = [...(board?.projects ?? [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  )
  // Projects the board doesn't list (a hub still connecting): keep them pickable.
  const projectOptions: PickOption[] = [
    ...projects.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    ...view.projectIds
      .filter((id) => !projects.some((p) => p.id === id))
      .map((id) => ({ id, name: 'This project' }))
  ]
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <IconPicker view={view} onPick={(icon) => update({ icon })} />
        <Input
          data-testid="view-config-name"
          aria-label="View name"
          value={name}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setName(e.target.value)
            update({ name: e.target.value })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              onClose()
            }
          }}
          className="h-9"
        />
      </div>
      <Group title="What it shows">
        <Setting icon={Folder} label="Projects" hint="Every panel in the view">
          <MultiPicker
            label="Projects"
            allLabel="All projects"
            countLabel={(n) => `${n} projects`}
            options={projectOptions}
            value={view.projectIds}
            onChange={(projectIds) => update({ projectIds })}
            search="Find a project…"
            testId="view-config-projects"
            itemTestId="view-config-project"
          />
        </Setting>
        <Setting icon={Filter} label="Tasks" hint={taskFiltersHint(view.taskFilters)}>
          <MultiPicker
            label="Tasks"
            allLabel="All tasks"
            countLabel={(n) => `${n} filters`}
            options={TASK_FILTER_OPTIONS}
            value={view.taskFilters}
            onChange={(ids) => update({ taskFilters: ids as ViewTaskFilter[] })}
            testId="view-config-tasks"
            itemTestId="view-config-task-filter"
          />
        </Setting>
      </Group>
      <Group title="Signals">
        <Setting icon={Hash} label="Sidebar badge" hint="What the count beside it counts">
          <Seg
            label="Sidebar badge"
            value={view.badge}
            options={BADGES}
            onChange={(badge) => update({ badge })}
          />
        </Setting>
        <Setting icon={Bell} label="Notify me" hint="Desktop notifications">
          <Seg
            label="Notify me"
            value={view.notify}
            options={NOTIFIES}
            onChange={(notify) => update({ notify })}
          />
        </Setting>
        <Setting icon={Smartphone} label="On the phone" hint="Listed in the mobile app">
          <Switch
            aria-label="On the phone"
            checked={view.phone}
            onCheckedChange={(phone) => update({ phone })}
          />
        </Setting>
      </Group>
      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label="More"
              data-testid="view-config-more"
              className="size-8 text-muted-foreground"
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="min-w-44">
            <DropdownMenuItem
              data-testid="view-config-duplicate"
              onSelect={() => {
                const copy = useTabStore.getState().duplicateView(view.id)
                if (copy) onDuplicated(copy)
              }}
            >
              <Copy className="size-4" />
              Duplicate view
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              data-testid="view-config-delete"
              onSelect={() => setConfirmingDelete(true)}
            >
              <Trash2 className="size-4" />
              Delete view…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {view.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                The view's artifacts are deleted for good.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                data-testid="view-delete-confirm"
                onClick={() => {
                  // A view owns artifacts on the hub: they go first, for good; the view
                  // stays if that fails.
                  deleteView(view.id)
                    .then(onClose)
                    .catch((err: unknown) =>
                      toast.error("Couldn't delete the view", {
                        description: err instanceof Error ? err.message : String(err)
                      })
                    )
                }}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <span className="flex-1" />
        <Button size="sm" data-testid="view-config-done" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  )
}
