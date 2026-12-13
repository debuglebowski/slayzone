import { describe, expect, it, vi } from 'vitest'
import { createSlackWebApi, SlackApiError } from './web-api'

function fakeFetch(answer: (method: string, form: URLSearchParams) => unknown, status = 200) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = String(url).split('/api/')[1]
    const body = answer(method, new URLSearchParams(String(init?.body)))
    return new Response(JSON.stringify(body), { status })
  })
}

describe('Slack Web API client', () => {
  it('posts form fields with the bot token and reads the answer', async () => {
    const fetch = fakeFetch(() => ({ ok: true, channel: 'C1', ts: '1.2' }))
    const api = createSlackWebApi({ botToken: () => 'xoxb-1', appToken: () => 'xapp-1', fetch })
    expect(await api.postMessage({ channel: 'C1', text: 'hi', threadTs: '0.1' })).toEqual({
      channel: 'C1',
      ts: '1.2'
    })
    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toBe('https://slack.com/api/chat.postMessage')
    expect((init?.headers as Record<string, string> | undefined)?.authorization).toBe(
      'Bearer xoxb-1'
    )
    const form = new URLSearchParams(String(init?.body))
    expect(Object.fromEntries(form)).toEqual({
      channel: 'C1',
      text: 'hi',
      thread_ts: '0.1',
      unfurl_links: 'false',
      unfurl_media: 'false'
    })
  })

  it('opens a connection with the app token', async () => {
    const fetch = fakeFetch(() => ({ ok: true, url: 'wss://x' }))
    const api = createSlackWebApi({ botToken: () => 'xoxb-1', appToken: () => 'xapp-1', fetch })
    expect(await api.openConnection()).toBe('wss://x')
    expect(
      (fetch.mock.calls[0][1]?.headers as Record<string, string> | undefined)?.authorization
    ).toBe('Bearer xapp-1')
  })

  it('reads a user, preferring the display name', async () => {
    const fetch = fakeFetch(() => ({
      ok: true,
      user: { id: 'U1', name: 'sara.l', profile: { email: 'Sara@x.se', display_name: 'Sara' } }
    }))
    const api = createSlackWebApi({ botToken: () => 'b', appToken: () => 'a', fetch })
    expect(await api.usersInfo('U1')).toEqual({
      id: 'U1',
      email: 'Sara@x.se',
      name: 'Sara',
      isBot: false
    })
  })

  it('throws SlackApiError on a refusal, an HTTP error, or a missing token', async () => {
    const refused = createSlackWebApi({
      botToken: () => 'b',
      appToken: () => 'a',
      fetch: fakeFetch(() => ({ ok: false, error: 'channel_not_found' }))
    })
    await expect(refused.getPermalink('C1', '1')).rejects.toMatchObject({
      name: 'SlackApiError',
      code: 'channel_not_found'
    })
    const down = createSlackWebApi({
      botToken: () => 'b',
      appToken: () => 'a',
      fetch: fakeFetch(() => ({}), 503)
    })
    await expect(down.channelName('C1')).rejects.toMatchObject({ code: 'http_503' })
    const unset = createSlackWebApi({ botToken: () => undefined, appToken: () => undefined })
    await expect(unset.authTest()).rejects.toBeInstanceOf(SlackApiError)
  })

  it('responds only to Slack hooks URLs', async () => {
    const fetch = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) => new Response('ok')
    )
    const api = createSlackWebApi({ botToken: () => 'b', appToken: () => 'a', fetch })
    await api.respond('https://hooks.slack.com/commands/T/1/x', { text: 'hi', ephemeral: true })
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      text: 'hi',
      response_type: 'ephemeral',
      replace_original: false
    })
    await expect(
      api.respond('https://evil.example/x', { text: 'hi', ephemeral: true })
    ).rejects.toMatchObject({
      code: 'not_a_slack_url'
    })
    await expect(
      api.respond('http://hooks.slack.com/x', { text: 'hi', ephemeral: true })
    ).rejects.toMatchObject({
      code: 'not_a_slack_url'
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
