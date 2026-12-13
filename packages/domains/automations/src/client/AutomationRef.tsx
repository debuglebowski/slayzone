import { useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Zap } from 'lucide-react'
import { RefChip, resolveIdRef, type RefRendererProps } from '@slayzone/refs/client'
import { HubScope, hubFeatureOrThrow, useHubHasFeature } from '@slayzone/transport/client'
import type { Automation, CreateAutomationInput, UpdateAutomationInput } from '../shared/types'
import { AutomationDialog } from './automation-dialog'
import { useTRPC, useTRPCClient } from './trpc'

/**
 * An automation reference (`automation:<id>`) as a chip, and the editor a click opens
 * (wherever the reference was shown: a chat, the Inbox, a report).
 */

function useAutomationRef(ref: string): Automation | null {
  const client = useTRPCClient()
  const key = ref.toLowerCase()
  const { data } = useQuery({
    queryKey: ['refs', 'automation', key],
    staleTime: 60_000,
    // Admin-only on a shared hub: a member's reference stays text.
    retry: false,
    queryFn: async (): Promise<Automation | null> => {
      if (!(await hubFeatureOrThrow(client, 'refs'))) return null
      // Up to two rows: the exact id, else a prefix only one names (two: ambiguous).
      const rows = await client.automations.resolveRef.query({ ref: key })
      const id = resolveIdRef(
        key,
        rows.map((r) => r.id)
      )
      return rows.find((r) => r.id === id) ?? null
    }
  })
  return data ?? null
}

export function AutomationRefChip({ target, label, fallback }: RefRendererProps): React.ReactNode {
  const automation = useAutomationRef(target.ref)
  if (!automation) return fallback
  return (
    <RefChip
      target={{ kind: 'automation', ref: automation.id }}
      icon={
        <Zap
          className={
            automation.enabled
              ? 'size-3 shrink-0 text-warning'
              : 'size-3 shrink-0 text-muted-foreground'
          }
        />
      }
      label={label ?? automation.name}
      title={`Automation · ${automation.name}${automation.enabled ? '' : ' (off)'} · ran ${automation.run_count}×`}
      data={{ 'data-automation-chip': automation.id }}
    />
  )
}

// --- The editor a chip opens -------------------------------------------------------

interface EditRequest {
  ref: string
  hubId: string | null
}

let request: EditRequest | null = null
const listeners = new Set<() => void>()

/** Open an automation's editor (the app mounts one `AutomationEditHost`). */
export function requestAutomationEdit(ref: string, hubId: string | null): void {
  request = { ref, hubId }
  for (const l of listeners) l()
}

function closeRequest(): void {
  request = null
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shows the automation a chip asked for in its editor, on the hub it was shown from. */
export function AutomationEditHost(): React.JSX.Element | null {
  const current = useSyncExternalStore(subscribe, () => request)
  if (!current) return null
  const editor = <AutomationEditor key={current.ref} ref_={current.ref} />
  return current.hubId ? <HubScope hubId={current.hubId}>{editor}</HubScope> : editor
}

function AutomationEditor({ ref_ }: { ref_: string }): React.JSX.Element | null {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const automation = useAutomationRef(ref_)
  const taskAutomations = useHubHasFeature('task-automations') === true
  const projectId = automation?.project_id ?? ''
  const tags = useQuery(trpc.tags.list.queryOptions(undefined, { enabled: !!projectId })).data
  const save = useMutation(
    trpc.automations.update.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.automations.getByProject.queryFilter({ projectId }))
        queryClient.invalidateQueries({ queryKey: ['refs', 'automation'] })
      }
    })
  )
  if (!automation) return null
  return (
    <AutomationDialog
      open
      onOpenChange={(open) => {
        if (!open) closeRequest()
      }}
      automation={automation}
      taskAutomations={taskAutomations}
      projectId={projectId}
      tags={(tags ?? [])
        .filter((t) => t.project_id === projectId)
        .map((t) => ({ id: t.id, name: t.name }))}
      onSave={async (data: CreateAutomationInput | UpdateAutomationInput) => {
        if ('id' in data) await save.mutateAsync(data)
      }}
    />
  )
}
