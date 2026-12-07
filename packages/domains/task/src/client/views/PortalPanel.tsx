import { useState } from 'react'
import { AppWindow, ChevronsUpDown, ExternalLink } from 'lucide-react'
import { isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@slayzone/ui'
import { useBoardTasksAndProjects } from '../useBoardTasks'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import {
  requestTaskPage,
  TASK_TAB_PLACE,
  TaskPageElsewhere,
  useTaskPagePlace
} from '../taskPagePlace'
import { useViewContext } from './ViewContext'
import { ViewTaskPage } from './viewInjected'

/**
 * A view's Portal panel: the whole page of a task you pick — its layout and every panel,
 * the same page its tab shows, edits included. A task's page lives in one place per window
 * (taskPagePlace.ts): pointing the Portal at a task takes the page from its tab, "Open in
 * its tab" gives it back, and the place without it says where it is, with "Show here".
 * The task switcher sits after the task's title in its header.
 */

/** The tasks a Portal offers: live tasks of the view's projects, open ones (and the current). */
export function portalCandidates(
  tasks: readonly Task[],
  projects: readonly Project[],
  projectIds: readonly string[],
  current: string | null
): Task[] {
  const columnsOf = (t: Task) => projects.find((p) => p.id === t.project_id)?.columns_config
  return tasks.filter(
    (t) =>
      (projectIds.length === 0 || projectIds.includes(t.project_id)) &&
      !t.archived_at &&
      !t.is_temporary &&
      (t.id === current || !isCompletedStatus(t.status, columnsOf(t)))
  )
}

function TaskList({
  tasks,
  projects,
  current,
  onPick
}: {
  tasks: readonly Task[]
  projects: readonly Project[]
  current: string | null
  onPick: (taskId: string) => void
}): React.JSX.Element {
  const projectName = (t: Task) =>
    projects.length > 1 ? (projects.find((p) => p.id === t.project_id)?.name ?? null) : null
  return (
    <Command label="Pick a task" className="h-auto min-h-0">
      <CommandInput placeholder="Find a task…" />
      <CommandList className="max-h-80">
        <CommandEmpty>No tasks.</CommandEmpty>
        <CommandGroup>
          {tasks.map((task) => (
            <CommandItem
              key={task.id}
              value={`${task.title} ${task.id}`}
              data-testid={`portal-pick-${task.id}`}
              onSelect={() => onPick(task.id)}
            >
              <span className="min-w-0 flex-1 truncate">{task.title}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {current === task.id ? '✓' : projectName(task)}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

export function PortalPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const host = useLayoutHost()
  const { viewId, isResizing, projectIds } = useViewContext()
  const viewName = useTabStore((s) => s.views.find((v) => v.id === viewId)?.name ?? null)
  const [picking, setPicking] = useState(false)
  const board = useBoardTasksAndProjects({ enabled: true })
  const taskId = typeof instance.settings.taskId === 'string' ? instance.settings.taskId : null
  const task = taskId ? (board?.tasks.find((t) => t.id === taskId) ?? null) : null
  const place = {
    id: `portal:${viewId}:${panelId}`,
    label: viewName ? `the Portal panel in ${viewName}` : 'a Portal panel'
  }
  const page = useTaskPagePlace(task?.id ?? null, place)
  const candidates = portalCandidates(board?.tasks ?? [], board?.projects ?? [], projectIds, taskId)
  const canPick = host.canEdit
  // Pointing the Portal at a task takes its page here, from its tab.
  const pick = (id: string): void => {
    setPicking(false)
    if (id === taskId) return
    requestTaskPage(id, place.id)
    host.panels.updateInstanceSettings(panelId, { taskId: id })
  }
  const openInTab = (id: string): void => {
    requestTaskPage(id, TASK_TAB_PLACE.id)
    useTabStore.getState().openTask(id)
  }

  const switcher = task ? (
    <span className="flex shrink-0 items-center gap-0.5">
      {canPick && (
        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="size-6"
              aria-label="Switch task"
              title="Switch task"
              data-testid="portal-switcher"
            >
              <ChevronsUpDown className="size-3.5 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0">
            <TaskList
              tasks={candidates}
              projects={board?.projects ?? []}
              current={taskId}
              onPick={pick}
            />
          </PopoverContent>
        </Popover>
      )}
      <Button
        size="icon"
        variant="ghost"
        className="size-6"
        aria-label="Open in its tab"
        title="Open in its tab"
        data-testid="portal-open-task"
        onClick={() => openInTab(task.id)}
      >
        <ExternalLink className="size-3.5 text-muted-foreground" />
      </Button>
    </span>
  ) : null

  return (
    <PanelFrame
      kind="portal"
      panelId={panelId}
      testId="view-portal-panel"
      className="flex flex-col overflow-hidden"
    >
      {task && page.holds ? (
        <ViewTaskPage
          key={task.id}
          taskId={task.id}
          place={place}
          isActive={!!host.isActive}
          isResizing={isResizing}
          titleAccessory={switcher}
          onClose={() => host.panels.updateInstanceSettings(panelId, { taskId: undefined })}
        />
      ) : task ? (
        <TaskPageElsewhere
          where={page.elsewhere}
          take={page.take}
          header={
            <div
              data-panel-header
              className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2"
            >
              <AppWindow className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate text-xs font-medium" data-testid="portal-title">
                {task.title}
              </span>
              {switcher}
            </div>
          }
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
          <div className="max-w-xs text-center text-xs text-muted-foreground">
            {taskId && board
              ? 'This task is gone. Pick another one.'
              : 'Pick a task to show its whole page here.'}
          </div>
          {canPick && board && (
            <div className="w-72 overflow-hidden rounded-md border border-border bg-popover">
              <TaskList
                tasks={candidates}
                projects={board.projects}
                current={taskId}
                onPick={pick}
              />
            </div>
          )}
        </div>
      )}
    </PanelFrame>
  )
}
