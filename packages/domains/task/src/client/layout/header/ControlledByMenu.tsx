import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Network } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@slayzone/ui'
import { useTRPC } from '../../trpc'
import { useHubHasFeature } from '../../useHubHasFeature'
import { invalidateAcrossHubs } from '../../views/acrossHubs'

/**
 * The task menu's "Controlled by ›" (docs/plans/spaces-and-views.md, phase 4): the
 * task's orchestrator — nobody (its questions come to you), a task that already
 * orchestrates, or another task of its project. Loops are refused by the hub.
 */
export function ControlledBySubmenu(props: {
  taskId: string
  projectId: string
}): React.JSX.Element | null {
  // An older hub keeps no Controlled by links (`task-reports`): no submenu there.
  return useHubHasFeature('task-reports') === true ? <ControlledByItems {...props} /> : null
}

function ControlledByItems({
  taskId,
  projectId
}: {
  taskId: string
  projectId: string
}): React.JSX.Element {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const controls = useQuery(trpc.controls.list.queryOptions())
  const tasks = useQuery(trpc.task.getAll.queryOptions())
  const set = useMutation(
    trpc.controls.set.mutationOptions({
      onSettled: () => {
        void queryClient.invalidateQueries(trpc.controls.list.queryFilter())
        // Views (the board's Orchestrator property, the Map, the Inbox's "with X").
        void invalidateAcrossHubs()
      }
    })
  )
  const current = controls.data?.find((c) => c.taskId === taskId)?.controllerId ?? null
  const orchestratorIds = new Set((controls.data ?? []).map((c) => c.controllerId))
  // Nothing the task controls (however deep) may control it: leave those out.
  const below = new Set<string>()
  const walk = (id: string): void => {
    for (const c of controls.data ?? [])
      if (c.controllerId === id && !below.has(c.taskId)) {
        below.add(c.taskId)
        walk(c.taskId)
      }
  }
  walk(taskId)
  const candidates = (tasks.data ?? []).filter(
    (t) => t.id !== taskId && !below.has(t.id) && !t.archived_at
  )
  const orchestrators = candidates.filter((t) => orchestratorIds.has(t.id))
  const sameProject = candidates.filter(
    (t) => !orchestratorIds.has(t.id) && t.project_id === projectId && t.status !== 'done'
  )
  const item = (id: string | null, label: string) => (
    <DropdownMenuItem
      key={id ?? 'nobody'}
      data-testid={`controlled-by-${id ?? 'nobody'}`}
      onSelect={() => set.mutate({ taskId, controllerId: id })}
    >
      <Check className={current === id ? 'size-3.5' : 'size-3.5 invisible'} />
      <span className="truncate">{label}</span>
    </DropdownMenuItem>
  )
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="task-menu-controlled-by">
        <Network className="size-4" />
        Controlled by
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-96 w-64 overflow-y-auto">
        {item(null, 'Nobody — questions come to you')}
        {orchestrators.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Orchestrators</DropdownMenuLabel>
            {orchestrators.map((t) => item(t.id, t.title))}
          </>
        )}
        {sameProject.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Tasks in this project</DropdownMenuLabel>
            {sameProject.slice(0, 30).map((t) => item(t.id, t.title))}
          </>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
