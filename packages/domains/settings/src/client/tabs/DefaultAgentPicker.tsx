import { useState } from 'react'
import {
  Checkbox,
  cn,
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
  formatDefaultAgent,
  parseDefaultAgent,
  type DefaultAgentSetting
} from '@slayzone/settings-core/default-agent'

/** The Select's value for Random (no agent id can hold `_`-led names). */
const RANDOM = '__random__'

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
 * The default agent control (`default_agent_id`): one agent, or Random with a
 * checkbox per agent for the pool new tasks pick from. Edits the raw setting value;
 * the pool can never be emptied (its last checkbox is locked). Used by the hub's
 * Agents page, the Providers tab and a project's own override.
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
  const setting = parseDefaultAgent(value)
  // The last pool seen, so Random → an agent → Random brings it back.
  const [lastPool, setLastPool] = useState<string[]>(setting.kind === 'random' ? setting.pool : [])
  if (setting.kind === 'random' && setting.pool.join(',') !== lastPool.join(',')) {
    setLastPool(setting.pool)
  }
  const agents = pickerAgents(modes, setting)
  const { builtin, custom } = groupAgents(agents)
  const order = agents.map((m) => m.id)

  const onSelect = (v: string) => {
    if (v !== RANDOM) {
      onChange(v)
      return
    }
    if (setting.kind === 'random') return
    const pool = lastPool.length > 0 ? lastPool : [setting.agentId]
    onChange(formatDefaultAgent({ kind: 'random', pool }))
  }

  return (
    <div className="w-full space-y-2" data-testid={testId ? `${testId}-picker` : undefined}>
      <Select
        value={setting.kind === 'random' ? RANDOM : setting.agentId}
        onValueChange={onSelect}
        disabled={disabled}
      >
        <SelectTrigger
          className={cn('max-w-sm', triggerClassName)}
          data-testid={testId}
          aria-label={ariaLabel}
        >
          <SelectValue>
            {setting.kind === 'random' ? 'Random' : defaultAgentLabel(value, modes)}
          </SelectValue>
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
          <SelectSeparator />
          <SelectItem value={RANDOM} data-testid="default-agent-random">
            Random
          </SelectItem>
        </SelectContent>
      </Select>
      {setting.kind === 'random' && (
        <fieldset className="space-y-2" data-testid="default-agent-pool" disabled={disabled}>
          <legend className="text-xs text-muted-foreground">
            Each new task gets one of these, picked at random when it is created.
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
            {agents.map((m) => {
              const checked = setting.pool.includes(m.id)
              const last = checked && setting.pool.length === 1
              return (
                <label
                  key={m.id}
                  className="flex items-center gap-2 text-sm"
                  title={last ? 'Random needs at least one agent' : undefined}
                >
                  <Checkbox
                    checked={checked}
                    disabled={disabled || last}
                    onCheckedChange={(c) => {
                      const pool = togglePool(setting.pool, m.id, c === true, order)
                      if (pool) onChange(formatDefaultAgent({ kind: 'random', pool }))
                    }}
                    data-testid={`default-agent-pool-${m.id}`}
                  />
                  {getModeLabel(m)}
                </label>
              )
            })}
          </div>
        </fieldset>
      )}
    </div>
  )
}
