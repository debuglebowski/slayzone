import type { ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
  toast
} from '@slayzone/ui'
import { useTRPC } from '../trpc'

export interface OverrideOption {
  value: string
  label: string
}

export const ON_OFF_OPTIONS: OverrideOption[] = [
  { value: '1', label: 'On' },
  { value: '0', label: 'Off' }
]

/**
 * One hub setting a project may set for itself (plans/settings-by-scope.md, phase 3):
 * the value that applies to this project's work and where it comes from; Override
 * copies the hub's value into the project to edit it, Reset drops the project's own
 * value. Renders inside the project's hub scope.
 */
export function ProjectOverrideRow({
  projectId,
  settingKey,
  label,
  help,
  options = [],
  fallback,
  control
}: {
  projectId: string
  settingKey: string
  label: string
  help: ReactNode
  /** The values to pick from (unused with `control`). */
  options?: OverrideOption[]
  /** The reader's built-in default, shown when neither project nor hub sets one. */
  fallback: string
  /**
   * Replaces the option Select for a value a list cannot hold (the default agent's
   * random pool). Gets the value that applies, whether it is the project's own (only
   * then editable), the row's label (for the control's aria-label) and the setter.
   */
  control?: (args: {
    value: string
    own: boolean
    label: string
    onChange: (value: string) => void
  }) => ReactNode
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const effective = useQuery(trpc.settings.effective.queryOptions({ key: settingKey, projectId }))
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries(trpc.settings.effective.queryFilter()),
      queryClient.invalidateQueries(trpc.settings.overridesOfKey.queryFilter())
    ])
  const onError = (err: { message: string }) => toast.error(`Could not save: ${err.message}`)
  const set = useMutation(
    trpc.settings.setProjectOverride.mutationOptions({ onSuccess: invalidate, onError })
  )
  const clear = useMutation(
    trpc.settings.clearProjectOverride.mutationOptions({ onSuccess: invalidate, onError })
  )
  const data = effective.data
  const own = data?.source === 'project'
  const value = data?.value ?? fallback
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v
  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_260px] items-center gap-6 px-4 py-3"
      data-testid={`project-override-${settingKey}`}
    >
      <div className="min-w-0 space-y-1">
        <div className="text-sm">{label}</div>
        <div className="text-xs text-muted-foreground">{help}</div>
        {data && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span
              className={cn(
                'rounded-full border px-2 leading-5',
                own ? 'border-primary/50 text-foreground' : ''
              )}
              data-testid="override-source"
            >
              {data.locked
                ? 'Locked by hub'
                : own
                  ? 'Set for this project'
                  : data.source === 'hub'
                    ? 'From hub'
                    : 'Built-in default'}
            </span>
            {data.locked ? null : own ? (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs text-muted-foreground"
                onClick={() => clear.mutate({ projectId, key: settingKey })}
                data-testid="override-reset"
              >
                Reset to hub
              </Button>
            ) : (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs text-muted-foreground"
                onClick={() => set.mutate({ projectId, key: settingKey, value })}
                data-testid="override-start"
              >
                Override
              </Button>
            )}
          </div>
        )}
      </div>
      {control ? (
        control({
          value,
          own,
          label,
          onChange: (v) => set.mutate({ projectId, key: settingKey, value: v })
        })
      ) : (
        <Select
          value={value}
          disabled={!own}
          onValueChange={(v) => set.mutate({ projectId, key: settingKey, value: v })}
        >
          <SelectTrigger
            className={cn('w-full', !own && 'border-dashed text-muted-foreground')}
            aria-label={label}
            data-testid="override-select"
          >
            <SelectValue>{labelOf(value)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}
