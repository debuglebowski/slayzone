/**
 * Task-targeted events for an open tab whose detail page is not mounted yet.
 *
 * A few events reach a task only through its mounted TaskDetailPage's own
 * subscription — `slay tasks browser` opening the panel / a new browser tab, an
 * artifact opened from the CLI, a layout change from the CLI, a respawn
 * suggested after the task left a done status. Hidden tabs hydrate a few seconds
 * after a boot (see the app's pane-hydration.ts), and any page mounts a beat after
 * its tab opens, so such an event can arrive while nobody listens and would be lost.
 *
 * `TaskPaneEventCatcher` listens on behalf of open tabs whose page is not live:
 * it holds the event here and hydrates the tab; the page takes its held events
 * when it mounts and runs them through the very handlers the live subscription
 * uses. Pages mark themselves live, so a mounted page is never double-served.
 */

import type { OpenFileOptions } from '@slayzone/file-editor/shared'
import type { TaskLayoutChangedEvent } from '@slayzone/task-contracts'

export interface TaskPaneEventPayloads {
  'browser-ensure-panel-open': {
    taskId: string
    url?: string | null
    tabId?: string | null
    origin?: 'hub-machine' | 'elsewhere'
    isolated?: boolean
  }
  'browser-create-tab': {
    taskId: string
    tabId: string
    url?: string | null
    background?: boolean
    origin?: 'hub-machine' | 'elsewhere'
    isolated?: boolean
  }
  'open-artifact': { taskId: string; artifactId: string; fromChatAgent?: boolean }
  /** Open a file in the task's editor (a chat's file link, shown outside the tab). */
  'open-file': { taskId: string; filePath: string; options?: OpenFileOptions }
  /** Open a URL in the task's browser (a ⌘-clicked chat link, shown outside the tab). */
  'open-url': { taskId: string; url: string }
  /** Show one of the task's panels (a `panel:git` reference clicked): `diff`, `web:figma`, … */
  'open-panel': { taskId: string; panelId: string }
  /** Show the task's processes with one in view (a `process:<id>` reference clicked). */
  'focus-process': { taskId: string; processId: string }
  'respawn-suggested': { taskId: string }
  /** `slay panels layout …` changed the layout (Undo toast, release removed panels). */
  'layout-changed': TaskLayoutChangedEvent
}

export type TaskPaneEventKind = keyof TaskPaneEventPayloads

export type TaskPaneEvent = {
  [K in TaskPaneEventKind]: { kind: K; payload: TaskPaneEventPayloads[K] }
}[TaskPaneEventKind]

/** A held event older than this is dropped (its tab never mounted — e.g. closed first). */
/**
 * Whether an `open-artifact` event opens the artifact panel for this window's user:
 * always, except a chat agent's default open (the chat shows the new artifact
 * inline) while their "Open new artifacts in panel" is off.
 */
export function opensArtifactPanel(
  payload: TaskPaneEventPayloads['open-artifact'],
  chatOpenArtifactPanel: boolean
): boolean {
  return !payload.fromChatAgent || chatOpenArtifactPanel
}

export const HELD_EVENT_TTL_MS = 30_000

interface Held {
  event: TaskPaneEvent
  at: number
}

const live = new Map<string, number>()
const held = new Map<string, Held[]>()

/** The task's page is mounted and subscribed. Returns the unmark (cleanup). */
export function markTaskPaneLive(taskId: string): () => void {
  live.set(taskId, (live.get(taskId) ?? 0) + 1)
  let done = false
  return () => {
    if (done) return
    done = true
    const n = (live.get(taskId) ?? 1) - 1
    if (n <= 0) live.delete(taskId)
    else live.set(taskId, n)
  }
}

export function isTaskPaneLive(taskId: string): boolean {
  return live.has(taskId)
}

export function holdTaskPaneEvent(event: TaskPaneEvent, now: number = Date.now()): void {
  const taskId = event.payload.taskId
  const list = held.get(taskId) ?? []
  list.push({ event, at: now })
  held.set(taskId, list)
}

/**
 * Take (remove) the task's held events of the given kinds, oldest first. Expired
 * events are discarded.
 */
export function takeTaskPaneEvents(
  taskId: string,
  kinds: readonly TaskPaneEventKind[],
  now: number = Date.now()
): TaskPaneEvent[] {
  const list = held.get(taskId)
  if (!list) return []
  const taken: TaskPaneEvent[] = []
  const kept: Held[] = []
  for (const h of list) {
    if (now - h.at > HELD_EVENT_TTL_MS) continue
    if (kinds.includes(h.event.kind)) taken.push(h.event)
    else kept.push(h)
  }
  if (kept.length > 0) held.set(taskId, kept)
  else held.delete(taskId)
  return taken
}

const receivers = new Map<string, Set<(event: TaskPaneEvent) => void>>()

/**
 * A live page takes events sent from inside this window (`sendTaskPaneEvent`) here.
 * Returns the unsubscribe.
 */
export function receiveTaskPaneEvents(
  taskId: string,
  receive: (event: TaskPaneEvent) => void
): () => void {
  const set = receivers.get(taskId) ?? new Set()
  set.add(receive)
  receivers.set(taskId, set)
  return () => {
    set.delete(receive)
    if (set.size === 0) receivers.delete(taskId)
  }
}

/**
 * Send an event to the task's page from inside this window (a view showing the task's
 * agent opens a file, an artifact, a link in the task's tab). Its page takes it now if
 * it is live, else when it mounts (open its tab first).
 */
export function sendTaskPaneEvent(event: TaskPaneEvent, now: number = Date.now()): void {
  const set = receivers.get(event.payload.taskId)
  if (set?.size) for (const receive of set) receive(event)
  else holdTaskPaneEvent(event, now)
}

/** Test seam. */
export function __resetTaskPaneEventsForTest(): void {
  live.clear()
  held.clear()
  receivers.clear()
}
