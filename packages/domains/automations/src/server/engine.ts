import { AsyncLocalStorage } from 'node:async_hooks'
import type { SlayzoneDb } from '@slayzone/platform'
import type {
  ActionConfig,
  Automation,
  AutomationEvent,
  AutomationRow,
  AutomationRun
} from '@slayzone/automations/shared'
import { trimOutputTail, type RecordActivityEventInput } from '@slayzone/history/server'
import { parseAutomationRow } from '@slayzone/automations/shared'
import {
  buildAiHeadlessCommand,
  resolveTemplate,
  type TemplateContext
} from '@slayzone/automations/shared'
import { projectMovingSql, taskEvents, type CompleteTasksDeps } from '@slayzone/task/server'
import { refuseNoComputer } from '@slayzone/platform/hub-switch-refusal'
import { recordedProjectRoot } from '@slayzone/computers/server'
import { getAutomationCommandRouting } from './command-routing'
import { activeAutomationTask, recurringRun } from './recurring-runs'
import { isTaskAction, runTaskAction } from './task-actions'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from './automations-txns'

/** An automation of a project moving between hubs runs on neither until the move ends. */
const NOT_MOVING = `NOT ${projectMovingSql('automations.project_id')}`

const MAX_DEPTH = 5
const ACTION_TIMEOUT_MS = 30_000
const AI_ACTION_TIMEOUT_MS = 5 * 60_000
const MAX_RUNS_PER_AUTOMATION = 100

/**
 * Engine work runs off the caller's stack (event listeners, the cron timer), so a
 * failure there has nobody to answer to. It is logged and dropped, never left
 * floating: an automation row is client-written config (`automations.create` stores
 * it as sent), and one rejection with no handler ends the hub's process (T-102).
 */
function detach(work: Promise<unknown>, what: string): void {
  work.catch((err: unknown) => {
    console.warn(
      `[automations] ${what} failed: ${err instanceof Error ? err.message : String(err)}`
    )
  })
}

/** A row whose stored config the engine cannot read (a trigger, condition or action of
 *  the wrong shape) is skipped, so the automations after it still fire. */
function skipRow(id: string, err: unknown): void {
  console.warn(
    `[automations] skipped automation ${id}: ${err instanceof Error ? err.message : String(err)}`
  )
}

/**
 * Structural cross-domain completion-event bus. The Electron host passes
 * `ipcMain` verbatim (tags handlers emit `db:taskTags:setForTask:done` on it);
 * the standalone server passes its own EventEmitter-backed bus. Keeps this
 * module electron-free (`src/server` boundary guard).
 */
export type AutomationTriggerBus = {
  // Per-channel payloads are unknowable from here (the bus is one untyped
  // string→args channel map), so listeners take `unknown[]` and destructure
  // what the emitting side documents. Structurally matches IpcMain.on.
  on(channel: string, listener: (...args: unknown[]) => void): unknown
}

class AutomationCommandError extends Error {
  outputTail: string | null

  constructor(message: string, outputTail: string | null) {
    super(message)
    this.name = 'AutomationCommandError'
    this.outputTail = outputTail
  }
}

/** Minimal cron parser — supports: "* * * * *" (min hour dom month dow) */
export function cronMatches(expression: string, date: Date): boolean {
  const [minExpr, hourExpr, domExpr, monExpr, dowExpr] = expression.trim().split(/\s+/)
  if (!minExpr) return false
  const fieldMatch = (expr: string, value: number): boolean => {
    if (expr === '*') return true
    if (expr.startsWith('*/')) {
      const step = parseInt(expr.slice(2), 10)
      return !isNaN(step) && step > 0 && value % step === 0
    }
    return expr.split(',').some((v) => parseInt(v, 10) === value)
  }
  return (
    fieldMatch(minExpr, date.getMinutes()) &&
    fieldMatch(hourExpr ?? '*', date.getHours()) &&
    fieldMatch(domExpr ?? '*', date.getDate()) &&
    fieldMatch(monExpr ?? '*', date.getMonth() + 1) &&
    fieldMatch(dowExpr ?? '*', date.getDay())
  )
}

export class AutomationEngine {
  private readonly lineage = new AsyncLocalStorage<readonly string[]>()
  private readonly recurringRunning = new Set<string>()
  private cronInterval: ReturnType<typeof setInterval> | null = null

  constructor(
    private db: SlayzoneDb,
    /** A run finished: its record changed, and the timeline of the task it ran for
     *  (`taskId`; null = no task). */
    private notifyRenderer: (run: { taskId: string | null }) => void,
    private taskDeps: CompleteTasksDeps & {
      canEditTask?: (projectId: string, taskId: string) => Promise<boolean>
    } = {}
  ) {}

  start(bus: AutomationTriggerBus): void {
    // --- Task status change ---
    taskEvents.on('task:updated', ({ taskId, projectId, oldStatus }) => {
      if (oldStatus === undefined) return
      const depth = this.lineage.getStore()?.length ?? 0
      detach(
        (async () => {
          const row = await this.db.get<{ status: string }>(
            'SELECT status FROM tasks WHERE id = ?',
            [taskId]
          )
          if (!row) return
          if (oldStatus === row.status) return

          await this.handleEvent({
            type: 'task_status_change',
            taskId,
            projectId,
            oldStatus,
            newStatus: row.status,
            depth
          })
        })(),
        'task status change'
      )
    })

    // --- Task created ---
    taskEvents.on('task:created', ({ taskId, projectId }) => {
      detach(
        this.handleEvent({
          type: 'task_created',
          taskId,
          projectId,
          depth: this.lineage.getStore()?.length ?? 0
        }),
        'task created'
      )
    })

    // --- Task archived ---
    taskEvents.on('task:archived', ({ taskId, projectId }) => {
      detach(
        (async () => {
          const exists = await this.db.get('SELECT 1 FROM tasks WHERE id = ?', [taskId])
          if (!exists) return
          await this.handleEvent({ type: 'task_archived', taskId, projectId, depth: 0 })
        })(),
        'task archived'
      )
    })

    // --- Task tag changed ---
    // Emitted by the legacy IPC tags handler (host) AND, since slice 9, by the
    // tRPC `tags.setForTask` path via the task-trigger bus registry (set to this
    // same bus by the side-car composition).
    bus.on('db:taskTags:setForTask:done', (...args: unknown[]) => {
      // ipcMain-shaped payload: a leading event arg (null on the sidecar bus),
      // then the tags handler's own (taskId, tagIds).
      const [, taskId, tagIds] = args as [unknown, string, string[]]
      detach(
        (async () => {
          const task = await this.db.get<{ project_id: string }>(
            'SELECT project_id FROM tasks WHERE id = ?',
            [taskId]
          )
          if (task)
            await this.handleEvent({
              type: 'task_tag_changed',
              taskId,
              projectId: task.project_id,
              tagIds,
              depth: 0
            })
        })(),
        'task tags changed'
      )
    })

    // --- Cron ---
    this.cronInterval = setInterval(() => {
      detach(this.tickCron(), 'cron tick')
      detach(this.tickRecurring(), 'recurrence tick')
    }, 60_000)

    // Catch up on missed cron fires after offline period (app closed, sleep, etc.)
    detach(this.runCatchup(), 'cron catch-up')
  }

  /**
   * Scan enabled cron automations with catchup_on_start=1. If any cron slot
   * matched between last_run_at and now, fire once (coalesced — never replay
   * every missed slot).
   *
   * Public so external triggers (the hub's wake-from-sleep watchdog) can re-run it.
   */
  async runCatchup(): Promise<void> {
    const rows = (await this.db.all<AutomationRow>(
      `SELECT * FROM automations WHERE enabled = 1 AND catchup_on_start = 1 AND last_run_at IS NOT NULL AND json_extract(trigger_config, '$.type') = 'cron' AND ${NOT_MOVING}`
    )) as AutomationRow[]

    const now = new Date()
    const nowFloor = new Date(now)
    nowFloor.setSeconds(0, 0)

    for (const row of rows) {
      // One malformed row must not stop the rest (see `skipRow`).
      try {
        this.catchUp(row, nowFloor)
      } catch (err) {
        skipRow(row.id, err)
      }
    }
    await this.tickRecurring(now)
  }

  /** Run due rules at startup, on wake and on the hub's minute tick. */
  async tickRecurring(now = new Date()): Promise<void> {
    const rows = await this.db.all<AutomationRow>(
      `SELECT * FROM automations WHERE enabled = 1 AND json_extract(trigger_config, '$.type') = 'recurring' AND ${NOT_MOVING}`
    )
    await Promise.all(
      rows.map(async (row) => {
        if (this.recurringRunning.has(row.id)) return
        this.recurringRunning.add(row.id)
        try {
          const automation = parseAutomationRow(row)
          const run = await recurringRun(this.db, row, automation, now)
          if (!run) return
          const event: AutomationEvent = {
            type: 'recurring',
            projectId: automation.project_id,
            taskId: run.taskId,
            scheduledFor: run.scheduledFor,
            occurrence: run.cursor
          }
          const authorized = await this.taskAccessible(automation, event.taskId)
          const skipReason =
            run.skipReason ??
            (!authorized ? 'Task is unavailable' : undefined) ??
            (!(await this.evaluateConditions(automation, event, true))
              ? 'Conditions did not match'
              : undefined)
          // Command steps wait for the computer. Hub-native task writes need no computer.
          if (
            !skipReason &&
            automation.actions.some((action) => !isTaskAction(action)) &&
            (await this.catchupComputer(event)) == null
          )
            return
          await this.executeAutomation(automation, event, {
            skipReason,
            recurrence: { since: row.recurrence_since ?? null, cursor: run.cursor }
          })
        } catch (error) {
          skipRow(row.id, error)
        } finally {
          this.recurringRunning.delete(row.id)
        }
      })
    )
  }

  /**
   * Catch-ups waiting for their computer, by automation (H1). At launch and after
   * sleep the computer has not connected yet: run then, the catch-up was refused,
   * recorded as an error and its slot lost. It waits instead, like a process does,
   * and runs when a computer connects ({@link computerConnected}). Keyed by
   * automation, so start + resume queue it once; `catchupsRunning` keeps a second
   * trigger from running one again while it runs.
   */
  private readonly pendingCatchups = new Map<
    string,
    { automation: Automation; event: AutomationEvent }
  >()
  private readonly catchupsRunning = new Set<string>()

  /** A computer connected: run every catch-up that was waiting for one. */
  async computerConnected(): Promise<void> {
    const waiting = [...this.pendingCatchups.values()]
    await Promise.all(
      waiting.map(({ automation, event }) => this.runCatchupOnce(automation, event))
    )
  }

  /** The computer for a catch-up, or null when it must wait (none, or not connected). */
  private async catchupComputer(event: AutomationEvent): Promise<string | null> {
    const routing = getAutomationCommandRouting()
    if (!routing) return null
    const computerId = await this.computerFor(event)
    if (computerId == null) return null
    return routing.isReachable && !routing.isReachable(computerId) ? null : computerId
  }

  private async runCatchupOnce(automation: Automation, event: AutomationEvent): Promise<void> {
    if (this.catchupsRunning.has(automation.id)) return
    this.catchupsRunning.add(automation.id)
    try {
      if (automation.task_id) {
        const task = await activeAutomationTask(this.db, automation)
        if (!task) return
        event = { ...event, taskId: task.id }
      }
      if (
        automation.actions.some((action) => !isTaskAction(action)) &&
        (await this.catchupComputer(event)) == null
      ) {
        this.pendingCatchups.set(automation.id, { automation, event })
        return
      }
      this.pendingCatchups.delete(automation.id)
      await this.runScheduled(automation, event)
    } finally {
      this.catchupsRunning.delete(automation.id)
    }
  }

  private catchUp(row: AutomationRow, nowFloor: Date): void {
    const automation = parseAutomationRow(row)
    const expression = automation.trigger_config.params.expression as string | undefined
    if (!expression || !row.last_run_at) return

    // SQLite stores datetime('now') as 'YYYY-MM-DD HH:MM:SS' (UTC, no zone).
    const lastRun = new Date(row.last_run_at.replace(' ', 'T') + 'Z')
    if (Number.isNaN(lastRun.getTime())) return
    if (lastRun >= nowFloor) return

    // Walk back minute-by-minute from previous minute to (lastRun, exclusive).
    // Stop at first match — we coalesce all missed fires into one run.
    const cursor = new Date(nowFloor)
    cursor.setMinutes(cursor.getMinutes() - 1)
    while (cursor > lastRun) {
      if (cronMatches(expression, cursor)) {
        detach(
          this.runCatchupOnce(automation, {
            type: 'cron',
            projectId: automation.project_id,
            cronExpression: expression,
            depth: 0,
            catchup: true
          }),
          `automation ${automation.id}`
        )
        break
      }
      cursor.setMinutes(cursor.getMinutes() - 1)
    }
  }

  stop(): void {
    if (this.cronInterval) {
      clearInterval(this.cronInterval)
      this.cronInterval = null
    }
  }

  private async tickCron(): Promise<void> {
    const now = new Date()
    const rows = (await this.db.all<AutomationRow>(
      `SELECT * FROM automations WHERE enabled = 1 AND json_extract(trigger_config, '$.type') = 'cron' AND ${NOT_MOVING}`
    )) as AutomationRow[]

    for (const row of rows) {
      try {
        const automation = parseAutomationRow(row)
        const expression = automation.trigger_config.params.expression as string | undefined
        if (expression && cronMatches(expression, now)) {
          detach(
            this.runScheduled(automation, {
              type: 'cron',
              projectId: automation.project_id,
              cronExpression: expression,
              depth: 0
            }),
            `automation ${automation.id}`
          )
        }
      } catch (err) {
        skipRow(row.id, err)
      }
    }
  }

  private async runScheduled(automation: Automation, event: AutomationEvent): Promise<void> {
    if (automation.task_id) {
      const task = await activeAutomationTask(this.db, automation)
      if (!task || !(await this.taskAccessible(automation, task.id))) return
      event = { ...event, taskId: task.id }
      if (!(await this.evaluateConditions(automation, event))) {
        await this.executeAutomation(automation, event, { skipReason: 'Conditions did not match' })
        return
      }
    }
    await this.executeAutomation(automation, event)
  }

  private async handleEvent(event: AutomationEvent): Promise<void> {
    const depth = event.depth ?? 0
    if (depth >= MAX_DEPTH) return
    if (!event.projectId) return

    const rows = await this.db.all<AutomationRow>(
      `SELECT * FROM automations WHERE project_id = ? AND enabled = 1 AND ${NOT_MOVING}`,
      [event.projectId]
    )

    for (const row of rows) {
      try {
        const automation = parseAutomationRow(row)
        if (this.lineage.getStore()?.includes(automation.id)) continue
        if (
          this.matchesTrigger(automation, event) &&
          (!(automation.task_id || automation.actions.some(isTaskAction)) ||
            (await this.taskAccessible(automation, event.taskId)))
        ) {
          if (await this.evaluateConditions(automation, event)) {
            detach(this.executeAutomation(automation, event), `automation ${automation.id}`)
          }
        }
      } catch (err) {
        skipRow(row.id, err)
      }
    }
  }

  private matchesTrigger(automation: Automation, event: AutomationEvent): boolean {
    const trigger = automation.trigger_config
    if (trigger.type !== event.type || (automation.task_id && automation.task_id !== event.taskId))
      return false

    switch (trigger.type) {
      case 'task_status_change': {
        const { fromStatus, toStatus } = trigger.params as {
          fromStatus?: string
          toStatus?: string
        }
        if (fromStatus && event.oldStatus !== fromStatus) return false
        if (toStatus && event.newStatus !== toStatus) return false
        return true
      }
      case 'task_created':
      case 'task_archived':
      case 'task_tag_changed':
      case 'cron':
      case 'manual':
        return true
      default:
        return false
    }
  }

  /**
   * A condition's value of a task field. A task's paths (worktree, custom folder) live
   * on its computer (§9 Phase 7d): whether one is set is the hub's fact; the path
   * itself (to compare it) is read from the computer the task's work runs on — an
   * unreachable computer fails the evaluation (thrown), never a guessed path.
   */
  private async conditionValue(
    taskId: string,
    row: Record<string, unknown>,
    field: string,
    operator: string
  ): Promise<unknown> {
    if (field !== 'worktree_path' && field !== 'base_dir') return row[field]
    // The hub keeps only whether a path is set (§9 7e); its value is the computer's.
    const set = Boolean(field === 'worktree_path' ? row.has_worktree : row.has_base_dir)
    if (operator === 'exists' || operator === 'not_exists') return set ? true : null
    if (!set) return null
    const routing = getAutomationCommandRouting()
    const computerId = routing ? await routing.computerFor({ taskId }) : null
    if (!routing?.taskPaths || computerId == null)
      throw new Error(`the computer holding task ${taskId}'s folders is not available`)
    const paths = await routing.taskPaths(computerId, taskId)
    return (field === 'worktree_path' ? paths?.worktreePath : paths?.baseDir) ?? null
  }

  private async evaluateConditions(
    automation: Automation,
    event: AutomationEvent,
    requireSubject = false
  ): Promise<boolean> {
    if (requireSubject && automation.conditions.length > 0 && !event.taskId) return false
    for (const condition of automation.conditions) {
      if (condition.type === 'task_property' && event.taskId) {
        const { field, operator, value } = condition.params as {
          field: string
          operator: string
          value: unknown
        }

        // tags_contains_some: check against task_tags join table
        if (field === 'tags') {
          const tagRows = await this.db.all<{ tag_id: string }>(
            'SELECT tag_id FROM task_tags WHERE task_id = ?',
            [event.taskId]
          )
          const taskTagIds = tagRows.map((r) => r.tag_id)
          if (operator === 'in' && Array.isArray(value)) {
            if (!value.some((v) => taskTagIds.includes(v as string))) return false
          }
          continue
        }

        // Regular task fields
        const task = await this.db.get<Record<string, unknown>>(
          'SELECT * FROM tasks WHERE id = ?',
          [event.taskId]
        )
        if (!task) return false

        const actual = await this.conditionValue(event.taskId, task, field, operator)

        switch (operator) {
          case 'equals':
            if (actual !== value) return false
            break
          case 'not_equals':
            if (actual === value) return false
            break
          case 'exists':
            if (actual == null || actual === '') return false
            break
          case 'not_exists':
            if (actual != null && actual !== '') return false
            break
          case 'in': {
            if (!Array.isArray(value)) return false
            // Coerce to string for comparison — UI stores values as strings, DB may return numbers
            if (!value.some((v) => String(v) === String(actual))) return false
            break
          }
          default:
            return false
        }
      }
    }
    return true
  }

  private async executeAutomation(
    automation: Automation,
    event: AutomationEvent,
    options: { skipReason?: string; recurrence?: { since: string | null; cursor: string } } = {}
  ): Promise<string> {
    const runId = crypto.randomUUID()
    const startTime = Date.now()

    await this.db.run(
      `INSERT INTO automation_runs (id, automation_id, trigger_event, status, started_at)
       VALUES (?, ?, ?, 'running', datetime('now'))`,
      [runId, automation.id, JSON.stringify(event)]
    )

    let runStatus: 'success' | 'error' | 'skipped' = options.skipReason ? 'skipped' : 'success'
    let runError: string | null = options.skipReason ?? null

    try {
      if (!options.skipReason) {
        await this.lineage.run([...(this.lineage.getStore() ?? []), automation.id], async () => {
          for (const [index, action] of automation.actions.entries()) {
            await this.executeAction(automation, event, runId, action, index)
          }
        })
      }
    } catch (err) {
      runStatus = 'error'
      runError = err instanceof Error ? err.message : String(err)
    }

    const durationMs = Date.now() - startTime
    await this.db.namedTxn('automations:complete-run', {
      runId,
      automationId: automation.id,
      durationMs,
      runStatus,
      runError,
      recurrence: options.recurrence,
      timelineEvent: this.buildAutomationTimelineEvent(
        automation,
        event,
        runId,
        runStatus,
        runError
      )
    })

    await this.pruneOldRuns(automation.id)
    this.notifyRenderer({ taskId: event.taskId ?? null })
    return runId
  }

  private async executeAction(
    automation: Automation,
    event: AutomationEvent,
    runId: string,
    action: ActionConfig,
    index: number
  ): Promise<void> {
    const native = isTaskAction(action)
    const computer = native ? null : await this.computerFor(event)
    if (!native && computer == null) {
      refuseNoComputer({ op: 'automation.run', detail: { automationId: automation.id } })
    }
    const resolved = native
      ? null
      : await this.resolveAction(action, await this.buildTemplateContext(event, computer))
    const actionRunId = await this.db.namedTxn('automations:start-action-run', {
      input: {
        runId,
        automationId: automation.id,
        taskId: event.taskId ?? null,
        projectId: event.projectId ?? null,
        actionIndex: index,
        actionType: action.type,
        command:
          resolved?.command ?? (action.type === 'create_task' ? 'Create task' : 'Set task status')
      }
    })
    const start = Date.now()
    try {
      const outputTail = resolved
        ? (await this.runResolvedAction(resolved, computer, event.projectId)).outputTail
        : await runTaskAction(
            this.db,
            automation,
            action,
            event,
            [automation.id, event.occurrence ?? runId, index].join(':'),
            this.taskDeps
          )
      await this.db.namedTxn('automations:finish-action-run', {
        id: actionRunId,
        input: { status: 'success', outputTail, durationMs: Date.now() - start }
      })
    } catch (err) {
      await this.db.namedTxn('automations:finish-action-run', {
        id: actionRunId,
        input: {
          status: 'error',
          outputTail: err instanceof AutomationCommandError ? err.outputTail : null,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - start
        }
      })
      throw err
    }
  }

  private async resolveAction(
    action: ActionConfig,
    ctx: TemplateContext
  ): Promise<{ command: string; cwd?: string; timeoutMs: number }> {
    const params = action.params
    const cwd = params.cwd
      ? resolveTemplate(params.cwd as string, ctx)
      : (ctx.project?.path ?? undefined)

    if (action.type === 'ai') {
      const providerId = typeof params.provider === 'string' ? params.provider.trim() : ''
      if (!providerId) throw new Error('AI action missing provider')
      const row = await this.db.get<{
        id: string
        type: string
        default_flags: string | null
        headless_command: string | null
      }>('SELECT id, type, default_flags, headless_command FROM agents WHERE id = ?', [providerId])
      if (!row) throw new Error(`AI action references unknown provider "${providerId}"`)

      const resolvedPrompt = resolveTemplate(params.prompt, ctx)
      if (!resolvedPrompt.trim()) throw new Error('AI action missing prompt')

      // Flags are NOT template-resolved — they're inserted unquoted into the
      // shell command, so allowing user-controlled task/project text in there
      // would be a shell-injection vector. Templates belong in the prompt
      // (which is shell-quoted). Engine + dialog mirror this guard.
      const rawFlags = typeof params.flags === 'string' ? params.flags : undefined
      if (rawFlags?.includes('{{')) {
        throw new Error(
          'AI action: template variables are not allowed in flags — put them in the prompt'
        )
      }

      const command = buildAiHeadlessCommand(
        { provider: providerId, prompt: resolvedPrompt, flags: rawFlags },
        {
          id: row.id,
          type: row.type,
          headlessCommand: row.headless_command,
          defaultFlags: row.default_flags
        }
      )
      if (!command) {
        throw new Error(
          `AI action: provider "${providerId}" has no headless command template configured`
        )
      }
      return { command, cwd, timeoutMs: AI_ACTION_TIMEOUT_MS }
    }

    if (action.type === 'run_command') {
      const command = resolveTemplate(params.command, ctx)
      if (!command.trim()) throw new Error('run_command action missing command')
      return { command, cwd, timeoutMs: ACTION_TIMEOUT_MS }
    }

    throw new Error(`Unknown action type: "${(action as ActionConfig).type}"`)
  }

  /** The computer an event's actions run on: the task's, else the project's. */
  private taskAccessible(automation: Automation, taskId?: string): Promise<boolean> {
    return taskId && this.taskDeps.canEditTask
      ? this.taskDeps.canEditTask(automation.project_id, taskId)
      : Promise.resolve(true)
  }

  private async computerFor(event: AutomationEvent): Promise<string | null> {
    const routing = getAutomationCommandRouting()
    if (!routing) return null
    return routing.computerFor({
      ...(event.taskId ? { taskId: event.taskId } : {}),
      ...(event.projectId ? { projectId: event.projectId } : {})
    })
  }

  private async runResolvedAction(
    resolved: { command: string; cwd?: string; timeoutMs: number },
    computerId: string | null,
    projectId: string | null | undefined
  ): Promise<{ outputTail: string | null }> {
    const routing = getAutomationCommandRouting()
    if (computerId == null || !routing) refuseNoComputer({ op: 'automation.run' })
    {
      const result = await routing.run(computerId, {
        command: resolved.command,
        ...(resolved.cwd ? { cwd: resolved.cwd } : {}),
        ...(projectId ? { projectId } : {}),
        timeoutMs: resolved.timeoutMs
      })
      const outputTail = trimOutputTail(`${result.stdout}${result.stderr}`)
      if (result.timedOut || result.status !== 0) {
        throw new AutomationCommandError(
          `Command failed${result.timedOut ? ' (timed out)' : ''}: exit ${result.status ?? 'none'}\n${result.stderr}`,
          outputTail
        )
      }
      return { outputTail }
    }
  }

  // Build the timeline activity event for a completed run. Returns `null` when
  // there's no task to attribute it to. The caller hands this to the
  // `automations:complete-run` named transaction, which records it atomically
  // with the run-completion writes via the synchronous recorder in the worker.
  private buildAutomationTimelineEvent(
    automation: Automation,
    event: AutomationEvent,
    runId: string,
    status: 'success' | 'error' | 'skipped',
    error: string | null
  ): RecordActivityEventInput | null {
    if (!event.taskId || status === 'skipped') return null

    return {
      entityType: 'automation_run',
      entityId: runId,
      projectId: event.projectId ?? automation.project_id,
      taskId: event.taskId,
      kind: status === 'success' ? 'automation.run_succeeded' : 'automation.run_failed',
      actorType: 'automation',
      source: 'automations',
      summary: `Automation "${automation.name}" ${status === 'success' ? 'succeeded' : 'failed'}`,
      payload: {
        automationId: automation.id,
        automationName: automation.name,
        status,
        error
      }
    }
  }

  private async buildTemplateContext(
    event: AutomationEvent,
    computerId: string | null = null
  ): Promise<TemplateContext> {
    const ctx: TemplateContext = {
      trigger: {
        old_status: event.oldStatus,
        new_status: event.newStatus
      }
    }

    if (event.taskId) {
      const task = await this.db.get<{
        id: string
        name: string
        status: string
        priority: number
        branch: string | null
        agent_id: string | null
        project_id: string
      }>(
        'SELECT id, title AS name, status, priority, worktree_parent_branch AS branch, agent_id, project_id FROM tasks WHERE id = ?',
        [event.taskId]
      )
      if (task) {
        // Read flags from provider_config JSON
        let agentFlags: string | null = null
        if (task.agent_id) {
          const raw = await this.db.get<{ provider_config: string | null }>(
            'SELECT provider_config FROM tasks WHERE id = ?',
            [event.taskId]
          )
          if (raw?.provider_config) {
            try {
              const config = JSON.parse(raw.provider_config)
              agentFlags = config[task.agent_id]?.flags ?? null
            } catch {
              /* ignore */
            }
          }
        }
        // The worktree path lives on the computer the actions run on (§9 Phase 7c/7e);
        // the hub holds no copy to fall back on.
        const routing = getAutomationCommandRouting()
        const worktreePath =
          routing && computerId != null
            ? ((await routing.taskPaths?.(computerId, task.id))?.worktreePath ?? null)
            : null
        ctx.task = {
          id: task.id,
          name: task.name,
          status: task.status,
          priority: task.priority,
          worktree_path: worktreePath,
          branch: task.branch,
          agent_id: task.agent_id,
          agent_flags: agentFlags
        }
      }
    }

    if (event.projectId) {
      const project = await this.db.get<{ id: string; name: string }>(
        'SELECT id, name FROM projects WHERE id = ?',
        [event.projectId]
      )
      if (project) {
        // `{{project.path}}` and the default cwd are the project's folder on the
        // computer the actions run on (none: unknown — the run is refused anyway).
        const path =
          computerId != null ? await recordedProjectRoot(this.db, project.id, computerId) : null
        ctx.project = { id: project.id, name: project.name, path }
      }
    }

    return ctx
  }

  private async pruneOldRuns(automationId: string): Promise<void> {
    await this.db.run(
      `DELETE FROM automation_runs WHERE automation_id = ? AND id NOT IN (
        SELECT id FROM automation_runs WHERE automation_id = ? ORDER BY started_at DESC LIMIT ?
      )`,
      [automationId, automationId, MAX_RUNS_PER_AUTOMATION]
    )
  }

  async executeManual(automationId: string): Promise<AutomationRun> {
    const row = await this.db.get<AutomationRow>('SELECT * FROM automations WHERE id = ?', [
      automationId
    ])
    if (!row) throw new Error('Automation not found')
    const automation = parseAutomationRow(row)
    const task = await activeAutomationTask(this.db, automation)
    if (automation.task_id && (!task || !(await this.taskAccessible(automation, task.id)))) {
      throw new Error('The linked task is unavailable.')
    }
    const event: AutomationEvent = {
      type: 'manual',
      projectId: automation.project_id,
      taskId: task?.id,
      automationId: automation.id
    }
    if (
      automation.actions.some((action) => !isTaskAction(action)) &&
      (await this.computerFor(event)) == null
    ) {
      refuseNoComputer({ op: 'automation.run', detail: { automationId: automation.id } })
    }
    const skipReason =
      task && !(await this.evaluateConditions(automation, event))
        ? 'Conditions did not match'
        : undefined
    const id = await this.executeAutomation(automation, event, { skipReason })
    return (await this.db.get<AutomationRun>('SELECT * FROM automation_runs WHERE id = ?', [id]))!
  }
}
