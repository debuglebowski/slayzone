import { useState } from 'react'
import { Check, Dices, Plus } from 'lucide-react'
import {
  cn,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@slayzone/ui'
import { getModeLabel, groupAgents } from '@slayzone/terminal'
import type { AgentDefinition } from '@slayzone/terminal-contracts'
import {
  FALLBACK_AGENT_ID,
  formatDefaultAgent,
  parseDefaultAgent,
  RANDOM_DEFAULTS,
  type DefaultAgentSetting,
  type RandomRules
} from '@slayzone/settings-core/default-agent'
import { RandomRulesControls } from './RandomRulesControls'

/**
 * The agents the picker offers: the enabled ones, plus any the setting names (a
 * disabled agent stays visible while it is picked or in the pool), in their order.
 */
export function pickerAgents(
  modes: readonly AgentDefinition[],
  setting: DefaultAgentSetting
): AgentDefinition[] {
  const named = new Set(setting.kind === 'agent' ? [setting.agentId] : setting.pool)
  return modes
    .filter((m) => m.enabled || named.has(m.id))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/** How the setting reads: the agent's label, or `Random: <labels of the pool>`. */
export function defaultAgentLabel(
  value: string | null | undefined,
  modes: readonly { id: string; label: string }[]
): string {
  const labelOf = (id: string) => {
    const m = modes.find((x) => x.id === id)
    return m ? getModeLabel(m) : id
  }
  const setting = parseDefaultAgent(value)
  if (setting.kind === 'agent') return labelOf(setting.agentId)
  return `Random: ${setting.pool.map(labelOf).join(', ')}`
}

/**
 * The pool after checking (`on`) or unchecking `id`, in the agents' display order
 * (ids no longer listed keep their place at the end). Null: the change would empty
 * the pool, which Random cannot be.
 */
export function togglePool(
  pool: readonly string[],
  id: string,
  on: boolean,
  order: readonly string[]
): string[] | null {
  const next = new Set(pool)
  if (on) next.add(id)
  else next.delete(id)
  if (next.size === 0) return null
  const listed = order.filter((x) => next.has(x))
  return [...listed, ...[...next].filter((x) => !order.includes(x))]
}

/**
 * The editing state behind both default-agent controls: the parsed setting, the
 * agents offered, and the edits (mode switch, pool toggle, random rules) as raw
 * setting values. Switching One agent ↔ Random brings back what each side had.
 */
export function useDefaultAgentEditor(
  value: string,
  onChange: (value: string) => void,
  modes: readonly AgentDefinition[]
) {
  const setting = parseDefaultAgent(value)
  // The last random value and agent seen, so switching One agent ↔ Random brings each back.
  const [lastRandom, setLastRandom] = useState<string | null>(
    setting.kind === 'random' ? value : null
  )
  if (setting.kind === 'random' && value !== lastRandom) setLastRandom(value)
  const [lastAgent, setLastAgent] = useState<string | null>(
    setting.kind === 'agent' ? setting.agentId : null
  )
  if (setting.kind === 'agent' && setting.agentId !== lastAgent) setLastAgent(setting.agentId)
  const agents = pickerAgents(modes, setting)
  const { builtin, custom } = groupAgents(agents)
  const order = agents.map((m) => m.id)

  const setMode = (mode: 'one' | 'random') => {
    if (mode === (setting.kind === 'random' ? 'random' : 'one')) return
    if (mode === 'random') {
      const pool = setting.kind === 'agent' ? [setting.agentId] : []
      onChange(lastRandom ?? formatDefaultAgent({ kind: 'random', pool, ...RANDOM_DEFAULTS }))
      return
    }
    const pool = setting.kind === 'random' ? setting.pool : []
    onChange(lastAgent ?? pool[0] ?? FALLBACK_AGENT_ID)
  }

  /** Adds `id` to the pool or takes it out; the last one cannot go. */
  const togglePoolAgent = (id: string) => {
    if (setting.kind !== 'random') return
    const pool = togglePool(setting.pool, id, !setting.pool.includes(id), order)
    if (pool) onChange(formatDefaultAgent({ ...setting, pool }))
  }
  const setRules = (rules: Partial<RandomRules>) => {
    if (setting.kind === 'random') onChange(formatDefaultAgent({ ...setting, ...rules }))
  }
  return { setting, agents, builtin, custom, setMode, togglePoolAgent, setRules }
}

/**
 * The default agent control (`default_agent_id`): One agent (a Select) or Random (a
 * chip per agent for the pool new tasks pick from, and how it picks). Edits the raw setting value; the
 * pool can never be emptied (its last chip is locked). Used by the hub's Agents page
 * and a project's own override.
 */
export function DefaultAgentPicker({
  value,
  onChange,
  modes,
  disabled = false,
  triggerClassName,
  testId,
  ariaLabel
}: {
  /** The stored setting (`codex`, `random:codex,claude-chat`). */
  value: string
  onChange: (value: string) => void
  modes: readonly AgentDefinition[]
  disabled?: boolean
  triggerClassName?: string
  testId?: string
  ariaLabel?: string
}) {
  const { setting, agents, builtin, custom, setMode, togglePoolAgent, setRules } =
    useDefaultAgentEditor(value, onChange, modes)

  return (
    <div
      className="flex flex-col items-start gap-3"
      data-testid={testId ? `${testId}-picker` : undefined}
    >
      <SegmentedControl
        label={ariaLabel ?? 'Default agent'}
        value={setting.kind === 'random' ? 'random' : 'one'}
        options={[
          ['one', 'One agent'],
          [
            'random',
            <span key="random" className="inline-flex items-center gap-1">
              <Dices className="size-3.5" />
              Random
            </span>
          ]
        ]}
        onChange={setMode}
        disabled={disabled ? ['one', 'random'] : undefined}
        testIdPrefix="default-agent"
      />
      {setting.kind === 'agent' ? (
        <Select value={setting.agentId} onValueChange={onChange} disabled={disabled}>
          <SelectTrigger
            className={cn('min-w-44 max-w-sm', triggerClassName)}
            data-testid={testId}
            aria-label={ariaLabel}
          >
            <SelectValue>{defaultAgentLabel(value, modes)}</SelectValue>
          </SelectTrigger>
          <SelectContent
            position="popper"
            align="start"
            className="min-w-[var(--radix-select-trigger-width)] max-h-none"
          >
            {builtin.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {getModeLabel(m)}
              </SelectItem>
            ))}
            {custom.length > 0 && builtin.length > 0 && <SelectSeparator />}
            {custom.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {getModeLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <div
          role="group"
          aria-label="Random pool"
          className="flex flex-wrap gap-1.5"
          data-testid="default-agent-pool"
        >
          {agents.map((m) => {
            const checked = setting.pool.includes(m.id)
            const last = checked && setting.pool.length === 1
            return (
              <button
                key={m.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={disabled || last}
                title={last ? 'Random needs at least one agent' : undefined}
                onClick={() => togglePoolAgent(m.id)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
                  checked
                    ? 'border-primary bg-surface-3 text-foreground'
                    : 'border-dashed border-border text-muted-foreground hover:text-foreground',
                  disabled && 'opacity-50'
                )}
                data-testid={`default-agent-pool-${m.id}`}
              >
                {checked ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
                {getModeLabel(m)}
              </button>
            )
          })}
        </div>
      )}
      {setting.kind === 'random' && (
        <RandomRulesControls rules={setting} onChange={setRules} disabled={disabled} />
      )}
    </div>
  )
}
