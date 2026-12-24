import { useState } from 'react'
import { cn, Input, Switch } from '@slayzone/ui'
import {
  isSkipPercent,
  RANDOM_DEFAULTS,
  type RandomRules
} from '@slayzone/settings-core/default-agent'

/**
 * How a random pool picks (`RandomRules`): whether agents with more of their usage
 * limit left come up more often, and from which percent of a limit one is skipped.
 */
export function RandomRulesControls({
  rules,
  onChange,
  disabled = false
}: {
  rules: RandomRules
  onChange: (rules: Partial<RandomRules>) => void
  disabled?: boolean
}) {
  const { odds, skipAt } = rules
  // The percent being typed, until it is committed; and the last one, for the switch.
  const [draft, setDraft] = useState<string | null>(null)
  const [lastPercent, setLastPercent] = useState(skipAt ?? RANDOM_DEFAULTS.skipAt)
  if (skipAt !== null && skipAt !== lastPercent) setLastPercent(skipAt)

  const commit = () => {
    const n = Number(draft)
    if (draft !== null && isSkipPercent(n) && n !== skipAt) onChange({ skipAt: n })
    setDraft(null)
  }

  return (
    <div
      className={cn('flex flex-col gap-2.5 text-sm', disabled && 'opacity-50')}
      data-testid="random-rules"
    >
      <label className="flex items-center gap-3">
        <Switch
          checked={odds === 'limits'}
          disabled={disabled}
          onCheckedChange={(on) => onChange({ odds: on ? 'limits' : 'equal' })}
          data-testid="random-odds-limits"
        />
        <span>Prefer agents with more limit left</span>
      </label>
      <div className="flex items-center gap-3">
        <Switch
          checked={skipAt !== null}
          disabled={disabled}
          aria-label="Skip agents near their limit"
          onCheckedChange={(on) => onChange({ skipAt: on ? lastPercent : null })}
          data-testid="random-skip"
        />
        <span className="flex flex-wrap items-center gap-1.5">
          Skip agents at
          <Input
            type="number"
            min={1}
            max={100}
            aria-label="Percent of a limit used"
            value={draft ?? String(lastPercent)}
            disabled={disabled || skipAt === null}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
            }}
            className="h-7 w-16 px-2"
            data-testid="random-skip-percent"
          />
          % of a limit
        </span>
      </div>
    </div>
  )
}
