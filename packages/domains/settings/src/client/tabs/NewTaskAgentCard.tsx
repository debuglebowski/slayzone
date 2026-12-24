import type { ReactNode } from 'react'
import { Check, Dices, MessageSquare, Sparkles, SquareTerminal } from 'lucide-react'
import { cn, SegmentedControl } from '@slayzone/ui'
import { getModeLabel } from '@slayzone/terminal'
import {
  agentLimits,
  isChatSupported,
  type AgentDefinition,
  type ProviderUsage
} from '@slayzone/terminal-contracts'
import { randomOdds } from '@slayzone/settings-core/default-agent'
import { AgentLogo } from './AgentLogo'
import { useDefaultAgentEditor } from './DefaultAgentPicker'
import { RandomRulesControls } from './RandomRulesControls'
import { SettingsCard } from './SettingsCard'

/** What an agent runs as, for its tile: a chat, a terminal agent, or a plain shell. */
function agentKind(mode: AgentDefinition): 'chat' | 'terminal' | 'shell' {
  if (mode.id === 'terminal') return 'shell'
  return isChatSupported(mode.id) || isChatSupported(mode.type) ? 'chat' : 'terminal'
}

/**
 * The hub's default agent (`default_agent_id`) as a card of agent tiles: One agent
 * picks a tile, Random checks the tiles of the pool and shows each one's odds right now,
 * as the hub's pick works them out from `usage` (the agents' usage limits).
 * `badge` sits beside the title (the project override count).
 */
export function NewTaskAgentCard({
  value,
  onChange,
  modes,
  usage,
  badge
}: {
  value: string
  onChange: (value: string) => void
  modes: readonly AgentDefinition[]
  usage: readonly ProviderUsage[]
  badge?: ReactNode
}) {
  const { setting, agents, setMode, togglePoolAgent, setRules } = useDefaultAgentEditor(
    value,
    onChange,
    modes
  )
  const random = setting.kind === 'random'
  const pool = random ? setting.pool.filter((id) => agents.some((m) => m.id === id)) : []
  const limits = agentLimits(
    agents.map((m) => m.id),
    usage
  )
  const odds = random
    ? randomOdds(
        setting,
        modes.filter((m) => m.enabled).map((m) => m.id),
        limits
      )
    : null
  const labelOf = (id: string) => {
    const m = agents.find((x) => x.id === id)
    return m ? getModeLabel(m) : id
  }

  return (
    <SettingsCard
      icon={<Sparkles />}
      title="New tasks"
      testId="default-agent-select-picker"
      description={
        <p data-testid="default-agent-summary">
          {random ? (
            <>
              Each new task gets one of{' '}
              <span className="font-medium text-foreground">
                {pool.length} {pool.length === 1 ? 'agent' : 'agents'}
              </span>
              , picked at random
            </>
          ) : (
            <>
              Every new task starts with{' '}
              <span className="font-medium text-foreground">
                {setting.kind === 'agent' ? labelOf(setting.agentId) : ''}
              </span>
            </>
          )}
        </p>
      }
      badge={badge}
      action={
        <SegmentedControl
          label="Default agent"
          value={random ? 'random' : 'one'}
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
          testIdPrefix="default-agent"
        />
      }
    >
      <div
        role={random ? 'group' : 'radiogroup'}
        aria-label={random ? 'Random pool' : 'Default agent'}
        className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2"
        data-testid={random ? 'default-agent-pool' : 'default-agent-select'}
      >
        {agents.map((m) => {
          const kind = agentKind(m)
          const selected = random ? pool.includes(m.id) : setting.agentId === m.id
          const limit = random ? limits[m.id] : undefined
          const last = random && selected && pool.length === 1
          return (
            <button
              key={m.id}
              type="button"
              role={random ? 'checkbox' : 'radio'}
              aria-checked={selected}
              disabled={last}
              title={last ? 'Random needs at least one agent' : undefined}
              onClick={() => (random ? togglePoolAgent(m.id) : onChange(m.id))}
              data-testid={random ? `default-agent-pool-${m.id}` : `default-agent-option-${m.id}`}
              className={cn(
                'group relative flex items-center gap-3 rounded-lg border p-3 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
                selected
                  ? 'border-primary bg-surface-2 ring-1 ring-primary'
                  : 'border-border hover:border-ring hover:bg-accent/30'
              )}
            >
              <AgentLogo mode={m} className={cn(!selected && 'opacity-80')} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">
                  {getModeLabel(m)}
                </span>
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  {kind === 'chat' ? (
                    <MessageSquare className="size-3" />
                  ) : (
                    <SquareTerminal className="size-3" />
                  )}
                  {kind === 'chat' ? 'Chat' : kind === 'shell' ? 'Shell' : 'Terminal'}
                  {random && selected && (
                    <span
                      className="ml-auto pl-2 font-medium tabular-nums text-foreground"
                      data-testid={`default-agent-odds-${m.id}`}
                    >
                      {Math.round((odds?.get(m.id) ?? 0) * 100)}%
                    </span>
                  )}
                </span>
                {limit && (
                  <span
                    className={cn(
                      'block truncate text-[11px] tabular-nums text-muted-foreground',
                      setting.kind === 'random' &&
                        setting.skipAt !== null &&
                        limit.used >= setting.skipAt &&
                        'text-destructive'
                    )}
                    data-testid={`default-agent-limit-${m.id}`}
                  >
                    {limit.label} limit {Math.round(limit.used)}% used
                  </span>
                )}
              </span>
              <span
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center border transition-colors',
                  random ? 'rounded-[4px]' : 'rounded-full',
                  selected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-input group-hover:border-ring'
                )}
                aria-hidden="true"
              >
                {selected &&
                  (random ? (
                    <Check className="size-3" />
                  ) : (
                    <span className="size-1.5 rounded-full bg-primary-foreground" />
                  ))}
              </span>
            </button>
          )
        })}
      </div>
      {setting.kind === 'random' && (
        <div className="mt-4">
          <RandomRulesControls rules={setting} onChange={setRules} />
        </div>
      )}
    </SettingsCard>
  )
}
