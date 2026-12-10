import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@slayzone/ui'
import { describeSnoozeWatchState, type SnoozeWatchState } from '@slayzone/task-contracts'
import { resolveColumns, type ColumnConfig } from '@slayzone/workflow'

/** A state as a Select value: `category:completed`, `status:<column id>`, `agent:stopped`. */
type StateKey = string
const keyOf = (state: SnoozeWatchState): StateKey =>
  state.kind === 'status'
    ? `status:${state.status}`
    : state.kind === 'category'
      ? `category:${state.category}`
      : `agent:${state.agent}`
function stateOf(key: StateKey): SnoozeWatchState {
  const at = key.indexOf(':')
  const kind = key.slice(0, at)
  const value = key.slice(at + 1)
  if (kind === 'status') return { kind: 'status', status: value }
  if (kind === 'category') return { kind: 'category', category: value as 'completed' }
  return { kind: 'agent', agent: value as 'stopped' }
}

/** What a new wait waits for until the user says otherwise: the task being done. */
export const DEFAULT_WATCH_STATE: SnoozeWatchState = { kind: 'category', category: 'completed' }

const AGENT_STATES: ReadonlyArray<SnoozeWatchState & { kind: 'agent' }> = [
  { kind: 'agent', agent: 'stopped' },
  { kind: 'agent', agent: 'needs-you' },
  { kind: 'agent', agent: 'running' }
]

interface WatchStateSelectProps {
  value: SnoozeWatchState
  onChange: (state: SnoozeWatchState) => void
  /** The watched task's project columns (its statuses). */
  columns: ColumnConfig[] | null | undefined
  ariaLabel: string
  className?: string
}

/**
 * The state a task is waited for: done, one of its project's statuses, or where its
 * agent stands. Shared by snoozing until a task and by "blocked by" links.
 */
export function WatchStateSelect({
  value,
  onChange,
  columns,
  ariaLabel,
  className
}: WatchStateSelectProps): React.JSX.Element {
  return (
    <Select value={keyOf(value)} onValueChange={(key) => onChange(stateOf(key))}>
      <SelectTrigger size="sm" aria-label={ariaLabel} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={keyOf(DEFAULT_WATCH_STATE)}>is done</SelectItem>
        <SelectGroup>
          <SelectLabel>Status</SelectLabel>
          {resolveColumns(columns).map((c) => (
            <SelectItem key={c.id} value={`status:${c.id}`}>
              is in {c.label}
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>Agent</SelectLabel>
          {AGENT_STATES.map((s) => (
            <SelectItem key={s.agent} value={keyOf(s)}>
              {describeSnoozeWatchState(s)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
