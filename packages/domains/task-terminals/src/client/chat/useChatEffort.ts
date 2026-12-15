import { useCallback, useEffect, useState } from 'react'
import { useTRPCClient } from '../trpc'
import { readChatInfo } from './chat-info-read'
import { toast, useStableCallback } from '@slayzone/ui'
import { DEFAULT_CHAT_EFFORT } from '@slayzone/terminal-contracts'

/**
 * A reasoning effort: one of Claude's levels, or (Codex) any level the chosen
 * model lists (`chat.getModels` → `efforts`).
 */
type ChatEffortValue = string

interface SessionInfoLite {
  chatEffort?: ChatEffortValue | null
  /** The effort the CLI runs when none is chosen (Codex reports it at thread start). */
  cliEffort?: ChatEffortValue | null
}

interface UseChatEffortOpts {
  taskId: string
  mode: string
  tabId: string
  cwd: string
  /** `useChatSettingsGeneration` of the panel: re-read when it moves. */
  settingsGeneration: number
  /** The chat's model: re-read when it changes (a Codex switch may step the effort down). */
  chatModel?: string | null
  /** The running conversation's id: re-read when it starts (the CLI reports its own effort). */
  sessionKey?: string | null
}

type TRPCClient = ReturnType<typeof useTRPCClient>

// Imperative IPC bodies live outside the hook: the React Compiler cannot lower
// value blocks inside try/catch or `finally` clauses, so keeping them here lets
// the hook itself compile.
async function hydrateChatEffort(
  trpcClient: TRPCClient,
  { taskId, mode, tabId }: { taskId: string; mode: string; tabId: string },
  generation: number,
  isCancelled: () => boolean,
  setChatEffortState: (v: ChatEffortValue) => void
): Promise<void> {
  try {
    const info = (await readChatInfo(trpcClient, tabId, mode, generation)) as SessionInfoLite | null
    if (isCancelled()) return
    if (info && info.chatEffort) {
      setChatEffortState(info.chatEffort)
      return
    }
    const cached = (await trpcClient.chat.getEffort.query({
      taskId,
      mode
    })) as ChatEffortValue | null
    // Nothing chosen: the effort the CLI itself runs, when it said (Codex config.toml).
    if (!isCancelled()) setChatEffortState(cached ?? info?.cliEffort ?? DEFAULT_CHAT_EFFORT)
  } catch {
    /* keep DEFAULT_CHAT_EFFORT */
  }
}

async function applyChatEffort(
  trpcClient: TRPCClient,
  args: { tabId: string; taskId: string; mode: string; cwd: string; chatEffort: ChatEffortValue },
  setChatEffortState: (v: ChatEffortValue) => void,
  setEffortChanging: (v: boolean) => void
): Promise<void> {
  setEffortChanging(true)
  try {
    const info = (await trpcClient.chat.setEffort.mutate(args)) as SessionInfoLite
    if (info && info.chatEffort) setChatEffortState(info.chatEffort)
    else setChatEffortState(args.chatEffort)
  } catch (err) {
    toast(`Effort change failed: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    setEffortChanging(false)
  }
}

/**
 * Owns chat-effort state. Mirrors useChatModel: server-authoritative, hydrate
 * from live session > DB cache, kill+respawn on change so the new --effort
 * flag takes effect.
 *
 * Pill always renders a concrete level. Tasks with no persisted effort fall
 * back to `DEFAULT_CHAT_EFFORT` for display; nothing is written until the
 * user picks a level.
 */
export function useChatEffort({
  taskId,
  mode,
  tabId,
  cwd,
  settingsGeneration,
  chatModel,
  sessionKey
}: UseChatEffortOpts) {
  const trpcClient = useTRPCClient()
  const [chatEffort, setChatEffortState] = useState<ChatEffortValue>(DEFAULT_CHAT_EFFORT)
  const [effortChanging, setEffortChanging] = useState(false)

  // Reads the latest trpcClient; re-runs on a task/mode/tab or settings-generation change.
  const hydrate = useStableCallback(
    (
      ids: { taskId: string; mode: string; tabId: string },
      generation: number,
      isCancelled: () => boolean
    ) => {
      void hydrateChatEffort(trpcClient, ids, generation, isCancelled, setChatEffortState)
    }
  )

  // On mount, and again when the task's saved settings change (a restored chat's
  // settings landed on its computer after it opened), the model changes (a Codex
  // switch may step the effort down) or a conversation starts (the CLI reports
  // the effort it runs).
  useEffect(() => {
    let cancelled = false
    hydrate({ taskId, mode, tabId }, settingsGeneration, () => cancelled)
    return () => {
      cancelled = true
    }
  }, [taskId, mode, tabId, settingsGeneration, chatModel, sessionKey, hydrate])

  const handleEffortChange = useCallback(
    async (next: ChatEffortValue) => {
      if (next === chatEffort || effortChanging) return
      await applyChatEffort(
        trpcClient,
        { tabId, taskId, mode, cwd, chatEffort: next },
        setChatEffortState,
        setEffortChanging
      )
    },
    [chatEffort, effortChanging, tabId, taskId, mode, cwd, trpcClient]
  )

  return { chatEffort, effortChanging, handleEffortChange }
}
