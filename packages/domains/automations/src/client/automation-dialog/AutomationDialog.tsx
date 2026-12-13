import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTRPC } from '../trpc'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  buildStatusOptions
} from '@slayzone/ui'
import {
  recurrenceParams,
  type TriggerConfig,
  type ConditionConfig,
  type ActionConfig,
  type CreateAutomationInput,
  type UpdateAutomationInput
} from '@slayzone/automations/shared'
import type { AiProviderOption, AutomationDialogProps } from './automation-types'
import { EMPTY_TRIGGER, EMPTY_RUN_COMMAND } from './automation-constants'
import { actionIsValid } from './automation-helpers'
import { TriggerSection } from './TriggerSection'
import { ConditionSection } from './ConditionSection'
import { ActionSection } from './ActionSection'
import { recurringTrigger } from './RecurrenceFields'

/** `save()` now (sync or async) as a promise; a synchronous throw rejects it. */
function settle(save: () => void | Promise<void>): Promise<void> {
  try {
    return Promise.resolve(save())
  } catch (error) {
    return Promise.reject(error)
  }
}

export function AutomationDialog({
  open,
  onOpenChange,
  automation,
  projectId,
  taskAutomations,
  initialTaskId,
  columns,
  tags,
  onSave
}: AutomationDialogProps) {
  const trpc = useTRPC()
  const [name, setName] = useState('')
  const [taskId, setTaskId] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const statuses = buildStatusOptions(columns)
  const tasksQuery = useQuery(
    open && taskAutomations
      ? trpc.task.getByProject.queryOptions({ projectId })
      : { queryKey: [['automation-dialog-disabled-tasks']], enabled: false }
  )
  const tasks = (tasksQuery.data ?? []).filter((task) => !task.archived_at && !task.deleted_at)
  const linked = tasks.find((task) => task.id === taskId)
  const linkedTags = useQuery(
    open && taskAutomations && taskId
      ? trpc.tags.getForTask.queryOptions({ taskId })
      : { queryKey: [['automation-dialog-disabled-tags']], enabled: false }
  )
  const taskDefaults = linked
    ? {
        title: linked.title,
        description: linked.description ?? '',
        priority: linked.priority,
        tagIds: linkedTags.data?.map((tag) => tag.id) ?? []
      }
    : undefined
  const [description, setDescription] = useState('')
  const [trigger, setTrigger] = useState<TriggerConfig>(EMPTY_TRIGGER)
  const [conditions, setConditions] = useState<ConditionConfig[]>([])
  const [actions, setActions] = useState<ActionConfig[]>([{ ...EMPTY_RUN_COMMAND }])
  const [catchupOnStart, setCatchupOnStart] = useState(true)

  // Provider list — only fetched while the dialog is open (mirrors the old
  // open-gated load). `providersLoaded` flips true once the query settles, and
  // on error we fall back to an empty list (same as the old `.catch`).
  const modesQuery = useQuery(trpc.pty.agentsList.queryOptions(undefined, { enabled: open }))
  const providers = useMemo<AiProviderOption[]>(() => {
    if (modesQuery.isError) return []
    return (modesQuery.data ?? [])
      .filter((m) => m.enabled && !!m.headlessCommand?.trim())
      .map((m) => ({
        id: m.id,
        label: m.label,
        type: m.type,
        defaultFlags: m.defaultFlags ?? '',
        headlessCommand: m.headlessCommand ?? ''
      }))
  }, [modesQuery.data, modesQuery.isError])
  const providersLoaded = open && (modesQuery.isSuccess || modesQuery.isError)

  // Load the form from `automation` (or reset it) on mount and whenever
  // `automation` / `open` change — adjusted during render, not in an effect.
  const [formSyncedFor, setFormSyncedFor] = useState<{
    automation: typeof automation
    open: boolean
  } | null>(null)
  if (
    formSyncedFor === null ||
    formSyncedFor.automation !== automation ||
    formSyncedFor.open !== open
  ) {
    setFormSyncedFor({ automation, open })
    setSaveError(undefined)
    setTaskId(automation ? (automation.task_id ?? null) : (initialTaskId ?? null))
    if (automation) {
      setName(automation.name)
      setDescription(automation.description ?? '')
      setTrigger(automation.trigger_config)
      setConditions(automation.conditions)
      setActions(automation.actions.length > 0 ? automation.actions : [{ ...EMPTY_RUN_COMMAND }])
      setCatchupOnStart(automation.catchup_on_start)
    } else {
      setName('')
      setDescription('')
      setTrigger(initialTaskId && taskAutomations ? recurringTrigger : { ...EMPTY_TRIGGER })
      setConditions([])
      setActions([{ ...EMPTY_RUN_COMMAND }])
      setCatchupOnStart(true)
    }
  }

  const handleSave = async () => {
    if (!name.trim() || saving) return
    const validActions = actions.filter((action) =>
      actionIsValid(action, providers, providersLoaded)
    )
    if (validActions.length === 0) return
    const recurrence = trigger.type === 'recurring' ? recurrenceParams(trigger.params) : null
    if (trigger.type === 'recurring' && !recurrence) {
      setSaveError('Enter a valid recurrence interval and time.')
      return
    }
    if (
      !taskId &&
      (recurrence?.mode === 'completion' ||
        (!trigger.type.startsWith('task_') &&
          validActions.some((action) => action.type === 'set_task_status')))
    ) {
      setSaveError('Choose a linked task.')
      return
    }
    const input = {
      name: name.trim(),
      description: description.trim() || undefined,
      trigger_config: trigger,
      conditions,
      actions: validActions,
      catchup_on_start: catchupOnStart,
      ...(taskAutomations ? { task_id: taskId } : {})
    }
    setSaving(true)
    setSaveError(undefined)
    // Promise handlers, not try/finally: the React Compiler skips a component with a finally.
    await settle(() =>
      onSave(
        automation
          ? ({ id: automation.id, ...input } satisfies UpdateAutomationInput)
          : ({ project_id: projectId, ...input } satisfies CreateAutomationInput)
      )
    ).then(
      () => {
        setSaving(false)
        onOpenChange(false)
      },
      (error: unknown) => {
        setSaving(false)
        setSaveError(error instanceof Error ? error.message : 'Automation could not be saved.')
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent style={{ maxWidth: 672 }}>
        <DialogHeader>
          <DialogTitle>{automation ? 'Edit Automation' : 'New Automation'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5 max-h-[60vh] overflow-y-auto pr-1">
          {/* Name */}
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Auto-cleanup worktrees"
            />
          </div>

          {taskAutomations && (
            <div className="space-y-1.5">
              <Label>Linked task</Label>
              <Select
                value={taskId ?? '_project'}
                onValueChange={(value) => setTaskId(value === '_project' ? null : value)}
              >
                <SelectTrigger aria-label="Linked task" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_project">No task (project-wide)</SelectItem>
                  {taskId && !linked && (
                    <SelectItem value={taskId} disabled>
                      {tasksQuery.isPending ? 'Loading linked task…' : 'Unavailable linked task'}
                    </SelectItem>
                  )}
                  {tasks.map((task) => (
                    <SelectItem key={task.id} value={task.id}>
                      {task.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Description */}
          <div className="space-y-1.5">
            <Label>
              Description <span className="text-muted-foreground text-xs">(optional)</span>
            </Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What does this automation do?"
            />
          </div>

          {/* WHEN */}
          <TriggerSection
            trigger={trigger}
            setTrigger={setTrigger}
            taskAutomations={taskAutomations}
            statuses={statuses}
            createsTask={actions.some((action) => action.type === 'create_task')}
            catchupOnStart={catchupOnStart}
            setCatchupOnStart={setCatchupOnStart}
          />

          {/* ONLY IF */}
          <ConditionSection
            conditions={conditions}
            setConditions={setConditions}
            tags={tags}
            statuses={statuses}
          />

          {/* THEN */}
          <ActionSection
            actions={actions}
            setActions={setActions}
            providers={providers}
            providersLoaded={providersLoaded}
            taskAutomations={taskAutomations}
            statuses={statuses}
            tags={tags}
            taskDefaults={taskDefaults}
          />
          {saveError && (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={
              saving ||
              !name.trim() ||
              !actions.some((a) => actionIsValid(a, providers, providersLoaded))
            }
          >
            {automation ? 'Save' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
