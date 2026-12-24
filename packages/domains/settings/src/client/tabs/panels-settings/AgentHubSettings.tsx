import { useState } from 'react'
import { Check, Hand, MoonStar, Rocket, RotateCcw, Zap, type LucideIcon } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  toast
} from '@slayzone/ui'
import {
  AGENT_STARTUP_SETTING,
  DEFAULT_AGENT_STARTUP_MODE,
  parseAgentStartupMode,
  type AgentStartupMode
} from '@slayzone/terminal-contracts'
import { useAgents } from '@slayzone/terminal'
import { useTRPC } from '../../trpc'
import { useDefaultAgent } from '../use-default-agent'
import { useProviderUsage } from '../use-provider-usage'
import { parseDefaultAgent } from '@slayzone/settings-core/default-agent'
import { OverrideCount } from '../../view/OverrideCount'
import { NewTaskAgentCard } from '../NewTaskAgentCard'
import { SettingsCard } from '../SettingsCard'

const WARM_POOL =
  'Keeps one Claude Code booted in the background per project with open tabs, so new tasks start instantly.'

/** `description` shows beside the Select; `detail` (its tooltip) says it in full. */
const AGENT_STARTUP_OPTIONS: Array<{
  value: AgentStartupMode
  label: string
  icon: LucideIcon
  description: string
  detail: string
}> = [
  {
    value: 'manual',
    label: 'Manual',
    icon: Hand,
    description: 'Every agent waits for you to click Start',
    detail: 'Every agent waits for you to click Start.'
  },
  {
    value: 'auto',
    label: 'Auto',
    icon: RotateCcw,
    description: 'Agents running at quit start again; new tasks start at once',
    detail: `Agents that were running when the app closed start again, and new tasks start at once. Agents that were stopped or closed while idle wait for Start. ${WARM_POOL}`
  },
  {
    value: 'instant',
    label: 'Instant',
    icon: Zap,
    description: 'Every agent starts as soon as you open its task',
    detail: `Every agent starts when you open its task. ${WARM_POOL}`
  }
]

/**
 * A hub's agent defaults: read by the hub's own server code (task create,
 * the warm pool and boot restore, the idle-close sweep — `scope.ts` `hub` keys), so
 * they render on a hub page and edit that hub. Owns its own reads (the
 * terminal panel's `usePanelSettings` is the default hub's, for this client's UI).
 */
export function AgentHubSettings() {
  const trpc = useTRPC()
  const { modes } = useAgents()
  const { defaultAgentId, setDefaultAgentId } = useDefaultAgent()
  const usage = useProviderUsage(parseDefaultAgent(defaultAgentId).kind === 'random')
  const startupQuery = useQuery(trpc.settings.get.queryOptions({ key: AGENT_STARTUP_SETTING }))
  const autoCloseQuery = useQuery(
    trpc.settings.get.queryOptions({ key: 'terminal_auto_close_idle' })
  )
  const idleValueQuery = useQuery(
    trpc.settings.get.queryOptions({ key: 'terminal_idle_close_value' })
  )
  const idleUnitQuery = useQuery(
    trpc.settings.get.queryOptions({ key: 'terminal_idle_close_unit' })
  )
  const { mutate } = useMutation(
    trpc.settings.set.mutationOptions({
      onError: (err) => toast.error(`Could not save: ${err.message}`)
    })
  )
  const setSetting = (key: string, value: string): void => mutate({ key, value })

  const [agentStartupMode, setAgentStartupMode] = useState<AgentStartupMode>(
    DEFAULT_AGENT_STARTUP_MODE
  )
  const [terminalAutoCloseIdle, setTerminalAutoCloseIdle] = useState(false)
  const [terminalIdleCloseValue, setTerminalIdleCloseValue] = useState('30')
  const [terminalIdleCloseUnit, setTerminalIdleCloseUnit] = useState('minutes')

  // Each new stored value re-seeds its control (which local edits override in
  // between) — adjusted while rendering, one block per setting.
  const [seenStartup, setSeenStartup] = useState<typeof startupQuery.data>()
  if (startupQuery.data !== seenStartup) {
    setSeenStartup(startupQuery.data)
    if (startupQuery.data !== undefined)
      setAgentStartupMode(parseAgentStartupMode(startupQuery.data))
  }
  const [seenAutoClose, setSeenAutoClose] = useState<typeof autoCloseQuery.data>()
  if (autoCloseQuery.data !== seenAutoClose) {
    setSeenAutoClose(autoCloseQuery.data)
    if (autoCloseQuery.data !== undefined) setTerminalAutoCloseIdle(autoCloseQuery.data === '1')
  }
  const [seenIdleValue, setSeenIdleValue] = useState<typeof idleValueQuery.data>()
  if (idleValueQuery.data !== seenIdleValue) {
    setSeenIdleValue(idleValueQuery.data)
    if (idleValueQuery.data) setTerminalIdleCloseValue(idleValueQuery.data)
  }
  const [seenIdleUnit, setSeenIdleUnit] = useState<typeof idleUnitQuery.data>()
  if (idleUnitQuery.data !== seenIdleUnit) {
    setSeenIdleUnit(idleUnitQuery.data)
    if (idleUnitQuery.data) setTerminalIdleCloseUnit(idleUnitQuery.data)
  }

  const commitIdleValue = () => {
    const n = Math.max(1, Math.floor(Number(terminalIdleCloseValue) || 30))
    const v = String(n)
    setTerminalIdleCloseValue(v)
    setSetting('terminal_idle_close_value', v)
  }

  return (
    <div className="space-y-4">
      <NewTaskAgentCard
        value={defaultAgentId}
        onChange={setDefaultAgentId}
        modes={modes}
        usage={usage}
        badge={<OverrideCount settingKey="default_agent_id" />}
      />

      <SettingsCard
        icon={<Rocket />}
        title="Agent startup"
        description="When a task's agent starts without you clicking Start"
        badge={<OverrideCount settingKey={AGENT_STARTUP_SETTING} />}
        testId="agent-startup-card"
      >
        <div
          role="radiogroup"
          aria-label="Agent startup"
          className="grid grid-cols-1 gap-2 md:grid-cols-3"
          data-testid="agent-startup-mode"
        >
          {AGENT_STARTUP_OPTIONS.map((o) => {
            const selected = agentStartupMode === o.value
            const Icon = o.icon
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={selected}
                title={o.detail}
                data-testid={`agent-startup-mode-${o.value}`}
                onClick={() => {
                  setAgentStartupMode(o.value)
                  setSetting(AGENT_STARTUP_SETTING, o.value)
                }}
                className={cn(
                  'flex flex-col items-start gap-2 rounded-lg border p-3 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected
                    ? 'border-primary bg-surface-2 ring-1 ring-primary'
                    : 'border-border hover:border-ring hover:bg-accent/30'
                )}
              >
                <span className="flex w-full items-center gap-2">
                  <Icon
                    className={cn('size-4', selected ? 'text-foreground' : 'text-muted-foreground')}
                  />
                  <span className="flex-1 text-sm font-medium text-foreground">{o.label}</span>
                  {selected && <Check className="size-3.5 text-foreground" />}
                </span>
                <span className="text-xs text-muted-foreground">{o.description}</span>
              </button>
            )
          })}
        </div>
      </SettingsCard>

      <SettingsCard
        icon={<MoonStar />}
        title="Close idle agents"
        description="Frees memory. Reopen from the Start screen and the conversation resumes. Other terminals stay open."
        testId="agent-idle-close-card"
        action={
          <Switch
            checked={terminalAutoCloseIdle}
            aria-label="Close idle agents"
            data-testid="agent-auto-close-idle"
            onCheckedChange={(c) => {
              setTerminalAutoCloseIdle(c)
              setSetting('terminal_auto_close_idle', c ? '1' : '0')
            }}
          />
        }
      >
        {terminalAutoCloseIdle && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>Close an agent after</span>
            <Input
              type="number"
              min={1}
              aria-label="Idle timeout"
              value={terminalIdleCloseValue}
              onChange={(e) => setTerminalIdleCloseValue(e.target.value)}
              onBlur={commitIdleValue}
              className="h-8 w-20 text-foreground"
            />
            <Select
              value={terminalIdleCloseUnit}
              onValueChange={(u) => {
                setTerminalIdleCloseUnit(u)
                setSetting('terminal_idle_close_unit', u)
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-28 text-foreground"
                aria-label="Idle timeout unit"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="seconds">seconds</SelectItem>
                <SelectItem value="minutes">minutes</SelectItem>
                <SelectItem value="hours">hours</SelectItem>
              </SelectContent>
            </Select>
            <span>idle</span>
          </div>
        )}
      </SettingsCard>
    </div>
  )
}
