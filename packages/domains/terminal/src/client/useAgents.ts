import { useCallback } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTRPC, useTRPCClient } from './trpc'
import { useStableCallback } from '@slayzone/ui'
import type {
  AgentDefinition,
  CreateAgentDefinitionInput,
  UpdateAgentDefinitionInput
} from '@slayzone/terminal-contracts'

const NO_MODES: AgentDefinition[] = []

/**
 * The hub's agent definitions: ONE list per hub, shared by every component that
 * shows it (a task page, its terminal pane, settings). Read again after this
 * window's own edits, and when stale (30s): agent edits are rare, and none of the
 * pty events this window receives names one.
 */
export function useAgents() {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const queryClient = useQueryClient()
  const query = useQuery(trpc.pty.agentsList.queryOptions(undefined, { staleTime: 30_000 }))
  const modes = query.data ?? NO_MODES
  const loading = query.isFetching || query.isPending

  // After an edit: read the list again (every component showing it follows).
  const refresh = useCallback(
    () =>
      queryClient.invalidateQueries(
        { queryKey: trpc.pty.agentsList.queryKey() },
        { throwOnError: false }
      ),
    [queryClient, trpc]
  )

  const createMutation = useMutation(trpc.pty.agentsCreate.mutationOptions())
  const updateMutation = useMutation(trpc.pty.agentsUpdate.mutationOptions())
  const deleteMutation = useMutation(trpc.pty.agentsDelete.mutationOptions())
  const restoreDefaultsMutation = useMutation(trpc.pty.agentsRestoreDefaults.mutationOptions())
  const resetToDefaultStateMutation = useMutation(
    trpc.pty.agentsResetToDefaultState.mutationOptions()
  )
  const syncCcsMutation = useMutation(trpc.pty.agentsSyncCcs.mutationOptions())

  const createMode = async (input: CreateAgentDefinitionInput) => {
    const newMode = await createMutation.mutateAsync(input)
    await refresh()
    return newMode
  }

  const updateMode = async (id: string, updates: UpdateAgentDefinitionInput) => {
    const updated = await updateMutation.mutateAsync({ id, updates })
    await refresh()
    return updated
  }

  const deleteMode = async (id: string) => {
    const success = await deleteMutation.mutateAsync({ id })
    await refresh()
    return success
  }

  const testMode = async (command: string) => {
    return await trpcClient.pty.agentsTest.query({ command })
  }

  const restoreDefaults = async () => {
    await restoreDefaultsMutation.mutateAsync()
    await refresh()
  }

  const resetToDefaultState = async () => {
    await resetToDefaultStateMutation.mutateAsync()
    await refresh()
  }

  /** Agents for the CCS profiles on this computer (`ccs-agents.ts`); reloads the
   *  list when the sync changed it. */
  const syncCcs = useStableCallback(async () => {
    const result = await syncCcsMutation.mutateAsync()
    if (result.status === 'synced') await refresh()
    return result
  })

  return {
    modes,
    loading,
    refresh,
    createMode,
    updateMode,
    deleteMode,
    testMode,
    restoreDefaults,
    resetToDefaultState,
    syncCcs
  }
}
