/**
 * The tasks with an open `slay report ask`, on every signed-in hub — one of the
 * blockers of the shared agent group (an open ask puts its task in Needs you, as on
 * desktop). `PhoneViewsProvider` reads the questions (`reports.asks`) and provides
 * them here; outside it (or before they load, or on a hub too old to keep questions)
 * no task has one.
 */
import { createContext, useContext } from 'react'
import { NO_OPEN_ASKS, type OpenAskKeys } from '../agents/hub-agents'
import { rowKey } from '../hub-board'
import type { HubAsks } from './view-asks'

export const OpenAsksContext = createContext<OpenAskKeys>(NO_OPEN_ASKS)

/** Tasks with an open ask, by `rowKey(hubId, taskId)`. */
export function useOpenAskKeys(): OpenAskKeys {
  return useContext(OpenAsksContext)
}

/** Every hub's open questions as task keys (`rowKey(hubId, taskId)`). */
export function openAskKeysOf(hubs: readonly HubAsks[]): OpenAskKeys {
  const keys = new Set<string>()
  for (const { hub, open } of hubs)
    for (const ask of open.asks ?? []) keys.add(rowKey(hub.id, ask.taskId))
  return keys.size === 0 ? NO_OPEN_ASKS : keys
}
