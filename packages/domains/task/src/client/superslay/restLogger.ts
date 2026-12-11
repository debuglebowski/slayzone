import { REST_STALE_MS, type DueReason, type RestLogKind } from '@slayzone/rest'

/** The writes the logger makes (the hub's `rest.log`); fire and forget. */
export interface RestLogApi {
  open: (entry: {
    id: string
    kind: RestLogKind
    start: number
    end?: number | null
    /** Going on: when it was opened (away starts in the past). */
    seenAt?: number
    breakId?: string | null
    reason?: DueReason | null
  }) => void
  close: (id: string, end: number) => void
  touch: (ids: string[], at: number) => void
}

/** A break being taken: which one (null: a plain timer) and why it was due. */
export interface RestBreakTaken {
  breakId: string | null
  reason: DueReason | null
}

/**
 * What this device tells the hub's rest log: time slaying (SuperSlay open), breaks taken,
 * breaks put off ("Later") and time away (the computer idle at least the user's Away
 * after). Entries still going are heard from each beat; beats missed (the computer
 * slept) are logged as away, and what went on goes on in a new entry after the gap — a
 * gap is never counted as slaying. No slaying is logged during a break.
 */
export class RestLogger {
  private slayingId: string | null = null
  private awayId: string | null = null
  private breakId: string | null = null
  private taking: RestBreakTaken | null = null
  private wantSlaying = false
  private lastBeat: number

  constructor(private readonly deps: { api: RestLogApi; now: () => number; newId: () => string }) {
    this.lastBeat = deps.now()
  }

  /** A break is being taken. */
  get onBreak(): boolean {
    return this.taking !== null
  }

  /** SuperSlay is open (and rest is on), or not. */
  setSlaying(on: boolean): void {
    this.wantSlaying = on
    this.syncSlaying(this.deps.now())
  }

  /** A break starts: slaying stops until it ends. */
  startBreak(taken: RestBreakTaken): void {
    if (this.taking) return
    const now = this.deps.now()
    this.lastBeat = now
    this.taking = taken
    this.syncSlaying(now)
    this.breakId = this.open('break', now, taken)
  }

  /** Back to slaying. */
  endBreak(): void {
    if (!this.taking) return
    const now = this.deps.now()
    if (this.breakId) this.deps.api.close(this.breakId, now)
    this.breakId = null
    this.taking = null
    this.syncSlaying(now)
  }

  /** "Later": the due break put off until `until`. */
  later(skip: RestBreakTaken & { until: number }): void {
    const now = this.deps.now()
    this.deps.api.open({
      id: this.deps.newId(),
      kind: 'skipped',
      start: now,
      end: Math.max(now, skip.until),
      breakId: skip.breakId,
      reason: skip.reason
    })
  }

  /** The computer was last used `seconds` ago (null: this shell cannot tell). */
  idle(seconds: number | null, awayAfterMinutes: number): void {
    if (seconds === null) return
    const lastUsed = this.deps.now() - seconds * 1000
    if (seconds >= awayAfterMinutes * 60) {
      if (!this.awayId) this.awayId = this.open('away', lastUsed)
    } else if (this.awayId) {
      this.deps.api.close(this.awayId, lastUsed)
      this.awayId = null
    }
  }

  /** The heartbeat (every `REST_HEARTBEAT_MS`). */
  beat(): void {
    const now = this.deps.now()
    const gapFrom = this.lastBeat
    this.lastBeat = now
    const ids = [this.slayingId, this.breakId, this.awayId].filter((id): id is string => !!id)
    if (now - gapFrom <= REST_STALE_MS) {
      if (ids.length) this.deps.api.touch(ids, now)
      return
    }
    // Asleep: what went on ended when last heard from; the gap was time away.
    for (const id of ids) this.deps.api.close(id, gapFrom)
    this.slayingId = null
    this.awayId = null
    this.breakId = null
    this.deps.api.open({ id: this.deps.newId(), kind: 'away', start: gapFrom, end: now })
    if (this.taking) this.breakId = this.open('break', now, this.taking)
    this.syncSlaying(now)
  }

  /** The app goes: close what is still going. */
  stop(): void {
    const now = this.deps.now()
    for (const id of [this.slayingId, this.breakId, this.awayId])
      if (id) this.deps.api.close(id, now)
    this.slayingId = null
    this.breakId = null
    this.awayId = null
    this.taking = null
  }

  /** Slaying is logged while wanted and no break is going on. */
  private syncSlaying(now: number): void {
    const on = this.wantSlaying && !this.taking
    if (on && !this.slayingId) {
      this.lastBeat = now
      this.slayingId = this.open('slaying', now)
    } else if (!on && this.slayingId) {
      this.deps.api.close(this.slayingId, now)
      this.slayingId = null
    }
  }

  private open(kind: RestLogKind, start: number, taken?: RestBreakTaken): string {
    const id = this.deps.newId()
    this.deps.api.open({
      id,
      kind,
      start,
      seenAt: this.deps.now(),
      ...(taken ? { breakId: taken.breakId, reason: taken.reason } : {})
    })
    return id
  }
}
