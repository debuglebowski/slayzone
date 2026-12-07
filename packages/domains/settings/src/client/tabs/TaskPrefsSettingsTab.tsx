import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  COMPLETE_ENTER_ACTION_SETTING,
  COMPLETE_PINNED_OPTIONS,
  COMPLETE_PINNED_SETTING,
  COMPLETE_SUBTASKS_SETTING,
  parseCompleteEnterAction,
  parseCompletePinnedDefault,
  parseCompleteSubtasksDefault,
  type CompleteEnterAction,
  type CompletePinnedDefault,
  type CompleteSubtasksDefault
} from '@slayzone/task-contracts'
import { SegmentedControl } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { SettingsTabIntro } from './SettingsTabIntro'

const SUBTASK_DEFAULTS: ReadonlyArray<readonly [CompleteSubtasksDefault, string]> = [
  ['ask', 'Ask'],
  ['task', 'Task only'],
  ['all', 'With all subtasks']
]
const ENTER_ACTIONS: ReadonlyArray<readonly [CompleteEnterAction, string]> = [
  ['with', 'With subtasks'],
  ['only', 'Task only']
]

/** One of the user's own settings: its stored string (undefined until loaded) and a setter. */
function useSetting(key: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { data } = useQuery(trpc.settings.get.queryOptions({ key }))
  const { mutate } = useMutation(
    trpc.settings.set.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.settings.get.queryKey({ key }) })
    })
  )
  return { data, set: (value: string) => mutate({ key, value }) }
}

/** Preferences → Tasks: what completing a task does (the Complete dialog's Settings). */
export function TaskPrefsSettingsTab() {
  const subtasks = useSetting(COMPLETE_SUBTASKS_SETTING)
  const enter = useSetting(COMPLETE_ENTER_ACTION_SETTING)
  const pinned = useSetting(COMPLETE_PINNED_SETTING)

  return (
    <div className="space-y-6">
      <SettingsTabIntro
        title="Tasks"
        description="What happens when you complete a task. Agents and the CLI never ask."
      />
      <Row
        label="Completing a task with open subtasks"
        hint="Ask lets you pick which subtasks to complete with it."
      >
        <SegmentedControl
          label="Completing a task with open subtasks"
          value={parseCompleteSubtasksDefault(subtasks.data)}
          options={SUBTASK_DEFAULTS}
          onChange={subtasks.set}
          testIdPrefix="settings-complete-subtasks"
        />
      </Row>
      <Row label="Enter in the Complete dialog" hint="⌥Enter does the other.">
        <SegmentedControl
          label="Enter in the Complete dialog"
          value={parseCompleteEnterAction(enter.data)}
          options={ENTER_ACTIONS}
          onChange={enter.set}
          testIdPrefix="settings-complete-enter"
        />
      </Row>
      <Row
        label="Completing a pinned task"
        hint="Pinned tasks stay in the sidebar, even when done."
      >
        <SegmentedControl
          label="Completing a pinned task"
          value={parseCompletePinnedDefault(pinned.data)}
          options={COMPLETE_PINNED_OPTIONS}
          onChange={(v: CompletePinnedDefault) => pinned.set(v)}
          testIdPrefix="settings-complete-pinned"
        />
      </Row>
    </div>
  )
}

function Row({
  label,
  hint,
  children
}: {
  label: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-6">
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium">{label}</div>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  )
}
