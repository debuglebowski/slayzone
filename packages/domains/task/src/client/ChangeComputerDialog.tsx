import { useId, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Bot,
  Check,
  FolderOpen,
  GitBranch,
  History,
  Loader2,
  Monitor,
  Play,
  Square
} from 'lucide-react'
import type {
  ComputerMoveAgent,
  ComputerMoveDestination,
  ComputerMovePreview
} from '@slayzone/task-contracts'
import { WorkspaceDirPicker } from '@slayzone/file-editor/client/WorkspaceDirPicker'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@slayzone/ui'

/**
 * Choose where a task runs. Picking a computer asks the hub what that takes: a
 * plain switch when nothing has to travel, else a move (files, agent history) —
 * and, when the destination is not set up for the project, the fix in place.
 *
 * Laid out as a route: the current computer → the destination (the picker), then
 * what the move does step by step, and how each agent comes along.
 */
export function ChangeComputerDialog(props: {
  open: boolean
  options: Array<{ value: string; label: string; disabled?: boolean; mark?: string }>
  /** The chosen option's value. */
  choice: string
  onChoose(value: string): void
  /** The computer the choice resolves to. */
  choiceName: string
  sourceName: string
  /** The choice is the task's binding already: nothing to do. */
  isCurrent: boolean
  checking: boolean
  preview: ComputerMovePreview | null
  allowFresh: boolean
  onAllowFresh(value: boolean): void
  pending: boolean
  error: string | null
  onClose(): void
  onConfirm(): void
  /** The task's project: the folder chosen here is recorded for it. */
  projectId: string
  /** Set up the destination: a step is running. */
  preparing: boolean
  onChooseFolder(path: string): void
  onClone(): void
}) {
  const { preview } = props
  const selectId = useId()
  const migrate = preview?.requiresMigration === true
  const fresh = migrate ? (preview?.agents.filter((a) => !a.canResume) ?? []) : []
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !props.pending) props.onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change computer</DialogTitle>
          <DialogDescription>
            {migrate
              ? 'Stays in its project · subtasks keep their computer'
              : 'Choose where this task runs.'}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4 text-sm">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-2">
            <ComputerTile name={props.sourceName} meta="Current" />
            <div className="flex items-center text-muted-foreground">
              <ArrowRight className="size-4" aria-hidden />
            </div>
            <div className="min-w-0">
              <label htmlFor={selectId} className="sr-only">
                Computer
              </label>
              <Select
                value={props.choice}
                onValueChange={props.onChoose}
                disabled={props.pending || props.preparing}
              >
                <SelectTrigger
                  id={selectId}
                  className={
                    props.isCurrent
                      ? 'h-auto! w-full gap-2.5 rounded-lg py-2.5 pl-2.5 text-left'
                      : 'h-auto! w-full gap-2.5 rounded-lg border-ring py-2.5 pl-2.5 text-left ring-[3px] ring-ring/20'
                  }
                >
                  <TileIcon active={!props.isCurrent} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold">
                      {props.isCurrent ? (
                        <SelectValue>
                          <span className="font-normal text-muted-foreground">
                            Choose a computer
                          </span>
                        </SelectValue>
                      ) : (
                        <SelectValue />
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">Destination</span>
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {props.options.map((option) => (
                    <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
                      {option.label}
                      {option.mark && (
                        <span className="text-muted-foreground ml-1.5 text-xs">{option.mark}</span>
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {props.checking && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Checking {props.choiceName}…
            </p>
          )}
          {preview?.blockers.map((blocker) => (
            <p key={blocker} className="flex items-start gap-2 text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {blocker}
            </p>
          ))}
          {preview?.destination && (
            <DestinationSetup
              destination={preview.destination}
              computerId={preview.destinationComputerId}
              computerName={props.choiceName}
              projectId={props.projectId}
              preparing={props.preparing}
              onChooseFolder={props.onChooseFolder}
              onClone={props.onClone}
            />
          )}
          {migrate && preview && (
            <>
              <MoveSteps
                hasFiles={preview.hasFiles}
                sourceName={props.sourceName}
                destinationName={props.choiceName}
              />
              {preview.agents.length > 0 && <MoveAgents agents={preview.agents} />}
              {fresh.length > 0 && (
                <label
                  className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/10 p-3"
                  htmlFor="computer-move-fresh-sessions"
                >
                  <Checkbox
                    id="computer-move-fresh-sessions"
                    className="mt-0.5"
                    checked={props.allowFresh}
                    onCheckedChange={(value) => props.onAllowFresh(value === true)}
                  />
                  <span>
                    Start unsupported agent sessions fresh on {props.choiceName}
                    <span className="block text-xs text-muted-foreground">
                      Their original history stays on {props.sourceName}.
                    </span>
                  </span>
                </label>
              )}
            </>
          )}
          {props.error && (
            <p role="alert" className="text-destructive">
              {props.error}
            </p>
          )}
        </div>
        <DialogFooter className="border-t border-border pt-4">
          <Button variant="outline" onClick={props.onClose} disabled={props.pending}>
            Cancel
          </Button>
          <Button
            onClick={props.onConfirm}
            disabled={
              props.isCurrent ||
              props.checking ||
              props.pending ||
              props.preparing ||
              !preview?.ready ||
              (fresh.length > 0 && !props.allowFresh)
            }
          >
            {props.pending
              ? migrate
                ? 'Starting move…'
                : 'Switching…'
              : `${migrate ? 'Move' : 'Switch'} to ${props.choiceName}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TileIcon({ active }: { active?: boolean }) {
  return (
    <span
      className={
        active
          ? 'flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-foreground'
          : 'flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground'
      }
    >
      <Monitor className="size-4 text-current" aria-hidden />
    </span>
  )
}

/** A computer on the route: the one the task runs on now. */
function ComputerTile({ name, meta }: { name: string; meta: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface-1 p-2.5">
      <TileIcon />
      <div className="min-w-0">
        <p className="truncate font-semibold">{name}</p>
        <p className="text-xs text-muted-foreground">{meta}</p>
      </div>
    </div>
  )
}

function Section(props: { title: string; children(labelId: string): ReactNode }) {
  const labelId = useId()
  return (
    <div className="space-y-2">
      <p
        id={labelId}
        className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
      >
        {props.title}
      </p>
      {props.children(labelId)}
    </div>
  )
}

function StepIcon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`flex size-6 shrink-0 items-center justify-center rounded-md bg-muted ${className ?? 'text-muted-foreground'}`}
    >
      {children}
    </span>
  )
}

/** What a move does, in the order it happens. */
function MoveSteps(props: { hasFiles: boolean; sourceName: string; destinationName: string }) {
  return (
    <Section title="What happens">
      {(labelId) => (
        <ul aria-labelledby={labelId} className="space-y-2">
          <li className="flex items-center gap-2.5">
            <StepIcon className="text-destructive">
              <Square className="size-3" aria-hidden />
            </StepIcon>
            <span>
              Agents, terminals and processes stop
              <span className="text-muted-foreground">
                {' · start them again on '}
                {props.destinationName}
              </span>
            </span>
          </li>
          {props.hasFiles && (
            <li className="flex items-center gap-2.5">
              <StepIcon className="text-primary">
                <GitBranch className="size-3.5" aria-hidden />
              </StepIcon>
              <span>
                Worktree and custom folder copy to a new branch
                <span className="text-muted-foreground">
                  {' · uncommitted and ignored files included'}
                </span>
              </span>
            </li>
          )}
          <li className="flex items-center gap-2.5">
            <StepIcon className="text-success-foreground">
              <History className="size-3.5" aria-hidden />
            </StepIcon>
            <span>Supported agent history and scrollback come along</span>
          </li>
          <li className="flex items-center gap-2.5 text-muted-foreground">
            <StepIcon>
              <Archive className="size-3.5" aria-hidden />
            </StepIcon>
            <span>{props.sourceName} keeps a recovery copy</span>
          </li>
        </ul>
      )}
    </Section>
  )
}

/** Each agent of the task: resumes on the destination, or starts fresh (and why). */
function MoveAgents({ agents }: { agents: ComputerMoveAgent[] }) {
  return (
    <Section title="Agents">
      {(labelId) => (
        <ul
          aria-labelledby={labelId}
          className="divide-y divide-border overflow-hidden rounded-lg border border-border"
        >
          {agents.map((agent) => (
            <li key={agent.tabId} className="flex items-center gap-2.5 px-3 py-2">
              <Bot className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{agent.label}</p>
                {!agent.canResume && agent.reason && (
                  <p className="text-xs text-muted-foreground">{agent.reason}</p>
                )}
              </div>
              {agent.canResume ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success-foreground">
                  <Check className="size-3" aria-hidden />
                  Resumes
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning-foreground">
                  <Play className="size-3" aria-hidden />
                  Starts fresh
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/**
 * What the destination lacks for this task, and the fix in place: choose the
 * project's folder on that computer, or clone the repository into it.
 */
function DestinationSetup(props: {
  destination: ComputerMoveDestination
  computerId: string
  computerName: string
  projectId: string
  preparing: boolean
  onChooseFolder(path: string): void
  onClone(): void
}) {
  const { destination: d } = props
  const [picking, setPicking] = useState(false)
  const repoMissing = d.repoRequired && !d.repoReady
  if (d.folderExists && !repoMissing) return null
  const target = d.repoPath ?? d.folder
  const canClone = Boolean(d.folder && repoMissing && d.cloneUrl)
  return (
    <div className="flex gap-2.5 rounded-lg border border-border bg-surface-1 p-3">
      <FolderOpen className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2.5">
        {d.folder && repoMissing && d.cloneUrl ? (
          <div className="min-w-0">
            <p className="font-medium">Clone the repository to {props.computerName}?</p>
            <p className="truncate font-mono text-xs text-muted-foreground">
              <code>{d.cloneUrl}</code> → <code>{target}</code>
            </p>
          </div>
        ) : d.folder && repoMissing ? (
          <p>
            The source repository has no remote. Check it out in <code>{target}</code> on{' '}
            {props.computerName}, or choose another folder.
          </p>
        ) : (
          <p className="font-medium">Choose where this project lives on {props.computerName}.</p>
        )}
        <div className="flex gap-2">
          {canClone && (
            <Button size="sm" disabled={props.preparing} onClick={props.onClone}>
              {props.preparing ? 'Working…' : 'Clone repository'}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={props.preparing}
            onClick={() => setPicking(true)}
          >
            Choose folder…
          </Button>
        </div>
      </div>
      {picking && (
        <WorkspaceDirPicker
          open={picking}
          onOpenChange={setPicking}
          onSelect={(path) => {
            setPicking(false)
            props.onChooseFolder(path)
          }}
          target={{ computerId: props.computerId, projectId: props.projectId }}
          title={`Project folder on ${props.computerName}`}
          defaultPath={d.folder}
          allowCreate
        />
      )}
    </div>
  )
}
