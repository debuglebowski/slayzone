import { useState, type ReactNode } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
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
import { OverrideCount } from '../../view/OverrideCount'
import { DefaultAgentPicker } from '../DefaultAgentPicker'

const WARM_POOL =
  'Keeps one Claude Code booted in the background per project with open tabs, so new tasks start instantly.'

/** `description` shows beside the Select; `detail` (its tooltip) says it in full. */
const AGENT_STARTUP_OPTIONS: Array<{
  value: AgentStartupMode
  label: string
  description: string
  detail: string
}> = [
  {
    value: 'manual',
    label: 'Manual',
    description: 'Every agent waits for Start',
    detail: 'Every agent waits for you to click Start.'
  },
  {
    value: 'auto',
    label: 'Auto',
    description: 'Running agents restart, new tasks start at once',
    detail: `Agents that were running when the app closed start again, and new tasks start at once. Agents that were stopped or closed while idle wait for Start. ${WARM_POOL}`
  },
  {
    value: 'instant',
    label: 'Instant',
    description: 'Every agent starts when its task opens',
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
    <>
      <section className="space-y-1" data-testid="agents-new-tasks">
        <h3 className="text-base font-semibold">New tasks</h3>
        <div className="divide-y divide-border">
          <SettingRow label="Agent" settingKey="default_agent_id">
            <DefaultAgentPicker
              value={defaultAgentId}
              onChange={setDefaultAgentId}
              modes={modes}
              testId="default-agent-select"
              ariaLabel="Default agent"
            />
          </SettingRow>
        </div>
      </section>
      <section className="space-y-1" data-testid="agents-behaviour">
        <h3 className="text-base font-semibold">Behaviour</h3>
        <div className="divide-y divide-border">
          <SettingRow label="Agent startup" settingKey={AGENT_STARTUP_SETTING}>
            <div className="flex items-center gap-3">
              <Select
                value={agentStartupMode}
                onValueChange={(v) => {
                  const next = parseAgentStartupMode(v)
                  setAgentStartupMode(next)
                  setSetting(AGENT_STARTUP_SETTING, next)
                }}
              >
                <SelectTrigger className="w-32 shrink-0" data-testid="agent-startup-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {AGENT_STARTUP_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span
                className="text-xs text-muted-foreground"
                title={AGENT_STARTUP_OPTIONS.find((o) => o.value === agentStartupMode)?.detail}
              >
                {AGENT_STARTUP_OPTIONS.find((o) => o.value === agentStartupMode)?.description}
              </span>
            </div>
          </SettingRow>
          <SettingRow label="Close idle agents">
            <div
              className="flex h-9 items-center gap-3"
              title="Frees memory. Reopen from the Start screen; the conversation resumes. Other terminals are never closed."
            >
              <Switch
                checked={terminalAutoCloseIdle}
                aria-label="Close idle agents"
                data-testid="agent-auto-close-idle"
                onCheckedChange={(c) => {
                  setTerminalAutoCloseIdle(c)
                  setSetting('terminal_auto_close_idle', c ? '1' : '0')
                }}
              />
              {terminalAutoCloseIdle && (
                <>
                  <span className="text-sm text-muted-foreground">after</span>
                  <Input
                    type="number"
                    min={1}
                    aria-label="Idle timeout"
                    value={terminalIdleCloseValue}
                    onChange={(e) => setTerminalIdleCloseValue(e.target.value)}
                    onBlur={commitIdleValue}
                    className="h-8 w-20"
                  />
                  <Select
                    value={terminalIdleCloseUnit}
                    onValueChange={(u) => {
                      setTerminalIdleCloseUnit(u)
                      setSetting('terminal_idle_close_unit', u)
                    }}
                  >
                    <SelectTrigger size="sm" className="w-28" aria-label="Idle timeout unit">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="seconds">Seconds</SelectItem>
                      <SelectItem value="minutes">Minutes</SelectItem>
                      <SelectItem value="hours">Hours</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>
          </SettingRow>
        </div>
      </section>
    </>
  )
}

/** One setting: its label (with the project override count and lock) and its control. */
function SettingRow({
  label,
  settingKey,
  children
}: {
  label: string
  /** A setting projects may override: shows its count and "Lock for projects". */
  settingKey?: string
  children: ReactNode
}) {
  return (
    <div className="grid grid-cols-[180px_minmax(0,1fr)] items-start gap-3 py-3">
      <span className="flex min-h-9 flex-col items-start justify-center gap-1">
        <span className="text-sm text-muted-foreground">{label}</span>
        {settingKey && <OverrideCount settingKey={settingKey} />}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
