import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  PR_PHASES,
  PR_PHASE_LABEL,
  type PrPhase,
  type PrStatusMapping
} from '@slayzone/task-contracts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from '@slayzone/ui'
import { prTargetOptions, prTargetSelectValue, withPrTarget } from './pr-status-mapping'

const PHASE_HINT: Partial<Record<PrPhase, string>> = {
  approved: 'The card shows ✅ either way',
  merged: 'Not while an agent is mid-reply',
  closed: 'The card is flagged either way'
}

/**
 * Where a task goes when its PR reaches each phase — one row per phase. Controlled:
 * `onChange` gets the whole mapping. `columns`: the project's board (null = hub-wide,
 * offered as the default board's columns, each resolved per project by id or label).
 */
export function PrStatusMappingEditor({
  mapping,
  columns,
  disabled,
  onChange
}: {
  mapping: PrStatusMapping
  columns: ColumnConfig[] | null | undefined
  disabled?: boolean
  onChange: (next: PrStatusMapping) => void
}) {
  const options = prTargetOptions(columns, mapping)
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_200px] items-center gap-x-4 gap-y-2">
      {PR_PHASES.map((phase) => {
        const value = prTargetSelectValue(mapping[phase], columns)
        return (
          <div key={phase} className="contents" data-testid={`pr-status-row-${phase}`}>
            <span className="flex min-w-0 flex-col">
              <span className="text-sm">{PR_PHASE_LABEL[phase]}</span>
              {PHASE_HINT[phase] && (
                <span className="text-xs text-muted-foreground">{PHASE_HINT[phase]}</span>
              )}
            </span>
            <Select
              name={`pr-status-${phase}`}
              value={value}
              disabled={disabled}
              onValueChange={(v) => onChange(withPrTarget(mapping, phase, v))}
            >
              <SelectTrigger
                className={cn('w-full', disabled && 'border-dashed text-muted-foreground')}
                aria-label={`When the PR is ${PR_PHASE_LABEL[phase].toLowerCase()}`}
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
          </div>
        )
      })}
    </div>
  )
}
