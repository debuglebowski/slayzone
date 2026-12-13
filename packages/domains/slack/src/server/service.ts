import type { SlayzoneDb } from '@slayzone/platform'
import type { NeedsYouNoticeKind } from '@slayzone/task-contracts'
import {
  SLACK_APP_TOKEN,
  SLACK_BOT_TOKEN,
  SLACK_SHORTCUT_CALLBACK_ID,
  type SlackChannelLink,
  type SlackConnectionState,
  type SlackStatus
} from '../index'
import { HELP_TEXT, parseSlackCommand, stripLeadingMentions, type SlackCommand } from './commands'
import { escapeSlack, slackLink, slackToPlain } from './markup'
import {
  createSocketModeConnection,
  type SocketLike,
  type SocketModeConnection,
  type SocketModeEnvelope
} from './socket-mode'
import {
  findRun,
  getChannelProjectId,
  getMainProjectId,
  linkChannel,
  listChannelLinks,
  markRunNotified,
  recordRun,
  setMainProjectId,
  SLACK_APP_TOKEN_REF,
  SLACK_BOT_TOKEN_REF,
  unlinkChannel
} from './store'
import { createSlackWebApi, SlackApiError, type SlackWebApi } from './web-api'

/**
 * The SlayZone Slack app on the hub.
 *
 * ENTRY POINTS (all read the grammar in `commands.ts`):
 *   - `/slay …`: answered through the command's `response_url` (any channel, the bot a
 *     member or not). A `run` also posts a visible message, whose thread it reports to.
 *   - `@SlayZone …` in a channel or thread: answered in the thread. A `run` in a thread
 *     gives the agent the thread's messages.
 *   - a DM to the bot: answered in the DM.
 *   - the message shortcut *Create SlayZone task*: that message becomes a task.
 *
 * WHO: the Slack user's email (`users.info`) names a hub account
 * ({@link SlackHubDeps.findUser}); every action then runs as that account, through the
 * same access check the app uses (edit a project to add a task, run its work to start
 * an agent, manage it to link a channel). A hub without sign-in has no accounts and
 * lets anyone do anything, so the app does not run there.
 *
 * WHERE: the command's `-p <project>`, else the channel's linked project, else the
 * app's main project.
 *
 * A capture lands in the project's Inbox (its triage column), assigned to the sender.
 * A run creates a temporary task with a chat agent (it starts with no app window open;
 * a terminal agent needs one) and sends it the instruction plus where it came from.
 * When that task enters Needs you, the thread hears about it once per entry, after the
 * same short settle the phone push uses.
 *
 * Never throws into the hub: Slack being down or misconfigured shows in
 * {@link SlackService.status} and the diagnostics record.
 */

export interface SlackHubUser {
  id: string
  name: string
  email: string
}

export type SlackProjectNeed = 'edit' | 'run' | 'manage'

export interface SlackHubDeps {
  db: SlayzoneDb
  /** Why this hub cannot run the app (no sign-in, integrations off), or null. */
  unavailableReason(): string | null
  /** The enabled hub account with this email, or null. */
  findUser(email: string): Promise<SlackHubUser | null>
  /** Whether `userId` may do `need` on the project. */
  mayUseProject(userId: string, projectId: string, need: SlackProjectNeed): Promise<boolean>
  /** Creates a task as `userId`. */
  createTask(
    userId: string,
    input: {
      projectId: string
      title: string
      description?: string
      temporary: boolean
      agentId?: string
    }
  ): Promise<{ id: string; title: string }>
  /** The chat-capable agent a run in this project uses. */
  runAgentId(projectId: string): Promise<string>
  /** Sends `prompt` to the task's main agent as `userId`, starting it. */
  startAgent(userId: string, taskId: string, prompt: string): Promise<void>
  /** The first line of the task agent's latest reply, if any. */
  latestReply(taskId: string): Promise<string | null>
  /** Whether the task is still in Needs you (after the settle). */
  isInNeedsYou(taskId: string): boolean
  /** A link that opens the task in the app. */
  taskLink(taskId: string): string
  /** Integration credentials (encrypted with the hub's key ring). */
  credentials: {
    find(ref: string): Promise<string | null>
    store(ref: string, secret: string): Promise<void>
    remove(ref: string): Promise<void>
  }
  record?(
    level: 'info' | 'warn' | 'error',
    message: string,
    payload?: Record<string, unknown>
  ): void
  /** Tests: Slack's API host and socket. */
  apiAddress?: string
  fetch?: typeof fetch
  connect?: (url: string) => SocketLike
  setTimer?: (fn: () => void, ms: number) => () => void
  settleMs?: number
}

export interface SlackService {
  /** Reads the stored tokens and connects when both are there. */
  start(): Promise<void>
  stop(): void
  status(): Promise<SlackStatus>
  /** Stores both tokens (checked against Slack first) and reconnects. */
  setTokens(tokens: { botToken: string; appToken: string }): Promise<SlackStatus>
  clearTokens(): Promise<SlackStatus>
  setMainProject(projectId: string | null): Promise<void>
  channelLinks(): Promise<SlackChannelLink[]>
  unlinkChannel(channelId: string): Promise<boolean>
  /** The hub's Needs-you edges (`needs-you-watch.ts`). */
  onNeedsYouEntered(entry: { taskId: string; kind: NeedsYouNoticeKind }): void
  onNeedsYouLeft(taskId: string): void
}

/** Where a request came from, and how to answer it. */
interface Origin {
  slackUserId: string
  channelId: string
  /** The message the request is (mention, DM, shortcut target); absent for `/slay`. */
  messageTs?: string
  /** The thread it is in, when it is in one. */
  threadTs?: string
  isDm: boolean
  /** Answer privately here (`/slay`, the shortcut). */
  responseUrl?: string
}

const TITLE_MAX = 120
const PROMPT_THREAD_MAX = 12_000

/** How much of the agent's last reply a run's report quotes. */
const REPLY_MAX = 1500
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

const NOTICE: Record<NeedsYouNoticeKind, string> = {
  ready: 'finished',
  asks: 'needs your input',
  error: 'stopped on an error'
}

export function createSlackService(deps: SlackHubDeps): SlackService {
  const record = deps.record ?? ((): void => undefined)
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      t.unref?.()
      return () => clearTimeout(t)
    })
  const settleMs = deps.settleMs ?? 3_000

  let botToken: string | undefined
  let appToken: string | undefined
  let socket: SocketModeConnection | null = null
  let identity: { team?: string; botUserId?: string } = {}
  let blocked: string | null = null

  const api: SlackWebApi = createSlackWebApi({
    botToken: () => botToken,
    appToken: () => appToken,
    address: deps.apiAddress,
    fetch: deps.fetch
  })

  /** users.info answers, for 10 minutes (one request per user per burst). */
  const users = new Map<string, { at: number; info: Promise<{ name: string; email?: string }> }>()
  function slackUser(userId: string): Promise<{ name: string; email?: string }> {
    const hit = users.get(userId)
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.info
    const info = api.usersInfo(userId)
    users.set(userId, { at: Date.now(), info })
    info.catch(() => users.delete(userId))
    return info
  }
  const userName = async (id: string): Promise<string | undefined> => (await slackUser(id)).name
  const plain = (text: string): Promise<string> => slackToPlain(text, userName)

  // ── connection ────────────────────────────────────────────────────────────

  async function loadTokens(): Promise<void> {
    botToken = (await deps.credentials.find(SLACK_BOT_TOKEN_REF).catch(() => null)) ?? undefined
    appToken = (await deps.credentials.find(SLACK_APP_TOKEN_REF).catch(() => null)) ?? undefined
  }

  async function connect(): Promise<void> {
    socket?.stop()
    socket = null
    blocked = deps.unavailableReason()
    if (blocked || !botToken || !appToken) return
    try {
      const me = await api.authTest()
      identity = { team: me.url, botUserId: me.userId }
    } catch (err) {
      record('warn', `slack: auth.test failed: ${(err as Error).message}`)
    }
    socket = createSocketModeConnection({
      api,
      handle,
      connect: deps.connect,
      setTimer: deps.setTimer,
      record: (level, message) => record(level, message)
    })
    socket.start()
  }

  function connectionState(): SlackConnectionState {
    if (!botToken || !appToken) return { kind: 'unconfigured' }
    if (blocked) return { kind: 'unavailable', reason: blocked }
    const s = socket?.state() ?? { kind: 'stopped' as const }
    if (s.kind === 'connected') return { kind: 'connected', since: s.since, ...identity }
    if (s.kind === 'connecting') return { kind: 'connecting', lastError: s.lastError }
    return { kind: 'connecting' }
  }

  // ── envelopes ─────────────────────────────────────────────────────────────

  function handle(envelope: SocketModeEnvelope): object | undefined {
    const p = envelope.payload ?? {}
    if (envelope.type === 'slash_commands') {
      const command = parseSlackCommand(String(p.text ?? ''))
      if (command.kind === 'help') return { response_type: 'ephemeral', text: HELP_TEXT }
      if (command.kind === 'invalid') return { response_type: 'ephemeral', text: command.reason }
      void run(command, {
        slackUserId: String(p.user_id),
        channelId: String(p.channel_id),
        isDm: String(p.channel_id).startsWith('D'),
        responseUrl: typeof p.response_url === 'string' ? p.response_url : undefined
      })
      return undefined
    }
    if (envelope.type === 'interactive') {
      if (p.type === 'message_action' && p.callback_id === SLACK_SHORTCUT_CALLBACK_ID) {
        void captureMessage(p)
      }
      return undefined
    }
    if (envelope.type === 'events_api') {
      const event = p.event ?? {}
      if (event.bot_id || event.subtype || !event.user) return undefined
      if (
        event.type === 'app_mention' ||
        (event.type === 'message' && event.channel_type === 'im')
      ) {
        const text = stripLeadingMentions(String(event.text ?? ''))
        const origin: Origin = {
          slackUserId: String(event.user),
          channelId: String(event.channel),
          messageTs: String(event.ts),
          threadTs: typeof event.thread_ts === 'string' ? event.thread_ts : undefined,
          isDm: event.channel_type === 'im'
        }
        const command = parseSlackCommand(text)
        if (command.kind === 'help' || command.kind === 'invalid') {
          void reply(origin, command.kind === 'help' ? HELP_TEXT : command.reason)
        } else {
          void run(command, origin)
        }
      }
    }
    return undefined
  }

  /** Answers where the request came from: privately for `/slay` and the shortcut, in
   *  the thread (or the DM) otherwise. */
  async function reply(origin: Origin, text: string): Promise<void> {
    try {
      if (origin.responseUrl) {
        await api.respond(origin.responseUrl, { text, ephemeral: true })
      } else {
        await api.postMessage({
          channel: origin.channelId,
          text,
          threadTs: origin.isDm ? origin.threadTs : (origin.threadTs ?? origin.messageTs)
        })
      }
    } catch (err) {
      record('warn', `slack: reply failed: ${(err as Error).message}`)
    }
  }

  class Refusal extends Error {}

  /** The hub account behind a Slack user. Refuses with a message for them. */
  async function hubUser(slackUserId: string): Promise<SlackHubUser> {
    const why = deps.unavailableReason()
    if (why) throw new Refusal(why)
    const info = await slackUser(slackUserId)
    if (!info.email) {
      throw new Refusal('SlayZone could not read your Slack email, so it cannot tell who you are.')
    }
    const user = await deps.findUser(info.email)
    if (!user) {
      throw new Refusal(
        `No SlayZone account on this hub uses ${escapeSlack(info.email)}. Ask an admin to add you.`
      )
    }
    return user
  }

  async function projectByRef(ref: string): Promise<{ id: string; name: string }> {
    const rows = await deps.db.all<{ id: string; name: string }>(
      'SELECT id, name FROM projects ORDER BY name COLLATE NOCASE'
    )
    const lower = ref.toLowerCase()
    const exact = rows.filter((r) => r.name.toLowerCase() === lower || r.id === ref)
    if (exact.length === 1) return exact[0]
    const byPrefix = rows.filter(
      (r) => r.name.toLowerCase().startsWith(lower) || r.id.startsWith(ref)
    )
    if (exact.length === 0 && byPrefix.length === 1) return byPrefix[0]
    const found = exact.length > 1 ? exact : byPrefix
    if (found.length === 0) throw new Refusal(`No project called “${escapeSlack(ref)}”.`)
    throw new Refusal(
      `“${escapeSlack(ref)}” matches ${found.length} projects. Use more of the name.`
    )
  }

  async function projectName(id: string): Promise<string> {
    const row = await deps.db.get<{ name: string }>('SELECT name FROM projects WHERE id = ?', [id])
    return row?.name ?? id
  }

  /** The project a request goes to, checked for `need`. */
  async function targetProject(
    user: SlackHubUser,
    origin: Origin,
    ref: string | undefined,
    need: SlackProjectNeed
  ): Promise<{ id: string; name: string }> {
    let project: { id: string; name: string } | null = null
    if (ref) project = await projectByRef(ref)
    if (!project && !origin.isDm) {
      const linked = await getChannelProjectId(deps.db, origin.channelId)
      if (linked) project = { id: linked, name: await projectName(linked) }
    }
    if (!project) {
      const main = await getMainProjectId(deps.db)
      if (main) project = { id: main, name: await projectName(main) }
    }
    if (!project) {
      throw new Refusal(
        'No project to use. Add `-p <project>`, link this channel with `/slay link <project>`, or ask an admin to set the main project.'
      )
    }
    if (!(await deps.mayUseProject(user.id, project.id, need))) {
      const what = need === 'run' ? 'run agents in' : need === 'manage' ? 'manage' : 'add tasks to'
      throw new Refusal(`You may not ${what} ${escapeSlack(project.name)}.`)
    }
    return project
  }

  async function permalink(channelId: string, ts: string | undefined): Promise<string | null> {
    if (!ts) return null
    return api.getPermalink(channelId, ts).catch(() => null)
  }

  const taskRef = (id: string, title: string): string => slackLink(deps.taskLink(id), title)

  async function run(command: SlackCommand, origin: Origin): Promise<void> {
    try {
      const user = await hubUser(origin.slackUserId)
      if (command.kind === 'capture') await capture(user, origin, command)
      else if (command.kind === 'run') await startRun(user, origin, command)
      else if (command.kind === 'link') await link(user, origin, command.project)
      else if (command.kind === 'unlink') await unlink(user, origin)
    } catch (err) {
      if (err instanceof Refusal) {
        await reply(origin, err.message)
        return
      }
      record('error', `slack: ${command.kind} failed: ${(err as Error).message}`)
      await reply(origin, `Something went wrong: ${escapeSlack((err as Error).message)}`)
    }
  }

  async function capture(
    user: SlackHubUser,
    origin: Origin,
    command: Extract<SlackCommand, { kind: 'capture' }>
  ): Promise<void> {
    const project = await targetProject(user, origin, command.project, 'edit')
    const link = await permalink(origin.channelId, origin.messageTs)
    const parts = [command.description ? await plain(command.description) : null]
    if (link) parts.push(`From Slack: ${link}`)
    const task = await deps.createTask(user.id, {
      projectId: project.id,
      title: clip(await plain(command.title), TITLE_MAX),
      description: parts.filter(Boolean).join('\n\n') || undefined,
      temporary: false
    })
    await reply(
      origin,
      `Added ${taskRef(task.id, task.title)} to the Inbox of ${escapeSlack(project.name)}.`
    )
  }

  /** The shortcut: a message becomes a task. */
  async function captureMessage(p: {
    user?: { id?: string }
    channel?: { id?: string }
    message?: { ts?: string; text?: string; user?: string }
    response_url?: string
  }): Promise<void> {
    const origin: Origin = {
      slackUserId: String(p.user?.id),
      channelId: String(p.channel?.id),
      messageTs: p.message?.ts,
      isDm: String(p.channel?.id).startsWith('D'),
      responseUrl: p.response_url
    }
    try {
      const user = await hubUser(origin.slackUserId)
      const project = await targetProject(user, origin, undefined, 'edit')
      const text = (await plain(p.message?.text ?? '')).trim()
      const author = p.message?.user
        ? await userName(p.message.user).catch(() => undefined)
        : undefined
      const link = await permalink(origin.channelId, origin.messageTs)
      const description = [
        text,
        [author ? `Message by @${author}` : null, link ? `From Slack: ${link}` : null]
          .filter(Boolean)
          .join(' · ')
      ]
        .filter(Boolean)
        .join('\n\n')
      const task = await deps.createTask(user.id, {
        projectId: project.id,
        title: clip(text.split('\n')[0] || 'Slack message', TITLE_MAX),
        description: description || undefined,
        temporary: false
      })
      await reply(
        origin,
        `Added ${taskRef(task.id, task.title)} to the Inbox of ${escapeSlack(project.name)}.`
      )
    } catch (err) {
      if (err instanceof Refusal) return reply(origin, err.message)
      record('error', `slack: shortcut failed: ${(err as Error).message}`)
      await reply(origin, `Something went wrong: ${escapeSlack((err as Error).message)}`)
    }
  }

  async function startRun(
    user: SlackHubUser,
    origin: Origin,
    command: Extract<SlackCommand, { kind: 'run' }>
  ): Promise<void> {
    const project = await targetProject(user, origin, command.project, 'run')
    const instruction = await plain(command.instruction)
    const agentId = await deps.runAgentId(project.id)

    // The thread the run reports to: the one it was asked in, else its own message
    // (a mention or DM), else (`/slay`) a message posted for it now.
    let threadTs = origin.threadTs ?? origin.messageTs
    if (!threadTs) {
      try {
        const posted = await api.postMessage({
          channel: origin.channelId,
          text: `<@${origin.slackUserId}> started a SlayZone agent: ${escapeSlack(clip(instruction, 300))}`
        })
        threadTs = posted.ts
      } catch (err) {
        if (
          err instanceof SlackApiError &&
          (err.code === 'not_in_channel' || err.code === 'channel_not_found')
        ) {
          throw new Refusal('Invite @SlayZone to this channel first, so the agent can answer here.')
        }
        throw err
      }
    }

    const task = await deps.createTask(user.id, {
      projectId: project.id,
      title: clip(instruction.split('\n')[0], TITLE_MAX),
      temporary: true,
      agentId
    })
    await recordRun(deps.db, {
      taskId: task.id,
      channelId: origin.channelId,
      threadTs,
      slackUserId: origin.slackUserId
    })
    const prompt = await runPrompt(user, origin, instruction, threadTs)
    try {
      await deps.startAgent(user.id, task.id, prompt)
    } catch (err) {
      await postInThread(
        origin.channelId,
        threadTs,
        `The agent did not start: ${escapeSlack((err as Error).message)}`
      )
      return
    }
    const where = `${taskRef(task.id, task.title)} in ${escapeSlack(project.name)}`
    if (origin.responseUrl) {
      await reply(origin, `Started ${where}. It answers in the thread.`)
    } else {
      await postInThread(
        origin.channelId,
        threadTs,
        `Started ${where}. I’ll reply here when it is done or needs you.`
      )
    }
  }

  /** The instruction, then where it came from: the agent can reach back. */
  async function runPrompt(
    user: SlackHubUser,
    origin: Origin,
    instruction: string,
    threadTs: string
  ): Promise<string> {
    const channel = origin.isDm
      ? 'a direct message'
      : `#${(await api.channelName(origin.channelId).catch(() => undefined)) ?? origin.channelId}`
    const link = await permalink(origin.channelId, threadTs)
    const lines = [
      instruction,
      '',
      '---',
      `Asked from Slack by ${user.name} (${user.email}) in ${channel}, ${new Date().toISOString()}.`
    ]
    if (link) lines.push(`Slack thread: ${link}`)
    if (origin.threadTs) {
      const messages = await api.replies(origin.channelId, origin.threadTs).catch(() => [])
      const thread: string[] = []
      for (const m of messages) {
        if (m.ts === origin.messageTs) continue
        const who = m.user ? ((await userName(m.user).catch(() => undefined)) ?? m.user) : 'a bot'
        thread.push(`@${who}: ${await plain(m.text)}`)
      }
      if (thread.length > 0) {
        lines.push('', 'The thread so far:', clip(thread.join('\n\n'), PROMPT_THREAD_MAX))
      }
    }
    return lines.join('\n')
  }

  async function link(user: SlackHubUser, origin: Origin, ref: string): Promise<void> {
    if (origin.isDm) throw new Refusal('Link a channel from inside that channel.')
    const project = await projectByRef(ref)
    if (!(await deps.mayUseProject(user.id, project.id, 'manage'))) {
      throw new Refusal(
        `Only someone who manages ${escapeSlack(project.name)} can link a channel to it.`
      )
    }
    const previous = await getChannelProjectId(deps.db, origin.channelId)
    if (
      previous &&
      previous !== project.id &&
      !(await deps.mayUseProject(user.id, previous, 'manage'))
    ) {
      throw new Refusal(
        `This channel is linked to ${escapeSlack(await projectName(previous))}, which you do not manage.`
      )
    }
    const channelName = (await api.channelName(origin.channelId).catch(() => undefined)) ?? null
    await linkChannel(deps.db, {
      channelId: origin.channelId,
      channelName,
      projectId: project.id,
      userId: user.id
    })
    await reply(origin, `Tasks from this channel now go to ${escapeSlack(project.name)}.`)
  }

  async function unlink(user: SlackHubUser, origin: Origin): Promise<void> {
    const linked = await getChannelProjectId(deps.db, origin.channelId)
    if (!linked) throw new Refusal('This channel is not linked to a project.')
    if (!(await deps.mayUseProject(user.id, linked, 'manage'))) {
      throw new Refusal(
        `Only someone who manages ${escapeSlack(await projectName(linked))} can unlink it.`
      )
    }
    await unlinkChannel(deps.db, origin.channelId)
    await reply(origin, 'Unlinked. Tasks from this channel go to the main project again.')
  }

  async function postInThread(channel: string, threadTs: string, text: string): Promise<void> {
    try {
      await api.postMessage({ channel, threadTs, text })
    } catch (err) {
      record('warn', `slack: thread reply failed: ${(err as Error).message}`)
    }
  }

  // ── Needs you → the run's thread ──────────────────────────────────────────

  const settling = new Map<string, () => void>()

  async function report(taskId: string, kind: NeedsYouNoticeKind): Promise<void> {
    const run = await findRun(deps.db, taskId)
    if (!run || !botToken) return
    const task = await deps.db.get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', [
      taskId
    ])
    if (!task) return
    const lines = [`<@${run.slackUserId}> ${taskRef(taskId, task.title)} ${NOTICE[kind]}.`]
    // What it said last: its answer, or its question.
    if (kind === 'ready' || kind === 'asks') {
      const said = await deps.latestReply(taskId).catch(() => null)
      // Quoted line by line (a `>` holds one line), clipped well under Slack's limit.
      if (said)
        lines.push(
          clip(said, REPLY_MAX)
            .split('\n')
            .map((line) => `> ${escapeSlack(line)}`)
            .join('\n')
        )
    }
    await postInThread(run.channelId, run.threadTs, lines.join('\n'))
    await markRunNotified(deps.db, taskId, kind)
  }

  // ── the service ───────────────────────────────────────────────────────────

  async function status(): Promise<SlackStatus> {
    return { state: connectionState(), mainProjectId: await getMainProjectId(deps.db) }
  }

  return {
    async start() {
      await loadTokens()
      await connect()
    },
    stop() {
      socket?.stop()
      socket = null
      for (const cancel of settling.values()) cancel()
      settling.clear()
    },
    status,
    async setTokens(tokens) {
      const bot = tokens.botToken.trim()
      const app = tokens.appToken.trim()
      if (!SLACK_BOT_TOKEN.test(bot)) throw new Error('The bot token starts with xoxb-.')
      if (!SLACK_APP_TOKEN.test(app)) throw new Error('The app-level token starts with xapp-.')
      // Checked against Slack before anything is stored.
      const probe = createSlackWebApi({
        botToken: () => bot,
        appToken: () => app,
        address: deps.apiAddress,
        fetch: deps.fetch
      })
      try {
        await probe.authTest()
      } catch (err) {
        throw new Error(
          `Slack refused the bot token (${(err as SlackApiError).code ?? (err as Error).message}).`
        )
      }
      try {
        await probe.openConnection()
      } catch (err) {
        throw new Error(
          `Slack refused the app-level token (${(err as SlackApiError).code ?? (err as Error).message}). It needs the connections:write scope, and Socket Mode must be on.`
        )
      }
      await deps.credentials.store(SLACK_BOT_TOKEN_REF, bot)
      await deps.credentials.store(SLACK_APP_TOKEN_REF, app)
      await loadTokens()
      await connect()
      return status()
    },
    async clearTokens() {
      socket?.stop()
      socket = null
      await deps.credentials.remove(SLACK_BOT_TOKEN_REF)
      await deps.credentials.remove(SLACK_APP_TOKEN_REF)
      botToken = undefined
      appToken = undefined
      identity = {}
      return status()
    },
    async setMainProject(projectId) {
      if (projectId !== null) {
        const row = await deps.db.get('SELECT 1 FROM projects WHERE id = ?', [projectId])
        if (!row) throw new Error('No such project.')
      }
      await setMainProjectId(deps.db, projectId)
    },
    channelLinks: () => listChannelLinks(deps.db),
    unlinkChannel: (channelId) => unlinkChannel(deps.db, channelId),
    onNeedsYouEntered(entry) {
      settling.get(entry.taskId)?.()
      const cancel = setTimer(() => {
        settling.delete(entry.taskId)
        if (!deps.isInNeedsYou(entry.taskId)) return
        report(entry.taskId, entry.kind).catch((err) =>
          record('warn', `slack: report failed: ${(err as Error).message}`)
        )
      }, settleMs)
      settling.set(entry.taskId, cancel)
    },
    onNeedsYouLeft(taskId) {
      settling.get(taskId)?.()
      settling.delete(taskId)
    }
  }
}
