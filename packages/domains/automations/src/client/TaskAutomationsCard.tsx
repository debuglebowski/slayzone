import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useHubHasFeature } from '@slayzone/transport/client'
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  getColumnStatusStyle
} from '@slayzone/ui'
import { formatMonthDay } from '@slayzone/date-format'
import { ArrowRight, ChevronRight, Plus, Repeat, Zap } from 'lucide-react'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import type { Automation } from '../shared'
import { AutomationDialog } from './automation-dialog'
import { triggerDescription } from './automation-dialog/automation-helpers'
import { useAutomationList } from './useAutomationList'
import { useTRPC } from './trpc'

function StatusChip({ status, columns }: { status: string; columns?: ColumnConfig[] | null }) {
  const style = getColumnStatusStyle(status, columns)
  const Icon = style?.icon
  return (
    <span className="inline-flex min-h-4 items-center gap-1 rounded border border-border px-1 text-[10px] leading-[14px] text-foreground">
      {Icon && <Icon aria-hidden className={'size-2.5 ' + style.iconClass} />}
      {style?.label ?? status}
    </span>
  )
}

function AutomationAction({
  automation,
  columns
}: {
  automation: Automation
  columns?: ColumnConfig[] | null
}) {
  const [action] = automation.actions
  if (!action) return null
  if (automation.actions.length > 1) return <span>{automation.actions.length} actions</span>
  if (action.type === 'create_task') return <span>Create new task</span>
  if (action.type === 'run_command') return <span>Run command</span>
  if (action.type === 'ai') return <span>Run AI prompt</span>

  const destination = action.params.status
  if (typeof destination !== 'string' || !destination) return <span>Set task status</span>
  const [condition] = automation.conditions
  const { field, operator, value } = condition?.params ?? {}
  const sourceValue =
    operator === 'equals'
      ? value
      : operator === 'in' && Array.isArray(value) && value.length === 1
        ? value[0]
        : undefined
  const source =
    automation.conditions.length === 1 &&
    condition?.type === 'task_property' &&
    field === 'status' &&
    typeof sourceValue === 'string'
      ? sourceValue
      : null

  if (!source)
    return (
      <>
        <span>Set status to</span>
        <StatusChip status={destination} columns={columns} />
      </>
    )
  const from = getColumnStatusStyle(source, columns)?.label ?? source
  const to = getColumnStatusStyle(destination, columns)?.label ?? destination
  return (
    <>
      <span className="sr-only">
        Set status from {from} to {to}
      </span>
      <span aria-hidden="true" className="inline-flex items-center gap-1">
        <StatusChip status={source} columns={columns} />
        <ArrowRight className="size-3" />
        <StatusChip status={destination} columns={columns} />
      </span>
    </>
  )
}

function TaskAutomationRow({
  automation,
  columns,
  onEdit
}: {
  automation: Automation
  columns?: ColumnConfig[] | null
  onEdit?: () => void
}) {
  const Icon = automation.trigger_config.type === 'recurring' ? Repeat : Zap
  return (
    <button
      type="button"
      disabled={!onEdit}
      aria-haspopup={onEdit ? 'dialog' : undefined}
      className="flex w-full items-start gap-2 px-2.5 py-2 text-left enabled:hover:bg-accent/65 focus-visible:outline focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-default"
      onClick={onEdit}
    >
      <span className="grid size-6 shrink-0 place-items-center rounded bg-muted/70 text-muted-foreground">
        <Icon aria-hidden className="size-3.5" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-xs leading-4 font-semibold">{automation.name}</span>
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] leading-[15px] text-muted-foreground">
          <span>{triggerDescription(automation.trigger_config)}</span>
          {automation.enabled && automation.next_run_at && (
            <span className="whitespace-nowrap">
              Next{' '}
              <time dateTime={automation.next_run_at} className="font-medium text-foreground">
                {formatMonthDay(automation.next_run_at)}
              </time>
            </span>
          )}
          {!automation.enabled && <span>Paused</span>}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          <AutomationAction automation={automation} columns={columns} />
        </span>
      </span>
      {onEdit && (
        <ChevronRight aria-hidden className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
      )}
    </button>
  )
}

export function TaskAutomationsCard({
  taskId,
  projectId,
  originId,
  columns,
  canEdit
}: {
  taskId: string
  projectId: string
  originId?: string | null
  columns?: ColumnConfig[] | null
  canEdit: boolean
}) {
  const supported = useHubHasFeature('task-automations') === true
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const rules = useAutomationList(projectId, supported)
  const [expanded, setExpanded] = useState(true)
  const [dialog, setDialog] = useState<{ automation: Automation | null } | null>(null)
  const refresh = () =>
    void queryClient.invalidateQueries(trpc.automations.getByProject.queryFilter({ projectId }))
  const create = useMutation(trpc.automations.create.mutationOptions({ onSuccess: refresh }))
  const update = useMutation(trpc.automations.update.mutationOptions({ onSuccess: refresh }))
  const tags =
    useQuery(trpc.tags.list.queryOptions(undefined, { enabled: dialog !== null })).data ?? []
  if (!supported || !rules.data) return null

  const linked = rules.data.filter((automation) => automation.task_id === taskId)
  const origin = rules.data.find((automation) => automation.id === originId)
  if (!canEdit && linked.length === 0 && !origin) return null

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded} asChild>
      <section
        data-card
        data-card-open={expanded}
        className="group/automations flex min-h-0 flex-col overflow-hidden rounded-md border border-border"
      >
        <div className="flex shrink-0 items-center gap-1.5 border-border bg-muted/50 px-2.5 py-1 text-xs font-medium text-muted-foreground group-data-[state=open]/automations:border-b">
          <h3 className="min-w-0 flex-1">
            <CollapsibleTrigger
              type="button"
              className="flex items-center gap-1.5 py-0.5 text-left hover:text-foreground [&[data-state=open]>svg:first-child]:rotate-90"
            >
              <ChevronRight aria-hidden className="size-3 transition-transform" />
              <Zap aria-hidden className="size-3" /> Automations
            </CollapsibleTrigger>
          </h3>
          {canEdit && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-xs"
              aria-label="Add automation"
              onClick={() => {
                setExpanded(true)
                setDialog({ automation: null })
              }}
            >
              <Plus className="size-3" /> Add
            </Button>
          )}
        </div>
        <CollapsibleContent data-card-scroll className="min-h-0 flex-1 overflow-y-auto">
          <div className="divide-y divide-border">
            {linked.map((automation) => (
              <TaskAutomationRow
                key={automation.id}
                automation={automation}
                columns={columns}
                onEdit={canEdit ? () => setDialog({ automation }) : undefined}
              />
            ))}
          </div>
          {linked.length === 0 && !origin && (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">No linked automations</p>
          )}
          {origin && (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">
              Created by{' '}
              {canEdit ? (
                <button
                  type="button"
                  className="text-foreground hover:underline"
                  onClick={() => setDialog({ automation: origin })}
                >
                  {origin.name}
                </button>
              ) : (
                origin.name
              )}
            </p>
          )}
        </CollapsibleContent>
        {dialog && (
          <AutomationDialog
            open
            taskAutomations
            projectId={projectId}
            initialTaskId={taskId}
            columns={columns}
            tags={tags.filter((tag) => tag.project_id === projectId)}
            automation={dialog.automation}
            onOpenChange={(open) => {
              if (!open) setDialog(null)
            }}
            onSave={async (data) => {
              if ('id' in data) await update.mutateAsync(data)
              else await create.mutateAsync(data)
            }}
          />
        )}
      </section>
    </Collapsible>
  )
}
