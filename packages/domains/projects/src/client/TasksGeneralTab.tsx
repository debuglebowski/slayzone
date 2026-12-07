import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import {
  Button,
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
import { resolveColumns } from '@slayzone/workflow'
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
    setEstimateScale(project.estimate_scale ?? 'off')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const config: TaskAutomationConfig = {
        on_terminal_active: onActive === 'none' ? null : onActive,
        on_terminal_idle: onIdle === 'none' ? null : onIdle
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
            Automatically move a task to this status when its agent becomes active.
          </p>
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
