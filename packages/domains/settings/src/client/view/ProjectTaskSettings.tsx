import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  PR_MERGE_MARKS_DONE_SETTING,
  PR_STATUS_MAPPING_SETTING,
  parsePrStatusMapping,
  serializePrStatusMapping
} from '@slayzone/task-contracts'
import { Button, cn, toast } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { ON_OFF_OPTIONS, ProjectOverrideRow } from './ProjectOverrideRow'
import { PrStatusMappingEditor } from './PrStatusMappingEditor'

/**
 * Hub task settings a project may set for itself, shown on the project's Tasks tab
 * under its own task automation. Renders inside the project's hub scope.
 */
export function ProjectTaskSettings({
  projectId,
  columns
}: {
  projectId: string
  /** The project's board: the mapping offers its columns. */
  columns: ColumnConfig[] | null | undefined
}) {
  return (
    <div className="space-y-3" data-testid="project-task-settings">
      <div className="text-sm font-medium">Pull requests</div>
      <div className="divide-y rounded-lg border">
        <ProjectOverrideRow
          projectId={projectId}
          settingKey={PR_MERGE_MARKS_DONE_SETTING}
          label="Move tasks with their pull request"
          help="Move a task as mapped below when its pull request changes (merged → done column). Checked every few minutes; a card you move by hand stays until the PR's next change, and a task you reopen stays open."
          options={ON_OFF_OPTIONS}
          fallback="1"
        />
        <ProjectPrStatusMapping projectId={projectId} columns={columns} />
      </div>
    </div>
  )
}

/**
 * The project's PR phase → column mapping: the hub's (or the defaults) until edited,
 * then the project's own (only what differs from the defaults is stored), until reset.
 */
function ProjectPrStatusMapping({
  projectId,
  columns
}: {
  projectId: string
  columns: ColumnConfig[] | null | undefined
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = PR_STATUS_MAPPING_SETTING
  const effective = useQuery(trpc.settings.effective.queryOptions({ key, projectId }))
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries(trpc.settings.effective.queryFilter()),
      queryClient.invalidateQueries(trpc.settings.overridesOfKey.queryFilter())
    ])
  const onError = (err: { message: string }) => toast.error(`Could not save: ${err.message}`)
  const set = useMutation(
    trpc.settings.setProjectOverride.mutationOptions({ onSuccess: invalidate, onError })
  )
  const clear = useMutation(
    trpc.settings.clearProjectOverride.mutationOptions({ onSuccess: invalidate, onError })
  )
  const data = effective.data
  const own = data?.source === 'project'
  const locked = !!data?.locked
  const mapping = parsePrStatusMapping(data?.value ?? null)
  return (
    <div className="space-y-3 px-4 py-3" data-testid={`project-override-${key}`}>
      <div className="min-w-0 space-y-1">
        <div className="text-sm">When the PR is…</div>
        <div className="text-xs text-muted-foreground">
          Where the task goes for each change of its pull request. Editing sets this project's own
          mapping.
        </div>
        {data && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span
              className={cn(
                'rounded-full border px-2 leading-5',
                own ? 'border-primary/50 text-foreground' : ''
              )}
              data-testid="pr-status-mapping-source"
            >
              {locked
                ? 'Locked by hub'
                : own
                  ? 'Set for this project'
                  : data.source === 'hub'
                    ? 'From hub'
                    : 'Built-in default'}
            </span>
            {own && !locked && (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs text-muted-foreground"
                onClick={() => clear.mutate({ projectId, key })}
                data-testid="pr-status-mapping-reset"
              >
                Reset to hub
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="max-w-lg">
        <PrStatusMappingEditor
          mapping={mapping}
          columns={columns}
          disabled={locked || !data}
          onChange={(next) =>
            set.mutate({ projectId, key, value: serializePrStatusMapping(next) ?? '{}' })
          }
        />
      </div>
    </div>
  )
}
