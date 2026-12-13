import { hubUrlFromAddr } from '@slayzone/platform/hub-addr'

/**
 * Slack's Web API (https://api.slack.com/web), the few methods the hub's Slack app
 * calls. Every call is a form-encoded POST (the one body every method accepts; JSON
 * is refused by some read methods) with a bearer token: the bot token
 * (`xoxb-…`) for messages and lookups, the app-level token (`xapp-…`) only for
 * `apps.connections.open` (Socket Mode).
 *
 * Slack answers HTTP 200 with `{ ok: false, error }` for a refused call; that, a
 * non-2xx answer and a timeout all throw {@link SlackApiError}.
 *
 * `address` is an authority (`slack.com`, or a fake on loopback in tests): the scheme
 * follows from the host (env rule 5).
 */

export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    /** Slack's error code (`channel_not_found`, `not_in_channel`, …) or `http_<status>`. */
    readonly code: string
  ) {
    super(`Slack ${method} failed: ${code}`)
    this.name = 'SlackApiError'
  }
}

export interface SlackUserInfo {
  id: string
  /** Absent when the app lacks `users:read.email` or the account has none (a bot). */
  email?: string
  name: string
  isBot: boolean
}

export interface SlackMessage {
  ts: string
  user?: string
  botId?: string
  text: string
}

export interface SlackPostMessage {
  channel: string
  text: string
  threadTs?: string
}

export interface SlackWebApi {
  /** `apps.connections.open` (app token): a fresh Socket Mode WebSocket URL. */
  openConnection(): Promise<string>
  /** `auth.test` (bot token): who the bot is. */
  authTest(): Promise<{ userId: string; teamId: string; botId?: string; url?: string }>
  usersInfo(userId: string): Promise<SlackUserInfo>
  postMessage(msg: SlackPostMessage): Promise<{ channel: string; ts: string }>
  postEphemeral(msg: SlackPostMessage & { user: string }): Promise<void>
  getPermalink(channel: string, messageTs: string): Promise<string>
  /** A thread's messages, oldest first (the parent first). At most `limit`. */
  replies(channel: string, threadTs: string, limit?: number): Promise<SlackMessage[]>
  /** `conversations.info`: the channel's name (absent for a DM). */
  channelName(channel: string): Promise<string | undefined>
  /**
   * Answers a slash command or shortcut through its `response_url` (valid 30 min, 5
   * uses): works in any channel, the bot a member or not. Only a Slack hooks URL is
   * ever posted to.
   */
  respond(responseUrl: string, msg: { text: string; ephemeral: boolean }): Promise<void>
}

/** A `response_url` Slack hands out: https on hooks.slack.com. */
export function isSlackResponseUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'hooks.slack.com'
  } catch {
    return false
  }
}

/** Form fields; an `undefined` field is left out. */
function formBody(body: Record<string, unknown>): string {
  const form = new URLSearchParams()
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) form.set(key, String(value))
  }
  return form.toString()
}

export function createSlackWebApi(opts: {
  /** Bot token, read per call (rotating it needs no restart). */
  botToken: () => string | undefined
  /** App-level token, read per call. */
  appToken: () => string | undefined
  address?: string
  fetch?: typeof fetch
}): SlackWebApi {
  const doFetch = opts.fetch ?? fetch
  const address = opts.address ?? 'slack.com'

  async function call<T>(
    method: string,
    body: Record<string, unknown>,
    token: string | undefined
  ): Promise<T> {
    if (!token) throw new SlackApiError(method, 'not_configured')
    let res: Response
    try {
      res = await doFetch(hubUrlFromAddr(address, 'http', `/api/${method}`), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
          accept: 'application/json'
        },
        body: formBody(body),
        signal: AbortSignal.timeout(15_000)
      })
    } catch (err) {
      throw new SlackApiError(method, `request_failed (${(err as Error).message})`)
    }
    if (!res.ok) throw new SlackApiError(method, `http_${res.status}`)
    const json = (await res.json()) as { ok?: boolean; error?: string } & T
    if (!json.ok) throw new SlackApiError(method, json.error ?? 'unknown_error')
    return json
  }
  const bot = <T>(method: string, body: Record<string, unknown>): Promise<T> =>
    call<T>(method, body, opts.botToken())

  return {
    async openConnection() {
      const out = await call<{ url?: string }>('apps.connections.open', {}, opts.appToken())
      if (!out.url) throw new SlackApiError('apps.connections.open', 'no_url')
      return out.url
    },
    async authTest() {
      const out = await bot<{ user_id: string; team_id: string; bot_id?: string; url?: string }>(
        'auth.test',
        {}
      )
      return { userId: out.user_id, teamId: out.team_id, botId: out.bot_id, url: out.url }
    },
    async usersInfo(userId) {
      const out = await bot<{
        user: {
          id: string
          name: string
          is_bot?: boolean
          real_name?: string
          profile?: { email?: string; real_name?: string; display_name?: string }
        }
      }>('users.info', { user: userId })
      const u = out.user
      return {
        id: u.id,
        email: u.profile?.email || undefined,
        name: u.profile?.display_name || u.profile?.real_name || u.real_name || u.name,
        isBot: u.is_bot === true
      }
    },
    async postMessage(msg) {
      const out = await bot<{ channel: string; ts: string }>('chat.postMessage', {
        channel: msg.channel,
        text: msg.text,
        thread_ts: msg.threadTs,
        unfurl_links: false,
        unfurl_media: false
      })
      return { channel: out.channel, ts: out.ts }
    },
    async postEphemeral(msg) {
      await bot('chat.postEphemeral', {
        channel: msg.channel,
        user: msg.user,
        text: msg.text,
        thread_ts: msg.threadTs
      })
    },
    async getPermalink(channel, messageTs) {
      const out = await bot<{ permalink: string }>('chat.getPermalink', {
        channel,
        message_ts: messageTs
      })
      return out.permalink
    },
    async replies(channel, threadTs, limit = 50) {
      const out = await bot<{
        messages?: { ts: string; user?: string; bot_id?: string; text?: string }[]
      }>('conversations.replies', { channel, ts: threadTs, limit })
      return (out.messages ?? []).slice(0, limit).map((m) => ({
        ts: m.ts,
        user: m.user,
        botId: m.bot_id,
        text: m.text ?? ''
      }))
    },
    async respond(responseUrl, msg) {
      if (!isSlackResponseUrl(responseUrl))
        throw new SlackApiError('response_url', 'not_a_slack_url')
      let res: Response
      try {
        res = await doFetch(responseUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            text: msg.text,
            response_type: msg.ephemeral ? 'ephemeral' : 'in_channel',
            replace_original: false
          }),
          signal: AbortSignal.timeout(15_000)
        })
      } catch (err) {
        throw new SlackApiError('response_url', `request_failed (${(err as Error).message})`)
      }
      if (!res.ok) throw new SlackApiError('response_url', `http_${res.status}`)
    },
    async channelName(channel) {
      const out = await bot<{ channel?: { name?: string; is_im?: boolean } }>(
        'conversations.info',
        { channel }
      )
      return out.channel?.is_im ? undefined : out.channel?.name
    }
  }
}
