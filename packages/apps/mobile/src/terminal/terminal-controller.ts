/**
 * The non-React half of `TerminalView`: what happens between the hub, the feed and
 * the web view's terminal, kept in one object so the component holds no refs or
 * clocks during render.
 *
 * - Start the feed once BOTH hold: the data subscription runs (nothing is missed)
 *   and the web view's terminal exists (something receives it). Each later
 *   subscription start (a reconnect) catches up; a reloaded web view gets the
 *   session replayed.
 * - Report the user's presence (`pty.touch`) at most every 4s, desktop's throttle.
 * - Read (attach, catch-up) and type over the direct link to the session's computer
 *   while there is one (docs/direct-link.md), the hub otherwise. A keystroke that
 *   did not land directly (grant ended, socket closed, no answer in time) goes to the
 *   hub, and a transport failure drops the link.
 */
import {
  attachDirectPty,
  createOrderedPtyWriter,
  directCallFailure,
  raceDirectRead,
  readDirectPtyBuffer,
  newDirectWriteId,
  withDirectDeadline,
  type DirectLease
} from '@slayzone/transport/client'
import type { HubClient } from '../hub-board'
import { createDomSink, type DomTerminal } from './dom-sink'
import { type AttachResult, type FeedClient, type FeedStatus, TerminalFeed } from './terminal-feed'

/** A direct write the computer answered `false` to (see `write`). */
const NOT_TAKEN = Symbol('not-taken')

/** Desktop's throttle for the "user engaged" report. */
export const TOUCH_THROTTLE_MS = 4_000

export class TerminalController {
  readonly feed: TerminalFeed
  /** The web view terminal's handle, as its `ref` holds it (`attachTerminal`). */
  private terminal: { readonly current: DomTerminal | null } | null = null
  private readonly sink: ReturnType<typeof createDomSink>
  private subscribed = false
  private domReady = false
  private lastTouch = 0
  private direct: DirectLease['client'] | null = null
  private directLost: () => void = () => undefined

  constructor(
    private readonly sessionId: string,
    private readonly client: HubClient,
    onStatus: (status: FeedStatus) => void,
    schedule: (run: () => void) => void = (run) => requestAnimationFrame(run)
  ) {
    const feedClient: FeedClient = {
      attach: (sid, afterSeq) => {
        const d = this.direct
        const input = { sessionId: sid, afterSeq }
        if (!d) return client.pty.attach.query(input)
        return raceDirectRead<AttachResult>({
          direct: async (signal) => ({
            ...(await attachDirectPty(d, sid, afterSeq, signal)),
            state: null
          }),
          relay: (signal) => client.pty.attach.query(input, { signal }),
          canUseRelay: (answer) => answer.exists && !answer.unavailable,
          onDirectError: (error) => this.handleDirectFailure(d, error)
        })
      },
      bufferSince: (sid, afterSeq) =>
        this.viaDirect(
          (d) => readDirectPtyBuffer(d, sid, afterSeq),
          () => client.pty.getBufferSince.query({ sessionId: sid, afterSeq }),
          false
        )
    }
    this.sink = createDomSink(() => this.terminal?.current ?? null, schedule)
    this.feed = new TerminalFeed(sessionId, feedClient, this.sink, onStatus)
  }

  /**
   * Read and type over this direct link from now on (null: the hub). `lost` is told
   * when the link failed under a call (the holder goes back to the relay).
   */
  setDirect(direct: DirectLease['client'] | null, lost: () => void = () => undefined): void {
    this.direct = direct
    this.directLost = lost
  }

  private handleDirectFailure(d: DirectLease['client'], error: unknown): void {
    const why = directCallFailure(error)
    if (why === 'answered') throw error
    if (why === 'transport' && this.direct === d) {
      this.direct = null
      this.directLost()
    }
  }

  /**
   * A read over the direct link while there is one, the hub otherwise — and the hub
   * too when the direct call did not land (a transport failure also drops the link).
   */
  private async viaDirect<T>(
    direct: (d: DirectLease['client']) => Promise<T>,
    hub: () => Promise<T>,
    /**
     * Whether to bound the whole call here. A paged read bounds each of its calls
     * itself (`readDirectPtyBuffer`, `attachDirectPty`), so a long read whose pages
     * each answer in time is not cut off.
     */
    deadline = true
  ): Promise<T> {
    const d = this.direct
    if (d) {
      try {
        return await (deadline ? withDirectDeadline(direct(d)) : direct(d))
      } catch (err) {
        this.handleDirectFailure(d, err)
      }
    }
    return hub()
  }

  /**
   * Keystrokes: direct while there is a link, else the hub (see `viaDirect`), in the
   * order typed across both (`createOrderedPtyWriter`).
   */
  write(data: string): Promise<boolean> {
    return this.writer.write(data)
  }

  private readonly writer = createOrderedPtyWriter({
    isDirect: () => this.direct !== null,
    send: (path, data) => this.sendWrite(path, data)
  })

  private async sendWrite(path: 'direct' | 'hub', data: string): Promise<boolean> {
    // One id on both paths: a late direct write retried through the hub is applied
    // once by the computer (docs/direct-link.md).
    const writeId = newDirectWriteId()
    const viaHub = () => this.client.pty.write.mutate({ sessionId: this.sessionId, data, writeId })
    if (path === 'hub') return viaHub()
    const r = await this.viaDirect<unknown>(
      async (d) =>
        (await d.pty.write.mutate({ sessionId: this.sessionId, data, writeId })) || NOT_TAKEN,
      viaHub
    )
    // Not taken (the session had not started, or was gone there): the hub queues it
    // for a session waiting to start. Same id, applied once.
    return (r === NOT_TAKEN ? await viaHub() : r) as boolean
  }

  /** The `ref` the web view's terminal fills with its handle (set after mount). */
  attachTerminal(ref: { readonly current: DomTerminal | null }): void {
    this.terminal = ref
    this.sink.flush()
    // Mounted again with a feed already under way (a remount reuses this object).
    if (this.subscribed && this.domReady) void this.feed.restart()
  }

  /** The data subscription started (again). */
  subscriptionStarted(): void {
    this.subscribed = true
    if (this.domReady) void this.feed.start()
  }

  /** The web view's terminal exists (again, after a reload). */
  async terminalReady(): Promise<void> {
    const reloaded = this.domReady
    this.domReady = true
    if (!this.subscribed) return
    await (reloaded ? this.feed.restart() : this.feed.start())
  }

  /** Try again after a failed load (attach or catch-up). */
  retry(): void {
    if (this.subscribed && this.domReady) void this.feed.start()
  }

  /** The user is here (`force`: opened) — throttled unless forced. */
  touch(force: boolean): void {
    const now = Date.now()
    if (!force && now - this.lastTouch < TOUCH_THROTTLE_MS) return
    this.lastTouch = now
    this.client.pty.touch.mutate({ sessionId: this.sessionId }).catch(() => undefined)
  }

  dispose(): void {
    this.feed.dispose()
  }
}
