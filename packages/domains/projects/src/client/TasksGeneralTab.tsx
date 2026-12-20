import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import {
  Button,
  Checkbox,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@slayzone/ui'
import {
  ESTIMATE_SCALES,
  ESTIMATE_SCALE_LABELS,
  parseEstimateScale,
  type Project,
  type TaskAutomationConfig
} from '@slayzone/projects-contracts'
import { isTerminalCategory, resolveColumns } from '@slayzone/workflow'
import { SettingsTabIntro } from './project-settings-shared'

interface TasksGeneralTabProps {
  project: Project
  onUpdated: (project: Project) => void
}

export function TasksGeneralTab({ project, onUpdated }: TasksGeneralTabProps) {
  const trpc = useTRPC()
  const updateProject = useMutation(trpc.projects.update.mutationOptions())
  const columns = resolveColumns(project.columns_config)
  const [onActive, setOnActive] = useState<string>(
    () => project.task_automation_config?.on_terminal_active ?? 'none'
  )
  const [onIdle, setOnIdle] = useState<string>(
    () => project.task_automation_config?.on_terminal_idle ?? 'none'
  )
  // "Move from": null = every column but Done and Canceled (new ones included).
  const [moveFrom, setMoveFrom] = useState<string[] | null>(
    () => project.task_automation_config?.move_from ?? null
  )
  const [estimateScale, setEstimateScale] = useState<string>(() => project.estimate_scale ?? 'off')
  const [loading, setLoading] = useState(false)

  // Re-seed from each new `project` object. Adjusted during render — same
  // trigger as a `[project]` effect — so no frame shows the previous values.
  const [formSource, setFormSource] = useState(project)
  if (!Object.is(formSource, project)) {
    setFormSource(project)
    const cfg = project.task_automation_config
    setOnActive(cfg?.on_terminal_active ?? 'none')
    setOnIdle(cfg?.on_terminal_idle ?? 'none')
    setMoveFrom(cfg?.move_from ?? null)
    setEstimateScale(project.estimate_scale ?? 'off')
  }

  // Done and Canceled never move; the target is where tasks go.
  const movable = columns.filter((col) => !isTerminalCategory(col.category) && col.id !== onActive)
  const toggleMoveFrom = (id: string, on: boolean) => {
    const current = moveFrom ?? movable.map((col) => col.id)
    const next = on ? [...new Set([...current, id])] : current.filter((c) => c !== id)
    // Every column on: no list, so columns added later count too.
    setMoveFrom(movable.every((col) => next.includes(col.id)) ? null : next)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const config: TaskAutomationConfig = {
        on_terminal_active: onActive === 'none' ? null : onActive,
        on_terminal_idle: onIdle === 'none' ? null : onIdle,
        ...(onActive !== 'none' && moveFrom ? { move_from: moveFrom } : {})
      }
      const hasValue = config.on_terminal_active || config.on_terminal_idle
      const updated = await updateProject.mutateAsync({
        id: project.id,
        taskAutomationConfig: hasValue ? config : null,
        estimateScale: parseEstimateScale(estimateScale)
      })
      onUpdated(updated)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="w-full space-y-6">
      <SettingsTabIntro
        title="General"
        description="Configure automatic task behavior and task estimates."
      />
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="space-y-1">
          <Label htmlFor="on-terminal-active">When Agent starts working</Label>
          <Select value={onActive} onValueChange={setOnActive}>
            <SelectTrigger id="on-terminal-active" className="max-w-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Do nothing</SelectItem>
              {columns.map((col) => (
                <SelectItem key={col.id} value={col.id}>
                  {col.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Automatically move a task to this status when you send its agent a message.
          </p>
          {onActive !== 'none' && (
            <div className="space-y-1 pt-2">
              <Label>Move from</Label>
              {movable.map((col) => (
                <label
                  key={col.id}
                  className="flex max-w-sm items-center gap-2 py-0.5 text-sm"
                  htmlFor={`move-from-${col.id}`}
                >
                  <Checkbox
                    id={`move-from-${col.id}`}
                    data-testid={`move-from-${col.id}`}
                    checked={moveFrom === null || moveFrom.includes(col.id)}
                    onCheckedChange={(checked) => toggleMoveFrom(col.id, checked === true)}
                  />
                  {col.label}
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-1">
          <Label htmlFor="on-terminal-idle">When Agent becomes idle</Label>
          <Select value={onIdle} onValueChange={setOnIdle}>
            <SelectTrigger id="on-terminal-idle" className="max-w-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Do nothing</SelectItem>
              {columns.map((col) => (
                <SelectItem key={col.id} value={col.id}>
                  {col.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Automatically move a task to this status when its agent stops and waits for input.
          </p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="estimate-scale">Estimates</Label>
          <Select value={estimateScale} onValueChange={setEstimateScale}>
            <SelectTrigger id="estimate-scale" className="max-w-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">Off</SelectItem>
              {ESTIMATE_SCALES.map((scale) => (
                <SelectItem key={scale} value={scale}>
                  {ESTIMATE_SCALE_LABELS[scale]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Estimate this project's tasks on a scale. Cards show the estimate and each column its
            total.
          </p>
        </div>

        <Button type="submit" disabled={loading}>
          {loading ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </div>
  )
}
