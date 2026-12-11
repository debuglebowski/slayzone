import { Sparkles } from 'lucide-react'
import {
  DEFAULT_SMART_WEIGHTS,
  SMART_INPUTS,
  SMART_INPUT_LABELS,
  SMART_PRESETS,
  SMART_WEIGHT_MAX,
  smartPresetOf,
  type SmartInput,
  type SmartWeights,
  type SuperSlaySort,
  type SuperSlaySortField
} from '@slayzone/tabs-state'
import { cn, Popover, PopoverContent, PopoverTrigger, Slider } from '@slayzone/ui'
import { SEG, type RuleEdit, type SortRule } from '../rules/SortRules'

/** What each input weighs, one line. */
const INPUT_HINTS: Record<SmartInput, string> = {
  importance: 'Priority, and a due date coming up',
  quick: 'How little of your time it takes',
  unblocks: 'How long its agent works alone once you answer',
  waited: 'How long it has waited on you'
}

/** The Smart rule's weights (a rule saved without them: Balanced). */
const weightsOf = (rule: SortRule<SuperSlaySortField>): SmartWeights =>
  (rule as SuperSlaySort).weights ?? DEFAULT_SMART_WEIGHTS

/**
 * The Smart rule's "how": its preset (or Custom), opening presets and a slider per
 * input. The settings page's queue preview redraws as they move.
 */
export function SmartRuleHow({
  rule,
  onEdit
}: {
  rule: SortRule<SuperSlaySortField>
  onEdit: (edit: RuleEdit<SuperSlaySortField>) => void
}): React.JSX.Element {
  const weights = weightsOf(rule)
  const preset = smartPresetOf(weights)
  const setWeights = (edit: (w: SmartWeights) => SmartWeights): void =>
    onEdit((r) => ({ ...r, weights: edit(weightsOf(r)) }) as SuperSlaySort)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Smart weights"
          data-testid="sort-rule-smart"
          className={cn(SEG, 'flex-1 justify-start')}
        >
          <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            {SMART_PRESETS.find((p) => p.key === preset)?.label ?? 'Custom'}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3" data-testid="superslay-smart-weights">
        <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Smart preset">
          {SMART_PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              role="radio"
              aria-checked={p.key === preset}
              data-testid={`superslay-smart-preset-${p.key}`}
              onClick={() => setWeights(() => ({ ...p.weights }))}
              className={cn(
                'rounded-md border border-border px-2 py-1.5 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                p.key === preset &&
                  'border-primary bg-primary text-primary-foreground hover:bg-primary'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-col gap-3">
          {SMART_INPUTS.map((k) => (
            <div key={k} data-testid={`superslay-smart-weight-${k}`}>
              <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium">{SMART_INPUT_LABELS[k]}</span>
                <span className="tabular-nums text-muted-foreground">{weights[k]}</span>
              </div>
              <Slider
                aria-label={SMART_INPUT_LABELS[k]}
                min={0}
                max={SMART_WEIGHT_MAX}
                step={1}
                value={[weights[k]]}
                onValueChange={([v]) => setWeights((w) => ({ ...w, [k]: v ?? w[k] }))}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">{INPUT_HINTS[k]}</p>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
