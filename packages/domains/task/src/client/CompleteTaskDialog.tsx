import { useState } from 'react'
import { ChevronDown, Circle, CornerDownLeft, Pin } from 'lucide-react'
import {
  useDialogStore,
  type CompletionRequest,
  type CompletionSubtaskRow
} from '@slayzone/dialogs'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  COMPLETE_PINNED_OPTIONS,
  type CompleteEnterAction,
  type CompletePinnedDefault,
  type CompleteSubtasksDefault
} from '@slayzone/task-contracts'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  cn,
  getColumnStatusStyle
} from '@slayzone/ui'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const SUBTASK_DEFAULTS: ReadonlyArray<readonly [CompleteSubtasksDefault, string]> = [
  ['ask', 'Ask'],
  ['task', 'Task only'],
  ['all', 'With all']
]
const ENTER_ACTIONS: ReadonlyArray<readonly [CompleteEnterAction, string]> = [
  ['with', 'With subtasks'],
  ['only', 'Task only']
]
type PinChoice = 'unpin' | 'keep'
const PIN_CHOICES: ReadonlyArray<readonly [PinChoice, string]> = [
  ['unpin', 'Unpin'],
  ['keep', 'Keep pinned']
]

/**
 * The Complete dialog (`confirmTaskCompletion`): complete a task, pick which of its
 * open subtasks to complete with it, and whether to unpin it. Its Settings set what
 * completing does next time. Mounted once by the app shell.
 */
export function CompleteTaskDialog() {
  const request = useDialogStore((s) => s.completionRequest)
  // The last question stays on screen while the dialog fades out.
  const [shown, setShown] = useState(request)
  if (request && request !== shown) setShown(request)

  return (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open) useDialogStore.getState().resolveCompletion({ kind: 'cancel' })
      }}
    >
      <AlertDialogContent className="gap-5 sm:max-w-[640px]" data-testid="complete-task-dialog">
        {shown && <CompleteTaskBody key={shown.id} request={shown} />}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function CompleteTaskBody({ request }: { request: CompletionRequest }) {
  const resolve = useDialogStore((s) => s.resolveCompletion)
  const selectable = request.subtasks.filter((r) => r.selectable)
  // "Task only" as the default starts with nothing picked; otherwise everything is.
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(request.defaultBehavior === 'task' ? [] : selectable.map((r) => r.id))
  )
  const [pin, setPin] = useState<PinChoice>(request.pinnedBehavior === 'keep' ? 'keep' : 'unpin')
  const [defaultBehavior, setDefaultBehavior] = useState(request.defaultBehavior)
  const [enterAction, setEnterAction] = useState(request.enterAction)
  const [pinnedBehavior, setPinnedBehavior] = useState(request.pinnedBehavior)

  const one = request.tasks.length === 1
  const title = one
    ? `Complete “${request.tasks[0].title}”?`
    : `Complete ${request.tasks.length} tasks?`
  const hasSubtasks = selectable.length > 0
  const pinnedCount = request.pinnedTaskIds.length
  const pickedIds = selectable.filter((r) => picked.has(r.id)).map((r) => r.id)
  const pickedCount = pickedIds.length
  const columnsOf = (rootId: string) => request.tasks.find((t) => t.id === rootId)?.columns

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const allPicked = pickedCount === selectable.length

  const unpin = pinnedCount > 0 && pin === 'unpin'
  const completeWith = () => resolve({ kind: 'complete', subtaskIds: pickedIds, unpin })
  const completeOnly = () => resolve({ kind: 'complete', subtaskIds: [], unpin })
  // Enter runs the main button; ⌥Enter the other action. None picked: only the task.
  const enterRuns: CompleteEnterAction = enterAction === 'with' && pickedCount > 0 ? 'with' : 'only'
  const run = (action: CompleteEnterAction) => (action === 'with' ? completeWith() : completeOnly())

  const withLabel = `Complete with ${plural(pickedCount, 'subtask', 'subtasks')}`
  const mainLabel = enterRuns === 'with' ? `Complete + ${pickedCount}` : 'Complete'

  return (
    <div
      className="contents"
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !hasSubtasks || !e.altKey) return
        e.preventDefault()
        if (enterRuns === 'with') completeOnly()
        else if (pickedCount > 0) completeWith()
      }}
    >
      <AlertDialogHeader className="min-w-0">
        <AlertDialogTitle className="truncate">{title}</AlertDialogTitle>
        {request.closesTab && (
          <AlertDialogDescription>
            {one ? 'Its tab closes.' : 'Their tabs close.'}
          </AlertDialogDescription>
        )}
        {(request.midReplyTaskIds?.length ?? 0) > 0 && (
          <AlertDialogDescription data-testid="complete-mid-reply">
            {one
              ? 'Its agent is replying right now: completing stops it.'
              : `${plural(request.midReplyTaskIds?.length ?? 0, 'agent is', 'agents are')} replying right now: completing stops ${request.midReplyTaskIds?.length === 1 ? 'it' : 'them'}.`}
          </AlertDialogDescription>
        )}
      </AlertDialogHeader>

      {hasSubtasks && (
        <div className="min-w-0 overflow-hidden rounded-lg border border-border">
          <div className="flex min-w-0 items-center gap-2 border-b border-border bg-surface-1 py-1.5 pr-1.5 pl-3 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">
              Open subtasks
              <span className="ml-2 font-normal text-muted-foreground">
                {pickedCount} of {selectable.length}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground"
              onClick={() =>
                setPicked(allPicked ? new Set() : new Set(selectable.map((r) => r.id)))
              }
              data-testid="complete-subtasks-all"
            >
              {allPicked ? 'Clear' : 'Select all'}
            </Button>
          </div>
          <ul className="max-h-72 overflow-y-auto py-1" data-testid="complete-subtasks-list">
            {request.tasks.map((t) => {
              const rows = request.subtasks.filter((r) => r.rootId === t.id)
              if (rows.length === 0) return null
              return (
                <li key={t.id}>
                  {!one && (
                    <div className="truncate px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                      {t.title}
                    </div>
                  )}
                  <ul>
                    {rows.map((row) => (
                      <SubtaskItem
                        key={row.id}
                        row={row}
                        columns={columnsOf(row.rootId)}
                        checked={picked.has(row.id)}
                        onChange={(on) => toggle(row.id, on)}
                      />
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {pinnedCount > 0 && (
        <div
          className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-warning/10 py-2.5 pr-2.5 pl-3"
          data-testid="complete-pinned"
        >
          <Pin className="size-4 shrink-0 text-warning-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">
              {one
                ? 'This task is pinned'
                : `${plural(pinnedCount, 'task is', 'tasks are')} pinned`}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              Pinned tasks stay in the sidebar, even when done.
            </div>
          </div>
          <SegmentedControl
            label="When completed"
            value={pin}
            options={PIN_CHOICES}
            onChange={setPin}
            testIdPrefix="complete-pin"
          />
        </div>
      )}

      <div className="flex min-w-0 items-center gap-2">
        {(hasSubtasks || pinnedCount > 0) && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 px-2 text-muted-foreground"
                data-testid="complete-settings"
              >
                Settings
                <ChevronDown className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" side="top" className="w-80 space-y-4 p-3.5">
              <SettingRow label="With open subtasks">
                <SegmentedControl
                  fill
                  label="With open subtasks"
                  value={defaultBehavior}
                  options={SUBTASK_DEFAULTS}
                  onChange={(v) => {
                    setDefaultBehavior(v)
                    request.setDefaultBehavior(v)
                  }}
                  testIdPrefix="complete-default"
                />
              </SettingRow>
              <SettingRow label="Enter completes">
                <SegmentedControl
                  fill
                  label="Enter completes"
                  value={enterAction}
                  options={ENTER_ACTIONS}
                  onChange={(v) => {
                    setEnterAction(v)
                    request.setEnterAction(v)
                  }}
                  testIdPrefix="complete-enter"
                />
              </SettingRow>
              <SettingRow label="When it's pinned">
                <SegmentedControl
                  fill
                  label="When it's pinned"
                  value={pinnedBehavior}
                  options={COMPLETE_PINNED_OPTIONS}
                  onChange={(v: CompletePinnedDefault) => {
                    setPinnedBehavior(v)
                    request.setPinnedBehavior(v)
                  }}
                  testIdPrefix="complete-pinned-default"
                />
              </SettingRow>
            </PopoverContent>
          </Popover>
        )}
        <span className="flex-1" />
        <Button variant="ghost" onClick={() => resolve({ kind: 'cancel' })}>
          Cancel
        </Button>
        {hasSubtasks ? (
          <div className="flex shrink-0">
            <Button
              autoFocus
              className="rounded-r-none"
              onClick={() => run(enterRuns)}
              aria-label={enterRuns === 'with' ? withLabel : 'Complete the task only'}
              data-testid="complete-task-main"
            >
              {mainLabel}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  className="rounded-l-none border-l border-primary-foreground/15 px-2"
                  aria-label="More ways to complete"
                  data-testid="complete-task-menu"
                >
                  <ChevronDown className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem
                  disabled={pickedCount === 0}
                  onSelect={completeWith}
                  data-testid="complete-with-subtasks"
                >
                  {withLabel}
                  <DropdownMenuShortcut>{enterKey(enterRuns === 'with')}</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={completeOnly} data-testid="complete-task-only">
                  Complete the task only
                  <DropdownMenuShortcut>{enterKey(enterRuns === 'only')}</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : (
          <Button autoFocus onClick={completeOnly} data-testid="complete-task-main">
            Complete
          </Button>
        )}
      </div>
    </div>
  )
}

function SettingRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-sm">{label}</div>
      {children}
    </div>
  )
}

/** The key an action runs on: ↵ for the main one, ⌥↵ for the other. */
function enterKey(isMain: boolean) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {!isMain && '⌥'}
      <CornerDownLeft className="size-3" />
    </span>
  )
}

function SubtaskItem({
  row,
  columns,
  checked,
  onChange
}: {
  row: CompletionSubtaskRow
  columns: ColumnConfig[] | null | undefined
  checked: boolean
  onChange: (on: boolean) => void
}) {
  const style = getColumnStatusStyle(row.status, columns)
  const StatusIcon = style?.icon ?? Circle
  const indent = { paddingLeft: `${12 + (row.depth - 1) * 22}px` }
  const icon = (
    <span title={style?.label ?? row.status} className="flex shrink-0">
      <StatusIcon className={cn('size-3.5', style?.iconClass)} />
    </span>
  )
  if (!row.selectable)
    return (
      <li className="flex items-center gap-2.5 py-1.5 pr-3 text-sm" style={indent}>
        <span className="size-4 shrink-0" />
        {icon}
        <span className="min-w-0 flex-1 truncate text-muted-foreground line-through">
          {row.title}
        </span>
      </li>
    )
  return (
    <li>
      <label
        className={cn(
          'flex cursor-pointer items-center gap-2.5 py-1.5 pr-3 text-sm hover:bg-accent',
          !checked && 'text-muted-foreground'
        )}
        style={indent}
        data-testid={`complete-subtask-${row.id}`}
      >
        <Checkbox checked={checked} onCheckedChange={(on) => onChange(on === true)} />
        {icon}
        <span className="min-w-0 flex-1 truncate">{row.title}</span>
      </label>
    </li>
  )
}
