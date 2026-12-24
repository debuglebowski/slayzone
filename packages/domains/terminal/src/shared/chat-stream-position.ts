/**
 * Where a client stands in one chat tab's event stream, and what each event the
 * server sends means for it — the rule desktop and mobile share. Pure: the
 * caller applies, drops, or resyncs as told.
 *
 *   - A SAVED event (`seq`) applies once, in seq order: anything at or below the
 *     newest applied seq is a duplicate. The server sends every one, so one that
 *     skips a seq shows this client missed some (the hub's stream and the direct
 *     one deliver out of order while one takes over from the other): `resync`.
 *   - A LIVE event (`live` set: never saved) belongs right after saved event
 *     `seq`: it applies only while that is the newest saved event here and its
 *     live counter is newer than the last one.
 *   - A live event can show this client is behind: one after a saved event it
 *     never got (the stream dropped it: a reconnect), or a `turn-status` from
 *     another server instance (`epoch`: the tab's computer restarted — its live
 *     counter started over). Both say `resync`: read what was missed
 *     (`catchUpNeedsReload` says when only a full reload will do).
 *   - The live part of a load (`snapshot`) applies at the position it was read
 *     for. From another instance, its live counter replaces this one. It tells the
 *     whole message that streams now; a client that already shows a part of it (a
 *     catch-up) gets only the rest, else every block would show twice.
 */
import type { AgentEvent } from '@slayzone/terminal-contracts'

/** The live part of a replay: what streams after saved event `afterSeq`. */
export interface ChatLiveSnapshot {
  afterSeq: number
  liveSeq: number
  events: readonly unknown[]
}

type StreamEvent = Extract<
  AgentEvent,
  {
    kind:
      | 'stream-message-start'
      | 'stream-block-start'
      | 'stream-block-delta'
      | 'stream-block-stop'
      | 'stream-message-stop'
  }
>

/** The message streaming now, as far as this client got it. */
interface OpenMessage {
  messageId: string
  /** By block index: what streamed into it (text, or a tool call's input). */
  blocks: Map<number, { streamed: string }>
}

export class ChatStreamPosition {
  /** The newest saved event applied (-1 = none). */
  seq = -1
  /** The newest live counter applied after `seq`. */
  liveSeq = 0
  /** The server instance whose status this client holds (null = none seen). */
  epoch: string | null = null
  private open: OpenMessage | null = null

  /** A saved event off the stream. `resync`: nothing moved; the read brings it too. */
  saved(seq: number): 'apply' | 'duplicate' | 'resync' {
    if (seq > this.seq + 1) return 'resync'
    return this.loaded(seq)
  }

  /** A saved event a load or catch-up read: the log itself, so nothing is missing before it. */
  loaded(seq: number): 'apply' | 'duplicate' {
    if (seq <= this.seq) return 'duplicate'
    this.seq = seq
    return 'apply'
  }

  live(event: AgentEvent, seq: number, live: number): 'apply' | 'drop' | 'resync' {
    const epoch = event.kind === 'turn-status' ? event.epoch : null
    if (epoch !== null && this.epoch !== null && epoch !== this.epoch) return 'resync'
    if (seq > this.seq) return 'resync'
    if (seq !== this.seq || live <= this.liveSeq) return 'drop'
    this.liveSeq = live
    if (epoch !== null) this.epoch = epoch
    this.track(event)
    return 'apply'
  }

  /** The events of the snapshot to apply (what this client does not have yet), or `skip`. */
  snapshot(live: ChatLiveSnapshot): AgentEvent[] | 'skip' {
    if (live.afterSeq !== this.seq) return 'skip'
    const epoch = epochOf(live)
    if (epoch !== null && this.epoch !== null && epoch !== this.epoch) this.liveSeq = live.liveSeq
    else this.liveSeq = Math.max(this.liveSeq, live.liveSeq)
    if (epoch !== null) this.epoch = epoch
    const missing = this.missingOf(live.events as AgentEvent[])
    for (const event of missing) this.track(event)
    return missing
  }

  /** What of a snapshot this client lacks: a message it already shows goes on, it does not start over. */
  private missingOf(events: readonly AgentEvent[]): AgentEvent[] {
    const open = this.open
    if (!open) return [...events]
    const started = events.find((e) => e.kind === 'stream-message-start')
    // Its end was missed.
    if (!started) return [...events, { kind: 'stream-message-stop' }]
    if (started.messageId !== open.messageId) return [...events]
    const streaming = new Set<number>()
    for (const e of events) if (e.kind === 'stream-block-start') streaming.add(e.blockIndex)
    const missing: AgentEvent[] = []
    // Blocks that ended meanwhile (their saved event has their content).
    for (const blockIndex of open.blocks.keys())
      if (!streaming.has(blockIndex)) missing.push({ kind: 'stream-block-stop', blockIndex })
    for (const e of events) {
      if (e === started) continue
      if (e.kind !== 'stream-block-start' && e.kind !== 'stream-block-delta') {
        missing.push(e)
        continue
      }
      const block = open.blocks.get(e.blockIndex)
      if (!block) missing.push(e)
      else if (
        e.kind === 'stream-block-delta' &&
        e.text.length > block.streamed.length &&
        e.text.startsWith(block.streamed)
      )
        missing.push({ ...e, text: e.text.slice(block.streamed.length) })
    }
    return missing
  }

  private track(event: AgentEvent): void {
    if (!isStreamEvent(event)) return
    if (event.kind === 'stream-message-start') {
      this.open = { messageId: event.messageId, blocks: new Map() }
    } else if (event.kind === 'stream-message-stop') {
      this.open = null
    } else if (event.kind === 'stream-block-start') {
      this.open?.blocks.set(event.blockIndex, { streamed: '' })
    } else if (event.kind === 'stream-block-stop') {
      this.open?.blocks.delete(event.blockIndex)
    } else if (event.deltaType !== 'signature') {
      const block = this.open?.blocks.get(event.blockIndex)
      if (block) block.streamed += event.text
    }
  }

  /**
   * A catch-up read the events after `seq`: a server behind this client (its log
   * restarted, or it no longer knows the tab), or the same instance with an older
   * live counter, cannot be caught up with — only a full reload.
   */
  catchUpNeedsReload(live: ChatLiveSnapshot): boolean {
    if (live.afterSeq < this.seq) return true
    const epoch = epochOf(live)
    const sameInstance = epoch === null || this.epoch === null || epoch === this.epoch
    return sameInstance && live.afterSeq === this.seq && live.liveSeq < this.liveSeq
  }

  reset(): void {
    this.seq = -1
    this.liveSeq = 0
    this.epoch = null
    this.open = null
  }
}

function isStreamEvent(event: AgentEvent): event is StreamEvent {
  return event.kind.startsWith('stream-')
}

function epochOf(live: ChatLiveSnapshot): string | null {
  let epoch: string | null = null
  for (const e of live.events as AgentEvent[]) if (e.kind === 'turn-status') epoch = e.epoch
  return epoch
}
