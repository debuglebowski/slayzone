import { use, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { useDialogStore } from '@slayzone/dialogs'
import {
  VIEW_ICONS,
  VIEW_SHOWS,
  useTabStore,
  type ViewBadge,
  type ViewDef,
  type ViewNotify,
  type ViewSettingsPatch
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  toast
} from '@slayzone/ui'
import { ViewBoardContext } from './ViewContext'
import { useDeleteView } from './viewInjected'
import { VIEW_ICON, VIEW_SHOW_LABEL } from './viewIcons'

/**
 * Configure view (docs/plans/spaces-and-views.md, "Views"): a view's name and icon, its
 * project, which tasks it shows, its sidebar badge, notifications and whether the phone
 * lists it. Every change applies at once.
 */

/** Show a view and open its settings over it (the view's ⋯, its header, a new view). */
export function configureView(viewId: string): void {
  useTabStore.getState().openView(viewId)
  useDialogStore.getState().openConfigureView(viewId)
}

const BADGES: ReadonlyArray<readonly [ViewBadge, string]> = [
  ['asks', 'Questions'],
  ['all', 'All tasks'],
  ['off', 'Off']
]
const NOTIFIES: ReadonlyArray<readonly [ViewNotify, string]> = [
  ['asks', 'New questions'],
  ['all', 'Everything'],
  ['off', 'Off']
]
const PHONE: ReadonlyArray<readonly ['show' | 'hide', string]> = [
  ['show', 'Show'],
  ['hide', 'Hide']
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
      className="inline-flex flex-wrap rounded-md border border-border bg-input/30 p-0.5"
    >
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'rounded px-2 py-0.5 text-xs transition-colors',
            value === v
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

function Row({
  label,
  top,
  children
}: {
  label: string
  top?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className={cn('flex gap-4', top ? 'items-start' : 'items-center')}>
      <span className={cn('w-28 shrink-0 text-sm text-muted-foreground', top && 'pt-1')}>
        {label}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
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
        <ConfigureViewBody view={view} onClose={close} />
      </DialogContent>
    </Dialog>
  )
}

function ConfigureViewBody({
  view,
  onClose
}: {
  view: ViewDef
  onClose: () => void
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
  // A scope the board doesn't list (a hub still connecting): keep it pickable.
  const unknownScope = view.scope !== null && !projects.some((p) => p.id === view.scope)
  const scopeChips: { id: string | null; name: string; color?: string }[] = [
    { id: null, name: 'All projects' },
    ...projects.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    ...(unknownScope && view.scope ? [{ id: view.scope, name: 'This project' }] : [])
  ]
  return (
    <div className="space-y-4">
      <Row label="Name">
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
          className="h-8"
        />
      </Row>
      <Row label="Icon">
        <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1">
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
                onClick={() => update({ icon })}
                className={cn(
                  'inline-flex size-7 items-center justify-center rounded-md border transition-colors',
                  on
                    ? 'border-ring bg-accent text-foreground'
                    : 'border-transparent bg-input/30 text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="size-3.5" />
              </button>
            )
          })}
        </div>
      </Row>
      <Row label="Projects" top>
        <div
          role="radiogroup"
          aria-label="Projects"
          className="flex max-h-32 flex-wrap gap-1 overflow-y-auto"
        >
          {scopeChips.map((p) => {
            const on = view.scope === p.id
            return (
              <button
                key={p.id ?? 'all'}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid="view-config-scope"
                data-scope={p.id ?? 'all'}
                onClick={() => update({ scope: p.id })}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
                  on
                    ? 'border-ring bg-accent text-foreground'
                    : 'border-transparent bg-input/30 text-muted-foreground hover:text-foreground'
                )}
              >
                {p.color && (
                  <span
                    className="size-2 shrink-0 rounded-sm"
                    style={{ backgroundColor: p.color }}
                  />
                )}
                {on && !p.color && <Check className="size-3" />}
                {p.name}
              </button>
            )
          })}
        </div>
      </Row>
      <Row label="Show">
        <Seg
          label="Show"
          value={view.show}
          options={VIEW_SHOWS.map((s) => [s, VIEW_SHOW_LABEL[s]] as const)}
          onChange={(show) => update({ show })}
        />
      </Row>
      <Row label="Sidebar badge">
        <Seg
          label="Sidebar badge"
          value={view.badge}
          options={BADGES}
          onChange={(badge) => update({ badge })}
        />
      </Row>
      <Row label="Notify me">
        <Seg
          label="Notify me"
          value={view.notify}
          options={NOTIFIES}
          onChange={(notify) => update({ notify })}
        />
      </Row>
      <Row label="On the phone">
        <Seg
          label="On the phone"
          value={view.phone ? 'show' : 'hide'}
          options={PHONE}
          onChange={(v) => update({ phone: v === 'show' })}
        />
      </Row>
      <div className="flex items-center gap-2 border-t border-border pt-4">
        <Button
          size="sm"
          variant="outline"
          data-testid="view-config-duplicate"
          onClick={() => {
            const copy = useTabStore.getState().duplicateView(view.id)
            if (copy) configureView(copy)
          }}
        >
          Duplicate
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-testid="view-config-delete"
          className="text-destructive hover:text-destructive"
          onClick={() => setConfirmingDelete(true)}
        >
          Delete
        </Button>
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
        <span className="text-xs text-muted-foreground">Changes apply live</span>
        <Button size="sm" data-testid="view-config-done" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  )
}
