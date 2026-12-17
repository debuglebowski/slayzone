/**
 * `task.openPage`: what opening a task's page reads, in ONE request.
 *
 * Opening a task used to wait on 4–6 round trips in a row: the full row, the
 * terminal tabs (after the page mounted), whether the main agent runs and the
 * startup setting (after the tabs), then its scrollback (after that). This answers
 * them together; the client seeds its caches from it, and each consumer still
 * reads on its own when a section is missing (an older hub, a refused section).
 *
 * WHO MAY READ WHAT. Each section is read through its own procedure, run with the
 * caller's request context (`TaskPageReads`, wired by the composition): every gate
 * — scope, role, owner, move lock — decides it exactly as if the client had called
 * that procedure itself. A token with the `tasks` scope but not `agent` gets the
 * page without the agent's terminal; someone working on another person's shared
 * task gets no tabs (NOT_FOUND, as `taskTerminals.list` answers them). No access
 * rule is restated here. A refused or failed section is `{ error: <tRPC code> }`
 * and never fails the others; only the details (the task itself, which the input
 * gate already checked) fail the page.
 *
 * WRITES NOTHING. A task without its main tab yet (or with one in another mode) has
 * it created by the client (`taskTerminals.ensureMain`), as before.
 *
 * @module task/server/task-page
 */
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { mainAgentTabId, type Task } from '@slayzone/task-contracts'
import {
  isChatSupported,
  type ChatAvailability,
  type TerminalState
} from '@slayzone/terminal-contracts'
import type { TerminalTab } from '@slayzone/task-terminals/shared'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type { TrpcContext } from '@slayzone/trpc-server'

/** Most settings one page read may ask for (each is its own gated read). */
export const TASK_PAGE_SETTING_KEYS_MAX = 16

export const openTaskPageInput = z.object({
  id: z.string(),
  /** Hub settings whose effective value (`settings.effective`) the page reads. */
  settingKeys: z.array(z.string()).max(TASK_PAGE_SETTING_KEYS_MAX).optional(),
  /**
   * The main agent's live state: a terminal's attach snapshot (`buffer: true`; the
   * full scrollback, up to the ring's size) or only whether it runs, or a chat's
   * availability. Absent: nothing live (a hover prefetch).
   */
  main: z.object({ buffer: z.boolean() }).optional()
})
export type OpenTaskPageInput = z.infer<typeof openTaskPageInput>

/** `task.openDetails`' answer. */
export interface TaskOpenDetails {
  task: Task
  project: Project | null
  tags: Tag[]
  taskTags: Tag[]
  subTasks: Task[]
  parentTask: Task | null
}

/** `pty.attach`'s answer. */
export interface PtyAttachSnapshot {
  exists: boolean
  state: TerminalState | null
  buffer: {
    chunks: Array<{ seq: number; data: string }>
    currentSeq: number
    prelude?: string
  } | null
  size?: { cols: number; rows: number } | null
  unavailable?: 'computer-offline'
}

/**
 * One read per section, each through its own procedure with the caller's context
 * (so its own gates apply). Wired by the composition (`setTaskPageReads`).
 */
export interface TaskPageReads<D extends TaskOpenDetails = TaskOpenDetails> {
  details(input: { id: string }): Promise<D | null>
  tabs(taskId: string): Promise<TerminalTab[]>
  effective(key: string, taskId: string): Promise<{ value: string | null; source?: unknown }>
  attach(sessionId: string): Promise<PtyAttachSnapshot>
  exists(sessionId: string): Promise<boolean>
  state(sessionId: string): Promise<TerminalState | null>
  chatAvailability(tabId: string): Promise<ChatAvailability>
}

export type PageSection<T> = { value: T } | { error: string }

export type TaskPageMain =
  | ({ kind: 'pty' } & PtyAttachSnapshot)
  | { kind: 'chat'; tabId: string; availability: ChatAvailability }

export interface TaskPage<D extends TaskOpenDetails = TaskOpenDetails> {
  details: D
  tabs: PageSection<TerminalTab[]>
  settings?: Record<string, PageSection<{ value: string | null; source?: unknown }>>
  /** The main agent's session (`<taskId>:<mainTabId>`) and its live state. */
  main?: { sessionId: string } & PageSection<TaskPageMain>
}

const codeOf = (err: unknown): string =>
  err instanceof TRPCError ? err.code : 'INTERNAL_SERVER_ERROR'

const section = <T>(read: Promise<T>): Promise<PageSection<T>> =>
  read.then(
    (value) => ({ value }),
    (err: unknown) => ({ error: codeOf(err) })
  )

export async function openTaskPage<D extends TaskOpenDetails>(
  reads: TaskPageReads<D>,
  input: OpenTaskPageInput
): Promise<TaskPage<D> | null> {
  const details = await reads.details({ id: input.id })
  if (!details) return null
  const taskId = details.task.id
  const keys = [...new Set(input.settingKeys ?? [])]
  const [tabs, settings] = await Promise.all([
    section(reads.tabs(taskId)),
    Promise.all(keys.map((key) => section(reads.effective(key, taskId)))).then((answers) =>
      Object.fromEntries(keys.map((key, i) => [key, answers[i]!]))
    )
  ])
  const page: TaskPage<D> = { details, tabs }
  if (keys.length > 0) page.settings = settings
  if (input.main && 'value' in tabs) {
    const main = await readMain(reads, details.task, tabs.value, input.main.buffer)
    if (main) page.main = main
  }
  return page
}

async function readMain(
  reads: TaskPageReads<TaskOpenDetails>,
  task: Task,
  tabs: TerminalTab[],
  buffer: boolean
): Promise<TaskPage['main'] | null> {
  const tabId = mainAgentTabId(task)
  const tab = tabs.find((t) => t.id === tabId)
  // No main tab yet: the client creates it, and nothing runs there.
  if (!tab) return null
  const sessionId = `${task.id}:${tabId}`
  const live: Promise<TaskPageMain> = isChatSupported(tab.mode)
    ? reads.chatAvailability(tabId).then((availability) => ({ kind: 'chat', tabId, availability }))
    : buffer
      ? reads.attach(sessionId).then((snapshot) => ({ kind: 'pty', ...snapshot }))
      : Promise.all([reads.exists(sessionId), reads.state(sessionId)]).then(([exists, state]) => ({
          kind: 'pty',
          exists,
          state,
          buffer: null
        }))
  return { sessionId, ...(await section(live)) }
}

// ── the composition's seam ───────────────────────────────────────────────────

type ReadsFor = (ctx: TrpcContext) => TaskPageReads
let readsFor: ReadsFor | null = null

/** Called once by the composition, which holds the whole router. */
export function setTaskPageReads(fn: ReadsFor): void {
  readsFor = fn
}

export function taskPageReads(ctx: TrpcContext): TaskPageReads {
  if (!readsFor) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'task.openPage is not wired on this server'
    })
  }
  return readsFor(ctx)
}
