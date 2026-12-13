import WebSocket from 'ws'
import type { SlackWebApi } from './web-api'

/**
 * Slack Socket Mode (https://api.slack.com/apis/socket-mode): the hub dials OUT to
 * Slack over a WebSocket, so a hub with no public address (the desktop app's own)
 * still receives slash commands, shortcuts and events.
 *
 * Each message Slack sends is an envelope that must be acknowledged within 3 s by
 * echoing its `envelope_id`. The handler is therefore synchronous: it returns the
 * ack's payload at once (a slash command's immediate reply, or nothing) and starts
 * any slow work on its own.
 *
 * The connection lives until {@link SocketModeConnection.stop}: Slack closes sockets
 * now and then (`disconnect` messages, refreshes, network loss), and each close
 * opens a fresh one, after a growing pause when the last attempt failed.
 */

export interface SocketModeEnvelope {
  envelopeId: string
  type: 'events_api' | 'slash_commands' | 'interactive'
  // biome-ignore lint/suspicious/noExplicitAny: Slack's payloads, narrowed by the handler.
  payload: any
}

export type SocketModeState =
  | { kind: 'stopped' }
  | { kind: 'connecting'; lastError?: string }
  | { kind: 'connected'; since: number }

export interface SocketModeConnection {
  start(): void
  stop(): void
  state(): SocketModeState
}

/** The part of a `ws` client the connection uses (a fake in tests). */
export interface SocketLike {
  on(event: 'open', fn: () => void): void
  on(event: 'message', fn: (data: WebSocket.RawData) => void): void
  on(event: 'close', fn: () => void): void
  on(event: 'error', fn: (err: Error) => void): void
  send(data: string): void
  close(): void
}

const BACKOFF_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000]
/** Envelopes Slack redelivers (an ack it did not see) are handled once. */
const SEEN_LIMIT = 500

export function createSocketModeConnection(deps: {
  api: Pick<SlackWebApi, 'openConnection'>
  handle: (envelope: SocketModeEnvelope) => object | undefined
  connect?: (url: string) => SocketLike
  setTimer?: (fn: () => void, ms: number) => () => void
  now?: () => number
  record?: (level: 'info' | 'warn' | 'error', message: string) => void
}): SocketModeConnection {
  const connect = deps.connect ?? ((url: string) => new WebSocket(url) as unknown as SocketLike)
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      t.unref?.()
      return () => clearTimeout(t)
    })
  const now = deps.now ?? Date.now
  const record = deps.record ?? ((): void => undefined)

  let running = false
  let socket: SocketLike | null = null
  let cancelRetry: (() => void) | null = null
  let failures = 0
  let current: SocketModeState = { kind: 'stopped' }
  /** Bumped per socket: events of a replaced socket are ignored. */
  let generation = 0
  const seen = new Set<string>()

  function scheduleReconnect(error?: string): void {
    if (!running) return
    const delay = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]
    failures++
    current = { kind: 'connecting', lastError: error }
    cancelRetry = setTimer(() => {
      cancelRetry = null
      void open()
    }, delay)
  }

  function onEnvelope(raw: WebSocket.RawData, ws: SocketLike): void {
    let msg: {
      type?: string
      envelope_id?: string
      payload?: unknown
      reason?: string
    }
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      record('warn', 'slack socket: unreadable message')
      return
    }
    if (msg.type === 'hello') {
      failures = 0
      current = { kind: 'connected', since: now() }
      record('info', 'slack socket: connected')
      return
    }
    if (msg.type === 'disconnect') {
      record('info', `slack socket: disconnect (${msg.reason ?? 'no reason'})`)
      ws.close()
      return
    }
    if (!msg.envelope_id) return
    const type = msg.type
    if (type !== 'events_api' && type !== 'slash_commands' && type !== 'interactive') {
      ws.send(JSON.stringify({ envelope_id: msg.envelope_id }))
      return
    }
    let ack: object | undefined
    if (!seen.has(msg.envelope_id)) {
      seen.add(msg.envelope_id)
      if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value as string)
      try {
        ack = deps.handle({ envelopeId: msg.envelope_id, type, payload: msg.payload })
      } catch (err) {
        record('error', `slack socket: handler threw: ${(err as Error).message}`)
      }
    }
    ws.send(
      JSON.stringify(
        ack ? { envelope_id: msg.envelope_id, payload: ack } : { envelope_id: msg.envelope_id }
      )
    )
  }

  async function open(): Promise<void> {
    if (!running) return
    const gen = ++generation
    current = {
      kind: 'connecting',
      lastError: current.kind === 'connecting' ? current.lastError : undefined
    }
    let url: string
    try {
      url = await deps.api.openConnection()
    } catch (err) {
      if (gen !== generation) return
      record('warn', `slack socket: ${(err as Error).message}`)
      scheduleReconnect((err as Error).message)
      return
    }
    if (!running || gen !== generation) return
    const ws = connect(url)
    socket = ws
    ws.on('message', (data) => {
      if (gen === generation) onEnvelope(data, ws)
    })
    ws.on('error', (err) => {
      if (gen === generation) record('warn', `slack socket: ${err.message}`)
    })
    ws.on('close', () => {
      if (gen !== generation) return
      socket = null
      if (!running) return
      // A socket that reached `hello` closing is Slack's routine refresh: reopen at
      // once. One that never did counts as a failure and backs off.
      if (current.kind === 'connected') {
        current = { kind: 'connecting' }
        void open()
      } else {
        scheduleReconnect('connection closed before hello')
      }
    })
  }

  return {
    start() {
      if (running) return
      running = true
      failures = 0
      void open()
    },
    stop() {
      running = false
      generation++
      cancelRetry?.()
      cancelRetry = null
      socket?.close()
      socket = null
      current = { kind: 'stopped' }
    },
    state: () => current
  }
}
