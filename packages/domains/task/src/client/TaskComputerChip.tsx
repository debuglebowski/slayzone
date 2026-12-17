import { useQuery } from '@slayzone/transport/client/pane-queries'
import { Fragment } from 'react'
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  FolderOpen,
  Laptop,
  Loader2,
  Server
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  cn,
  useShortcutDisplay
} from '@slayzone/ui'
import { runsOnLabel } from '@slayzone/computers/labels'
import { useTRPC } from './trpc'
import { MOVE_STEP_TEXT, useTaskComputerControls, type ComputerListItem } from './ComputerCard'

const SECTION_LABEL =
  'pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/60'

interface TaskComputerChipProps {
  taskId: string
  projectId: string
  /** The task's own binding — null = inherit the project default. */
  taskComputerId: string | null
  /** The project's default computer — null = local. */
  projectDefaultComputerId: string | null
  /** Controlled open state, so the task's ⌘⇧M shortcut can open it. */
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Whether the title row shows the computer chip: only with more than one computer
 * (with none everything runs locally, with one there is nothing to switch to). The
 * page reads it too, to place the dot that sets the chip apart.
 */
export function useShowsComputerChip(): boolean {
  const trpc = useTRPC()
  return (useQuery(trpc.computers.list.queryOptions()).data?.length ?? 0) > 1
}

/**
 * Title-row chip showing which computer the task runs on, with a menu to switch it.
 * Picking a computer switches at once when nothing has to travel; a move that copies
 * files, or a switch something blocks, opens the same preview/confirm dialog as
 * Settings → Computer, so a move that copies files is never started by one click. Renders nothing unless more
 * than one computer exists: with none everything runs locally, and with one there is
 * nothing to switch to.
 */
export function TaskComputerChip(props: TaskComputerChipProps): React.JSX.Element | null {
  const trpc = useTRPC()
  const computers = useQuery(trpc.computers.list.queryOptions()).data ?? []
  if (computers.length <= 1) return null
  return <TaskComputerChipControls key={props.taskId} {...props} computers={computers} />
}

function TaskComputerChipControls({
  open,
  onOpenChange,
  ...props
}: TaskComputerChipProps & { computers: ComputerListItem[] }): React.JSX.Element {
  const shortcut = useShortcutDisplay('task-computer')
  const {
    effectiveId,
    nameFor,
    options,
    inheritValue,
    moving,
    move,
    openDialog,
    pick,
    switchingTo,
    dialog
  } = useTaskComputerControls(props)
  const current = props.taskComputerId ?? inheritValue
  const Icon = effectiveId == null ? Laptop : Server
  const switching = switchingTo !== undefined
  const busy = moving || switching
  const label =
    moving && move
      ? `Moving to ${nameFor(move.destinationComputerId)}`
      : switching
        ? `Switching to ${nameFor(switchingTo ?? props.projectDefaultComputerId)}`
        : nameFor(effectiveId)

  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Computer: ${label}`}
            title={
              moving && move
                ? `${label} · ${MOVE_STEP_TEXT[move.step]}`
                : `${runsOnLabel(nameFor(effectiveId))}${shortcut ? ` (${shortcut})` : ''}`
            }
            className={cn(
              'inline-flex h-7 max-w-48 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface-1 px-2 text-xs text-foreground transition-colors hover:bg-accent data-[state=open]:bg-accent window-no-drag'
            )}
          >
            {busy ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{label}</span>
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-[260px]">
          <DropdownMenuLabel className={SECTION_LABEL}>Project default</DropdownMenuLabel>
          {options.map((option, index) => {
            const inherit = option.value === inheritValue
            const name = inherit ? nameFor(props.projectDefaultComputerId) : option.label
            const mark = 'mark' in option ? option.mark : undefined
            return (
              <Fragment key={option.value}>
                {/* The inherit choice stands apart: it follows the project, the rest pin a computer. */}
                {index === 1 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className={SECTION_LABEL}>Computers</DropdownMenuLabel>
                  </>
                )}
                <DropdownMenuItem
                  // The inherit row shows only the default's name; say what it is to a screen reader.
                  aria-label={inherit ? option.label : undefined}
                  disabled={busy || ('disabled' in option && option.disabled)}
                  onSelect={() => {
                    if (option.value === current) return
                    void pick(inherit ? null : option.value)
                  }}
                >
                  {inherit ? <FolderOpen className="size-4" /> : <Server className="size-4" />}
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate">{name}</span>
                    {mark && <span className="shrink-0 text-xs text-muted-foreground">{mark}</span>}
                  </span>
                  {option.value === current && <Check className="size-4 col-start-3" />}
                </DropdownMenuItem>
              </Fragment>
            )
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={busy} onSelect={() => openDialog()}>
            <ArrowRightLeft className="size-4" />
            <span>Change computer…</span>
            {shortcut && <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* `w-0 min-w-full`: the hint wraps to the menu's width instead of setting it. */}
          <p className="col-span-full w-0 min-w-full px-2 pb-1 pt-0.5 text-[11px] leading-snug text-muted-foreground">
            New agents and terminals start there. A task with work in progress asks before its files
            are copied.
          </p>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  )
}
