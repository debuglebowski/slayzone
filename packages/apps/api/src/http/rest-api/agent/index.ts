/**
 * `/api/agent/:id/*` — drive a task's MAIN agent whatever it runs in (`slay agent`).
 * The task's mode picks the side: a chat tab goes through the chat core
 * (`../chat/_chat.ts`), a terminal through the pty runtime — the same calls
 * `slay chat` and `slay pty` make, so an orchestrator never has to know which.
 *
 *   GET  status     { kind, mode, state, … }
 *   POST start      → { kind, started }: start the agent without a message (no-op if running)
 *   POST send       { text, deliver? } → chat: queued like the composer (`deliver: 'steer'` = into the
 *                   running turn; required mid-turn); pty: submitted
 *   GET  wait       ?timeout= → { outcome: idle | prompt | dead | error | timeout }
 *   GET  controlled/wait ?since=&timeout= → { events, since, outcome }: the first of the
 *                   tasks it controls to settle or wait on a prompt (`_controlled.ts`)
 *   GET  read       ?last=&verbose= → text: chat transcript / terminal buffer
 *   POST interrupt  chat: stop the turn; pty: Ctrl-C
 *   POST pause      hibernate the agent now: it stops, its conversation stays, it resumes
 *                   when the task is opened (a chat: on its next message). 409 with why not
 */
import type { Express, Request, Response } from 'express'
import type { ChatAttachment } from '@slayzone/terminal-contracts'
import { formatChatTranscript } from '@slayzone/terminal/chat-transcript'
import { chatHistoryTranscript } from '@slayzone/terminal/chat-history'
import type { ChatAccess, PtyAccess, RestApiDeps } from '../types'
import { NOT_AVAILABLE_STANDALONE } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import {
  chatOpts,
  ChatRouteError,
  sendChatError,
  turnStatus,
  withChatTabHistory,
  type ChatTarget
} from '../chat/_chat'
import { waitForChat } from '../chat/_wait'
import { ensureStarted, parseDelivery, sendChatMessage } from '../chat/act'
import { waitForPtyState } from '../pty/_wait'
import { startMainPty } from '../pty/_start-main'
import { controlledWaitHandler } from './_controlled'
import { pauseTaskAgent } from '@slayzone/terminal/hub'

const AUTO_START_TIMEOUT_MS = 5_000

type Agent =
  | { kind: 'chat'; chat: ChatAccess; target: ChatTarget }
  | { kind: 'pty'; pty: PtyAccess; taskId: string; sessionId: string; mode: string }

const intParam = (v: unknown): number | undefined => {
  if (typeof v !== 'string' || v === '') return undefined
  const n = Number(v)
  return Number.isInteger(n) ? n : undefined
}

/** `?timeout=` in ms for the waits: default 60 s, 1 s to 1 h. */
const waitTimeoutMs = (req: Request): number =>
  Math.min(Math.max(intParam(req.query.timeout) ?? 60_000, 1000), 3_600_000)

async function resolveAgent(deps: RestApiDeps, taskRef: string): Promise<Agent> {
  if (!deps.chat) throw new ChatRouteError(501, NOT_AVAILABLE_STANDALONE)
  const task = await resolveByIdPrefix<{ id: string }>(deps.db, 'tasks', taskRef, 'Task', 'id')
  if (isResolveFailure(task)) throw new ChatRouteError(task.status, task.error)
  const launch = await deps.chat.launch(task.row.id)
  if (launch.kind === 'chat')
    return {
      kind: 'chat',
      chat: deps.chat,
      target: {
        taskId: launch.taskId,
        tabId: launch.tabId,
        sessionId: launch.sessionId,
        mode: launch.mode,
        isMain: true
      }
    }
  if (!deps.pty) throw new ChatRouteError(501, NOT_AVAILABLE_STANDALONE)
  return {
    kind: 'pty',
    pty: deps.pty,
    taskId: launch.taskId,
    sessionId: launch.sessionId,
    mode: launch.mode
  }
}

function agentHandler(
  deps: RestApiDeps,
  handle: (agent: Agent, req: Request, res: Response) => Promise<void>
) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await handle(await resolveAgent(deps, String(req.params.id)), req, res)
    } catch (err) {
      sendChatError(res, err)
    }
  }
}

/** Start a cold main terminal the way `slay pty submit` does. */
async function ensurePty(
  deps: RestApiDeps,
  agent: Extract<Agent, { kind: 'pty' }>
): Promise<boolean> {
  if (agent.pty.hasLivePty(agent.sessionId)) return false
  const r = await startMainPty(deps, agent.pty, agent.taskId, { timeoutMs: AUTO_START_TIMEOUT_MS })
  if (r === 'no-window') throw new ChatRouteError(503, 'No window available to start the terminal')
  if (r === 'timeout') throw new ChatRouteError(504, 'Terminal start timed out')
  if (r === 'error' || r === 'no-task')
    throw new ChatRouteError(500, 'The terminal could not be started')
  return true
}

const NOT_RUNNING = 'The agent is not running'
/** A terminal agent reads files from paths typed in the message, never from blocks. */
const FILES_AS_PATHS = 'This agent takes images as paths in the text, not as attached files'

/**
 * Where a message to a task's main agent goes, and so how its files travel: a chat
 * agent's tab (files are uploaded to it; `mode` says whether its chat takes them as
 * blocks), or a terminal (`mode`; images go as paths in the text).
 */
export type TaskAgentTarget =
  | { kind: 'chat'; tabId: string; mode: string }
  | { kind: 'pty'; mode: string }

export async function taskAgentTarget(deps: RestApiDeps, taskId: string): Promise<TaskAgentTarget> {
  const agent = await resolveAgent(deps, taskId)
  return agent.kind === 'chat'
    ? { kind: 'chat', tabId: agent.target.tabId, mode: agent.target.mode }
    : { kind: 'pty', mode: agent.mode }
}

/**
 * Deliver text into a task's main agent, the way `POST /api/agent/:id/send` does: queued
 * as a chat message, or submitted to the terminal (started first when cold). Used by the
 * app (`agentMessage.send`, findings, snooze wakes). `startIfCold: false`: an agent that is
 * not running, chat or terminal, is left alone (409) — starting a terminal one opens its
 * task in the app, which must not pull the user away from where they are, and a wake
 * must not start an agent the user stopped.
 */
export async function sendToTaskAgent(
  deps: RestApiDeps,
  taskId: string,
  text: string,
  opts: { startIfCold?: boolean; messageId?: string; attachments?: readonly ChatAttachment[] } = {}
): Promise<{ kind: 'chat'; tabId: string; messageId: string } | { kind: 'pty' }> {
  const agent = await resolveAgent(deps, taskId)
  if (agent.kind === 'chat') {
    const sent = await sendChatMessage(agent.chat, agent.target, {
      text,
      messageId: opts.messageId,
      ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
      deliver: 'queue',
      ...(opts.startIfCold === false ? { ifNotRunning: NOT_RUNNING } : {})
    })
    return { kind: 'chat', tabId: agent.target.tabId, messageId: sent.messageId }
  }
  if (opts.attachments?.length) throw new ChatRouteError(400, FILES_AS_PATHS)
  if (opts.startIfCold === false && !agent.pty.hasLivePty(agent.sessionId))
    throw new ChatRouteError(409, NOT_RUNNING)
  await ensurePty(deps, agent)
  if (!(await agent.pty.submitPty(agent.sessionId, text)))
    throw new ChatRouteError(404, 'PTY session could not accept input')
  return { kind: 'pty' }
}

export function registerAgentRoutes(app: Express, deps: RestApiDeps): void {
  app.get(
    '/api/agent/:id/status',
    agentHandler(deps, async (agent, _req, res) => {
      if (agent.kind === 'chat') {
        const status = await turnStatus(agent.chat, agent.target)
        res.json({
          ok: true,
          data: {
            kind: 'chat',
            taskId: agent.target.taskId,
            mode: agent.target.mode,
            state: status?.state ?? 'not-spawned',
            turnOpen: status?.turnOpen ?? false,
            pendingPrompts: status?.pendingRequestIds.length ?? 0
          }
        })
        return
      }
      const live = agent.pty.hasLivePty(agent.sessionId)
      res.json({
        ok: true,
        data: {
          kind: 'pty',
          taskId: agent.taskId,
          mode: agent.mode,
          sessionId: agent.sessionId,
          state: live ? (agent.pty.getState(agent.sessionId) ?? 'running') : 'not-spawned',
          turnOpen: live && agent.pty.getState(agent.sessionId) === 'running',
          pendingPrompts: 0
        }
      })
    })
  )

  app.post(
    '/api/agent/:id/start',
    agentHandler(deps, async (agent, _req, res) => {
      if (agent.kind === 'chat') {
        const started = await ensureStarted(agent.chat, agent.target)
        res.json({ ok: true, data: { kind: 'chat', taskId: agent.target.taskId, started } })
        return
      }
      const started = await ensurePty(deps, agent)
      res.json({
        ok: true,
        data: { kind: 'pty', taskId: agent.taskId, sessionId: agent.sessionId, started }
      })
    })
  )

  app.post(
    '/api/agent/:id/send',
    agentHandler(deps, async (agent, req, res) => {
      const body = (req.body ?? {}) as {
        text?: unknown
        deliver?: unknown
        steer?: unknown
        messageId?: unknown
      }
      if (typeof body.text !== 'string' || body.text.trim() === '')
        throw new ChatRouteError(400, 'text must be a non-empty string')
      if (agent.kind === 'chat') {
        const sent = await sendChatMessage(agent.chat, agent.target, {
          text: body.text,
          messageId: typeof body.messageId === 'string' ? body.messageId : undefined,
          deliver: parseDelivery(body)
        })
        res.json({ ok: true, data: { kind: 'chat', taskId: agent.target.taskId, ...sent } })
        return
      }
      const started = await ensurePty(deps, agent)
      if (!(await agent.pty.submitPty(agent.sessionId, body.text)))
        throw new ChatRouteError(404, 'PTY session could not accept input')
      res.json({
        ok: true,
        data: { kind: 'pty', taskId: agent.taskId, sessionId: agent.sessionId, started }
      })
    })
  )

  // Always 200 with an outcome, as `/api/chat/:id/wait`.
  app.get(
    '/api/agent/:id/wait',
    agentHandler(deps, async (agent, req, res) => {
      const timeoutMs = waitTimeoutMs(req)
      const abort = new AbortController()
      res.on('close', () => abort.abort())
      if (agent.kind === 'chat') {
        const result = await waitForChat(agent.chat, agent.target, {
          until: 'idle',
          timeoutMs,
          signal: abort.signal
        })
        if (!abort.signal.aborted) res.json({ ok: true, data: { kind: 'chat', ...result } })
        return
      }
      if (!agent.pty.hasLivePty(agent.sessionId)) {
        res.json({ ok: true, data: { kind: 'pty', outcome: 'dead', state: 'not-spawned' } })
        return
      }
      const result = await waitForPtyState(
        agent.pty,
        agent.sessionId,
        'idle',
        timeoutMs,
        abort.signal
      )
      if (abort.signal.aborted) return
      res.json({
        ok: true,
        data: {
          kind: 'pty',
          outcome: result.outcome === 'reached' ? 'idle' : result.outcome,
          state: result.state
        }
      })
    })
  )

  // The tasks `:id` controls (an orchestrator's wait): not `:id`'s own agent.
  app.get('/api/agent/:id/controlled/wait', controlledWaitHandler(deps, waitTimeoutMs))

  app.get(
    '/api/agent/:id/read',
    agentHandler(deps, async (agent, req, res) => {
      const last = intParam(req.query.last)
      if (agent.kind === 'chat') {
        const rows = await withChatTabHistory(agent.chat, agent.target, (history) =>
          chatHistoryTranscript(history, {
            last,
            verbose: req.query.verbose === '1' || req.query.verbose === 'true'
          })
        )
        res.type('text/plain').send(formatChatTranscript(rows))
        return
      }
      // The computer holds the only scrollback: a read is a round trip.
      const buffer = await agent.pty.getBuffer(agent.sessionId)
      if (buffer === null) throw new ChatRouteError(404, 'The terminal has no session')
      const lines = buffer.split('\n')
      res
        .type('text/plain')
        .send(last !== undefined && last >= 0 ? lines.slice(-last).join('\n') : buffer)
    })
  )

  app.post('/api/agent/:id/pause', async (req, res) => {
    const task = await resolveByIdPrefix<{ id: string }>(
      deps.db,
      'tasks',
      String(req.params.id),
      'Task',
      'id'
    )
    if (isResolveFailure(task)) {
      res.status(task.status).json({ ok: false, error: task.error })
      return
    }
    try {
      await pauseTaskAgent(task.row.id)
      res.json({ ok: true, data: { taskId: task.row.id, paused: true } })
    } catch (err) {
      res.status(409).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post(
    '/api/agent/:id/interrupt',
    agentHandler(deps, async (agent, _req, res) => {
      if (agent.kind === 'chat') {
        const status = await turnStatus(agent.chat, agent.target)
        if (status?.turnOpen)
          await agent.chat.deps().ops.interrupt(await chatOpts(agent.chat, agent.target))
        res.json({ ok: true, data: { kind: 'chat', interrupted: status?.turnOpen === true } })
        return
      }
      const ok =
        agent.pty.hasLivePty(agent.sessionId) && (await agent.pty.writePty(agent.sessionId, '\x03'))
      res.json({ ok: true, data: { kind: 'pty', interrupted: ok } })
    })
  )
}
