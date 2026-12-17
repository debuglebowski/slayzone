import { useMemo, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { ArrowLeft, Folder, Link2, SearchIcon } from 'lucide-react'
import {
  Button,
  Checkbox,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  cn,
  toast
} from '@slayzone/ui'
import { useBoardTasks } from '@slayzone/task/client'
import type { Task } from '@slayzone/task-contracts'
import { useTRPC } from './trpc'
import { getArtifactIcon } from './ArtifactsPanel.utils'

/** An own entry to show in another task (push), or another task's entries to show here (pull). */
export type LinkDialogState =
  | { mode: 'push'; entry: { kind: 'artifact' | 'folder'; id: string; title: string } }
  | { mode: 'pull' }

type Relation = 'parent' | 'subtask' | 'sibling'

const RELATION_LABEL: Record<Relation, string> = {
  parent: 'Parent',
  subtask: 'Subtask',
  sibling: 'Sibling'
}

export interface RelatedTask {
  task: Task
  relation: Relation | null
}

/**
 * Every board task but `taskId`, its relatives first (parent, subtasks, siblings),
 * then the rest by title. Parent and child are the common link, not a rule.
 */
export function relatedTasks(tasks: readonly Task[], taskId: string): RelatedTask[] {
  const self = tasks.find((t) => t.id === taskId)
  const relationOf = (t: Task): Relation | null =>
    self?.parent_id === t.id
      ? 'parent'
      : t.parent_id === taskId
        ? 'subtask'
        : self?.parent_id && t.parent_id === self.parent_id
          ? 'sibling'
          : null
  const rank: Record<Relation, number> = { parent: 0, subtask: 1, sibling: 2 }
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  return tasks
    .filter((t) => t.id !== taskId)
    .map((task) => ({ task, relation: relationOf(task) }))
    .sort(
      (a, b) =>
        (a.relation ? rank[a.relation] : 3) - (b.relation ? rank[b.relation] : 3) ||
        collator.compare(a.task.title, b.task.title)
    )
}

const MAX_ROWS = 100

function TaskPickList({
  taskId,
  onPick
}: {
  taskId: string
  onPick: (task: Task) => void
}): React.JSX.Element {
  const tasks = useBoardTasks({ enabled: true })
  const [search, setSearch] = useState('')
  const all = useMemo(() => relatedTasks(tasks ?? [], taskId), [tasks, taskId])
  const query = search.trim().toLowerCase()
  const shown = (query ? all.filter((r) => r.task.title.toLowerCase().includes(query)) : all).slice(
    0,
    MAX_ROWS
  )
  return (
    <div className="space-y-2">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search tasks"
          placeholder="Search tasks..."
          className="h-8 pl-8 text-sm"
          data-testid="artifact-link-task-search"
        />
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {tasks === undefined ? 'Loading tasks…' : 'No tasks match'}
        </p>
      ) : (
        <div className="max-h-[280px] space-y-0.5 overflow-y-auto">
          {shown.map(({ task, relation }) => (
            <button
              key={task.id}
              data-testid={`artifact-link-task-${task.id}`}
              onClick={() => onPick(task)}
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-muted"
            >
              <span className="line-clamp-1 flex-1">{task.title}</span>
              {relation && (
                <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground">
                  {RELATION_LABEL[relation]}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The chosen task's entries (folders with their path, then artifacts), to tick and link. */
function EntryPickList({
  sourceTaskId,
  alreadyLinked,
  onLink
}: {
  sourceTaskId: string
  alreadyLinked: ReadonlySet<string>
  onLink: (entries: { artifactIds: string[]; folderIds: string[] }) => Promise<void>
}): React.JSX.Element {
  const trpc = useTRPC()
  const artifactsQuery = useQuery(trpc.artifacts.getByTask.queryOptions({ taskId: sourceTaskId }))
  const foldersQuery = useQuery(
    trpc.artifacts.foldersGetByTask.queryOptions({ taskId: sourceTaskId })
  )
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const rows = useMemo(() => {
    const folders = foldersQuery.data ?? []
    const byId = new Map(folders.map((f) => [f.id, f]))
    const pathOf = (id: string | null): string => {
      const parts: string[] = []
      for (
        let f = id ? byId.get(id) : undefined;
        f;
        f = f.parent_id ? byId.get(f.parent_id) : undefined
      )
        parts.unshift(f.name)
      return parts.join('/')
    }
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    return [
      ...folders.map((f) => ({
        kind: 'folder' as const,
        id: f.id,
        label: pathOf(f.id),
        artifact: null
      })),
      ...(artifactsQuery.data ?? []).map((a) => ({
        kind: 'artifact' as const,
        id: a.id,
        label: a.folder_id ? `${pathOf(a.folder_id)}/${a.title}` : a.title,
        artifact: a
      }))
    ].sort((a, b) => collator.compare(a.label, b.label))
  }, [artifactsQuery.data, foldersQuery.data])
  if (artifactsQuery.isPending || foldersQuery.isPending)
    return <p className="text-sm text-muted-foreground">Loading…</p>
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No artifacts</p>
  const toggle = (id: string): void =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const link = (): void => {
    setBusy(true)
    const chosen = rows.filter((r) => picked.has(r.id))
    void onLink({
      artifactIds: chosen.filter((r) => r.kind === 'artifact').map((r) => r.id),
      folderIds: chosen.filter((r) => r.kind === 'folder').map((r) => r.id)
    }).finally(() => setBusy(false))
  }
  return (
    <div className="space-y-2">
      <div className="max-h-[280px] space-y-0.5 overflow-y-auto">
        {rows.map((row) => {
          const linked = alreadyLinked.has(row.id)
          const Icon = row.artifact ? getArtifactIcon(row.artifact) : Folder
          return (
            <label
              key={row.id}
              data-testid={`artifact-link-entry-${row.id}`}
              className={cn(
                'flex items-center gap-2 rounded px-2 py-1 text-sm',
                linked ? 'opacity-50' : 'cursor-pointer hover:bg-muted'
              )}
            >
              <Checkbox
                checked={linked || picked.has(row.id)}
                disabled={linked}
                onCheckedChange={() => toggle(row.id)}
              />
              <Icon
                className={cn(
                  'size-4 shrink-0',
                  row.kind === 'folder' ? 'text-amber-500/80' : 'text-muted-foreground'
                )}
              />
              <span className="line-clamp-1 flex-1 font-mono text-xs">{row.label}</span>
              {linked && <span className="text-[10px] text-muted-foreground">Linked</span>}
            </label>
          )
        })}
      </div>
      <DialogFooter>
        <Button
          size="sm"
          disabled={picked.size === 0 || busy}
          onClick={link}
          data-testid="artifact-link-confirm"
        >
          <Link2 className="size-3.5" /> Link {picked.size > 0 ? picked.size : ''}
        </Button>
      </DialogFooter>
    </div>
  )
}

/**
 * Link artifacts between tasks. Push: show one of this task's entries in another task
 * (pick the task). Pull: show another task's entries here (pick the task, then its
 * entries). The entry stays its own task's either way — live, not a copy.
 */
export function LinkArtifactsDialog({
  taskId,
  state,
  onClose,
  alreadyLinked,
  linkToTask,
  linkHere
}: {
  taskId: string
  state: LinkDialogState | null
  onClose: () => void
  /** Entries this task already shows by a link (pull: shown ticked and disabled). */
  alreadyLinked: ReadonlySet<string>
  linkToTask: (
    targetTaskId: string,
    entries: { artifactIds?: string[]; folderIds?: string[] }
  ) => Promise<boolean>
  linkHere: (entries: { artifactIds?: string[]; folderIds?: string[] }) => Promise<boolean>
}): React.JSX.Element {
  const [source, setSource] = useState<Task | null>(null)
  const close = (): void => {
    setSource(null)
    onClose()
  }
  const pushTo = async (target: Task): Promise<void> => {
    if (state?.mode !== 'push') return
    const { entry } = state
    const ok = await linkToTask(
      target.id,
      entry.kind === 'artifact' ? { artifactIds: [entry.id] } : { folderIds: [entry.id] }
    )
    if (ok) {
      toast.success(`Linked “${entry.title}” to ${target.title}`)
      close()
    }
  }
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-md" data-testid="artifact-link-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {state?.mode === 'pull' && source && (
              <button
                aria-label="Back to tasks"
                onClick={() => setSource(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-4" />
              </button>
            )}
            {state?.mode === 'push'
              ? `Link “${state.entry.title}” to a task`
              : source
                ? `Link from ${source.title}`
                : 'Link artifacts from a task'}
          </DialogTitle>
          <DialogDescription>
            {state?.mode === 'push'
              ? 'It shows in that task’s artifacts too: the same file, kept in sync, still this task’s.'
              : 'They show in this task’s artifacts: the same files, kept in sync, still their task’s.'}
          </DialogDescription>
        </DialogHeader>
        {state?.mode === 'push' ? (
          <TaskPickList taskId={taskId} onPick={(t) => void pushTo(t)} />
        ) : source ? (
          <EntryPickList
            sourceTaskId={source.id}
            alreadyLinked={alreadyLinked}
            onLink={async (entries) => {
              if (await linkHere(entries)) close()
            }}
          />
        ) : (
          <TaskPickList taskId={taskId} onPick={setSource} />
        )}
      </DialogContent>
    </Dialog>
  )
}

const QUICK_TARGETS = 10

/**
 * "Link to task ▸" on one of this task's entries: its parent and subtasks one click
 * away, any other task through the dialog. Mounted only while its menu is open, so the
 * board is read only then.
 */
export function LinkToTaskSubmenu({
  taskId,
  onLinkTo,
  onOtherTask
}: {
  taskId: string
  onLinkTo: (task: Task) => void
  onOtherTask: () => void
}): React.JSX.Element {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger data-testid="artifact-link-to-task">
        <Link2 className="size-3 mr-2" /> Link to task
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        <QuickTargets taskId={taskId} onLinkTo={onLinkTo} />
        <ContextMenuItem data-testid="artifact-link-to-other-task" onSelect={onOtherTask}>
          Other task…
        </ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

function QuickTargets({
  taskId,
  onLinkTo
}: {
  taskId: string
  onLinkTo: (task: Task) => void
}): React.JSX.Element | null {
  const tasks = useBoardTasks({ enabled: true })
  const quick = useMemo(
    () =>
      relatedTasks(tasks ?? [], taskId)
        .filter((r) => r.relation === 'parent' || r.relation === 'subtask')
        .slice(0, QUICK_TARGETS),
    [tasks, taskId]
  )
  if (quick.length === 0) return null
  return (
    <>
      {quick.map(({ task, relation }) => (
        <ContextMenuItem
          key={task.id}
          data-testid={`artifact-link-quick-${task.id}`}
          onSelect={() => onLinkTo(task)}
        >
          <span className="line-clamp-1 max-w-56">{task.title}</span>
          <ContextMenuShortcut>{RELATION_LABEL[relation!]}</ContextMenuShortcut>
        </ContextMenuItem>
      ))}
      <ContextMenuSeparator />
    </>
  )
}
