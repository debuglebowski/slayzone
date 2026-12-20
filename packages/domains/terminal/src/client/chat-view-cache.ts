import type { ChatPaging } from './chat-direct'
import type { ChatTimelineState } from '../shared/chat-timeline'

/**
 * The last history a chat panel showed, kept when the panel unmounts — the chat
 * counterpart of terminal-cache.ts. A task's page moves between places (its tab,
 * Slay Mode, a Portal panel) by unmounting in one and mounting in the other; without
 * this every move put the chat back to its loader while the history loaded again.
 * The panel that mounts next for the same tab shows this at once and refreshes it in
 * place (`useChatSession`): what is kept is only ever a stand-in until that refresh
 * lands, so it never has to be current.
 *
 * Per client (a hub's tab ids are its own), newest last; at most {@link MAX_VIEWS}.
 */
export interface ChatView {
  taskId: string
  mode: string
  state: ChatTimelineState
  paging: ChatPaging | null
}

const MAX_VIEWS = 32

let caches = new WeakMap<object, Map<string, ChatView>>()

function cacheOf(client: object): Map<string, ChatView> {
  let cache = caches.get(client)
  if (!cache) {
    cache = new Map()
    caches.set(client, cache)
  }
  return cache
}

/** Keep `tabId`'s view (replacing an older one). */
export function keepChatView(client: object, tabId: string, view: ChatView): void {
  const cache = cacheOf(client)
  cache.delete(tabId)
  cache.set(tabId, view)
  while (cache.size > MAX_VIEWS) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/** `tabId`'s kept view for this conversation (same task and mode), if any. Leaves it kept. */
export function chatViewOf(
  client: object,
  tabId: string,
  conversation?: { taskId: string; mode: string }
): ChatView | null {
  const view = caches.get(client)?.get(tabId) ?? null
  if (!view || !conversation) return view
  return view.taskId === conversation.taskId && view.mode === conversation.mode ? view : null
}

/** Drop `tabId`'s view (its panel mounted again and owns it now, or the chat was reset). */
export function forgetChatView(client: object, tabId: string): void {
  caches.get(client)?.delete(tabId)
}

/** Tests: forget every kept view. */
export function clearChatViewCache(): void {
  caches = new WeakMap()
}
