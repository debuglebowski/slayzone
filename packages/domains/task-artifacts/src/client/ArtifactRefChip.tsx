import { createElement } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { RefChip, resolveIdRef, useRefScope, type RefRendererProps } from '@slayzone/refs/client'
import type { TaskArtifact } from '@slayzone/task-contracts'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import { getArtifactIcon } from './ArtifactsPanel.utils'
import { useTRPC, useTRPCClient } from './trpc'

/**
 * An artifact reference as a chip (`@slayzone/refs`): its type's icon and its title; a
 * click opens it in its task's artifacts panel. Resolved among the scope task's own
 * artifacts first (the list its panel and chat already read), else by the hub
 * (`artifacts.resolveRef`: another task's, by whole id or short prefix). Names nothing
 * known: the text as written.
 */
export function ArtifactRefChip({ target, label, fallback }: RefRendererProps): React.ReactNode {
  const artifact = useArtifactRef(target.ref)
  if (!artifact) return fallback
  return (
    <RefChip
      target={{ kind: 'artifact', ref: artifact.id }}
      taskId={artifact.task_id}
      icon={createElement(getArtifactIcon(artifact), {
        className: 'size-3 shrink-0 text-muted-foreground'
      })}
      label={label ?? artifact.title}
      title={`Artifact · ${artifact.title}`}
      data={{ 'data-artifact-chip': artifact.id }}
    />
  )
}

function useArtifactRef(ref: string): TaskArtifact | null {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const { taskId } = useRefScope()
  const own = useQuery(
    trpc.artifacts.getByTask.queryOptions({ taskId: taskId ?? '' }, { enabled: !!taskId })
  )
  const list = own.data ?? []
  const ownId = resolveIdRef(
    ref.toLowerCase(),
    list.map((a) => a.id)
  )
  const mine = ownId ? (list.find((a) => a.id === ownId) ?? null) : null
  // Not among the scope task's (or there is none): ask the hub, once it has said it can.
  const remote = useQuery({
    queryKey: ['refs', 'artifact', ref.toLowerCase()],
    enabled: !mine && (!taskId || own.isSuccess),
    staleTime: 60_000,
    queryFn: async (): Promise<TaskArtifact | null> => {
      if (!(await hubFeatureOrThrow(client, 'refs'))) return null
      // Up to two rows: the exact id, else a prefix only one names (two: ambiguous).
      const rows = await client.artifacts.resolveRef.query({ ref: ref.toLowerCase() })
      const id = resolveIdRef(
        ref.toLowerCase(),
        rows.map((r) => r.id)
      )
      return rows.find((r) => r.id === id) ?? null
    }
  })
  return mine ?? remote.data ?? null
}
