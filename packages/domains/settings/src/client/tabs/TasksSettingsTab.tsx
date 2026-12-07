import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Label, Switch, toast } from '@slayzone/ui'
import {
  PR_MERGE_MARKS_DONE_SETTING,
  PR_STATUS_MAPPING_SETTING,
  parsePrMergeMarksDone,
  parsePrStatusMapping,
  serializePrStatusMapping,
  type PrStatusMapping
} from '@slayzone/task-contracts'
import { useTRPC } from '../trpc'
import { OverrideCount } from '../view/OverrideCount'
import { PrStatusMappingEditor } from '../view/PrStatusMappingEditor'
import { SettingsTabIntro } from './SettingsTabIntro'

/**
 * The hub's task settings: what applies to every project's tasks unless a project
 * sets its own (the project's Tasks tab shows the same settings per project).
 */
export function TasksSettingsTab() {
  return (
    <>
      <SettingsTabIntro
        title="Tasks"
        description="What happens to tasks across this hub's projects — like moving a task when its pull request changes."
      />
      <PullRequestHubSettings />
    </>
  )
}

/**
 * What a task's pull request does to the task — read by the hub's own PR watcher
 * (worktrees `pr-merge-done-watcher.ts`), so it edits the hub this page scopes to:
 * the switch (on by default; its key kept from when merged → done was the only move)
 * and where each PR phase moves the task. A project may set its own value of either
 * (its Tasks tab).
 */
function PullRequestHubSettings() {
  const trpc = useTRPC()
  const [marksDone, setMarksDone] = useState(true)
  const marksDoneQuery = useQuery(
    trpc.settings.get.queryOptions({ key: PR_MERGE_MARKS_DONE_SETTING })
  )
  const { mutate: setSetting } = useMutation(
    trpc.settings.set.mutationOptions({
      onError: (err) => toast.error(`Could not save: ${err.message}`)
    })
  )

  const [seenMarksDone, setSeenMarksDone] = useState<typeof marksDoneQuery.data>()
  if (marksDoneQuery.data !== seenMarksDone) {
    setSeenMarksDone(marksDoneQuery.data)
    if (marksDoneQuery.data !== undefined) setMarksDone(parsePrMergeMarksDone(marksDoneQuery.data))
  }

  const [mapping, setMapping] = useState<PrStatusMapping>(() => parsePrStatusMapping(null))
  const mappingQuery = useQuery(trpc.settings.get.queryOptions({ key: PR_STATUS_MAPPING_SETTING }))
  const [seenMapping, setSeenMapping] = useState<typeof mappingQuery.data>()
  if (mappingQuery.data !== seenMapping) {
    setSeenMapping(mappingQuery.data)
    if (mappingQuery.data !== undefined) setMapping(parsePrStatusMapping(mappingQuery.data))
  }

  return (
    <div className="space-y-3">
      <Label className="text-base font-semibold">Pull requests</Label>
      <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
        <span className="flex flex-col items-start gap-1">
          <span className="text-sm">Move tasks with their pull request</span>
          <OverrideCount settingKey={PR_MERGE_MARKS_DONE_SETTING} />
        </span>
        <div className="flex items-center gap-2">
          <Switch
            checked={marksDone}
            data-testid="pr-merge-marks-done"
            onCheckedChange={(enabled) => {
              setMarksDone(enabled)
              setSetting({ key: PR_MERGE_MARKS_DONE_SETTING, value: enabled ? '1' : '0' })
            }}
          />
          <span className="text-xs text-muted-foreground">
            When a task's pull request changes — in the app, on GitHub or by auto-merge — move the
            task as mapped below (merged → its done column). Checked every few minutes; a card you
            move by hand stays until the PR's next change, and a task you reopen stays open.
          </span>
        </div>
      </div>
      <div className="grid grid-cols-[220px_minmax(0,1fr)] items-start gap-4">
        <span className="flex flex-col items-start gap-1">
          <span className="text-sm">When the PR is…</span>
          <OverrideCount settingKey={PR_STATUS_MAPPING_SETTING} />
        </span>
        <div className="max-w-lg space-y-2" data-testid="pr-status-mapping">
          <PrStatusMappingEditor
            mapping={mapping}
            columns={null}
            disabled={!marksDone}
            onChange={(next) => {
              setMapping(next)
              setSetting({
                key: PR_STATUS_MAPPING_SETTING,
                value: serializePrStatusMapping(next) ?? '{}'
              })
            }}
          />
          <p className="text-xs text-muted-foreground">
            Columns are matched per project by id or name; a project without the column is left
            alone.
          </p>
        </div>
      </div>
    </div>
  )
}
