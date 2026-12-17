/**
 * Backlinks: the tasks whose description or reports mention this one (`task.mentions`,
 * a reference like `task:1a2b3c4d`). Each as its task chip and the line that mentions
 * it. Nothing when none does, or on a hub too old to search.
 *
 * @module task/client/MentionedInCard
 */
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { Ref, RefText } from '@slayzone/refs/client'
import type { Task } from '@slayzone/task-contracts'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import { useTRPC, useTRPCClient } from './trpc'

const SHOWN = 8

export function MentionedInCard({ task }: { task: Task }): React.JSX.Element | null {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const { data } = useQuery({
    queryKey: [...trpc.task.mentions.queryKey({ taskId: task.id })],
    staleTime: 30_000,
    queryFn: async () =>
      (await hubFeatureOrThrow(client, 'refs'))
        ? client.task.mentions.query({ taskId: task.id })
        : []
  })
  // One row per mentioning task: its newest mention.
  const seen = new Set<string>()
  const mentions = (data ?? []).filter((m) => !seen.has(m.taskId) && !!seen.add(m.taskId))
  if (mentions.length === 0) return null
  return (
    <div className="space-y-1.5" data-testid="mentioned-in">
      <span className="block text-sm text-muted-foreground">Mentioned in</span>
      {mentions.slice(0, SHOWN).map((m) => (
        <div key={m.taskId} className="min-w-0 space-y-0.5">
          <Ref
            target={{ kind: 'task', ref: m.taskId }}
            label={null}
            fallback={<span className="text-xs text-muted-foreground">A task</span>}
          />
          <p className="line-clamp-2 text-xs text-muted-foreground">
            <RefText text={m.text} />
          </p>
        </div>
      ))}
      {mentions.length > SHOWN && (
        <p className="text-xs text-muted-foreground">+{mentions.length - SHOWN} more</p>
      )}
    </div>
  )
}
