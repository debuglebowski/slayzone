import { VOICE_SAMPLE_RATE } from './engine-protocol'
import type { VadProvider, VadSegment } from './providers'

/**
 * Silero VAD segmentation over sherpa-onnx's voice activity detector, platform-neutral:
 * the detector itself is a backend — sherpa-onnx-node's `Vad` on desktop, the
 * `slayzone-voice` module's on the phone — and this turns its queue into speech-start
 * and segment events (with an optional pre-roll from its own history).
 */

/** The part of sherpa-onnx's `VoiceActivityDetector` the segmenter uses. */
export interface SileroVadBackend {
  acceptWaveform(samples: Float32Array): void
  isEmpty(): boolean
  /** The oldest finished segment: its first sample's stream index, and its samples. */
  front(): { start: number; samples: Float32Array }
  pop(): void
  isDetected(): boolean
  reset(): void
}

/** sherpa-onnx's Silero config (both bindings take these fields). */
export interface SileroVadConfig {
  threshold: number
  minSilenceDuration: number
  minSpeechDuration: number
  maxSpeechDuration: number
  windowSize: number
  sampleRate: number
}

export interface SileroVadOptions {
  threshold?: number
  /** Silence that ends a segment. Short: the keyword check waits its own 300 ms anyway. */
  minSilenceMs?: number
  minSpeechMs?: number
  maxSpeechS?: number
  /**
   * Audio prepended before each segment's start. Default 0: on the bench, 100–250 ms
   * of leading near-silence made Parakeet hallucinate on a lone "Over." (63 → 58 of 66).
   */
  preRollMs?: number
}

const WINDOW = 512

/** The detector config for `opts` (what a backend is created with). */
export function sileroVadConfig(opts: SileroVadOptions = {}): SileroVadConfig {
  return {
    threshold: opts.threshold ?? 0.5,
    minSilenceDuration: (opts.minSilenceMs ?? 150) / 1000,
    minSpeechDuration: (opts.minSpeechMs ?? 200) / 1000,
    maxSpeechDuration: opts.maxSpeechS ?? 20,
    windowSize: WINDOW,
    sampleRate: VOICE_SAMPLE_RATE
  }
}

export class SileroVad implements VadProvider {
  readonly id = 'silero-vad'
  readonly sampleRate = VOICE_SAMPLE_RATE
  private pending = new Float32Array(0)
  private detected = false
  private segmentSinceStart = false
  private consumed = 0
  /** The last `history.length` samples fed, by stream index (for the pre-roll). */
  private readonly history: Float32Array
  private readonly preRoll: number
  private readonly startCbs = new Set<() => void>()
  private readonly segmentCbs = new Set<(s: VadSegment) => void>()

  /** `backend` is created from `sileroVadConfig(opts)` (same `opts`). */
  constructor(
    private readonly vad: SileroVadBackend,
    opts: SileroVadOptions = {}
  ) {
    const maxSpeechS = opts.maxSpeechS ?? 20
    this.preRoll = Math.round(((opts.preRollMs ?? 0) / 1000) * VOICE_SAMPLE_RATE)
    // A whole segment plus its pre-roll and a margin fit, so the pre-roll is always there.
    this.history = new Float32Array((maxSpeechS + 2) * VOICE_SAMPLE_RATE)
  }

  accept(frame: Float32Array): void {
    let buf = frame
    if (this.pending.length > 0) {
      buf = new Float32Array(this.pending.length + frame.length)
      buf.set(this.pending)
      buf.set(frame, this.pending.length)
    }
    let off = 0
    for (; off + WINDOW <= buf.length; off += WINDOW) this.window(buf.subarray(off, off + WINDOW))
    this.pending = buf.slice(off)
  }

  private window(chunk: Float32Array): void {
    this.vad.acceptWaveform(chunk)
    this.remember(chunk)
    this.consumed += chunk.length
    let segments = 0
    while (!this.vad.isEmpty()) {
      const seg = this.vad.front()
      this.vad.pop()
      segments++
      this.segmentSinceStart = true
      const startSample = Math.max(0, seg.start - this.preRoll, this.consumed - this.history.length)
      const pcm = new Float32Array(seg.start - startSample + seg.samples.length)
      pcm.set(this.recall(startSample, seg.start))
      pcm.set(seg.samples, seg.start - startSample)
      for (const cb of this.segmentCbs) {
        cb({
          pcm,
          sampleRate: VOICE_SAMPLE_RATE,
          startSample,
          endSample: seg.start + seg.samples.length
        })
      }
    }
    const now = this.vad.isDetected()
    if (now && (!this.detected || segments > 0)) {
      // Speech began — or a max-length cut emitted a segment mid-speech, and the
      // speech goes on: it is a new start for the listeners either way.
      this.segmentSinceStart = false
      for (const cb of this.startCbs) cb()
    } else if (!now && this.detected && !this.segmentSinceStart) {
      // Detected, then gone without a segment (too short to keep): close it so
      // listeners never wait for a segment that will not come.
      for (const cb of this.segmentCbs) {
        cb({
          pcm: new Float32Array(0),
          sampleRate: VOICE_SAMPLE_RATE,
          startSample: this.consumed,
          endSample: this.consumed
        })
      }
    }
    this.detected = now
  }

  /** Append fed samples (stream index `consumed…`) to the history ring. */
  private remember(chunk: Float32Array): void {
    const n = this.history.length
    for (let i = 0; i < chunk.length; i++) this.history[(this.consumed + i) % n] = chunk[i]
  }

  /** Samples [from, to) of the stream, from the history ring. */
  private recall(from: number, to: number): Float32Array {
    const n = this.history.length
    const out = new Float32Array(Math.max(0, to - from))
    for (let i = 0; i < out.length; i++) out[i] = this.history[(from + i) % n]
    return out
  }

  onSpeechStart(cb: () => void): () => void {
    this.startCbs.add(cb)
    return () => this.startCbs.delete(cb)
  }

  onSegment(cb: (segment: VadSegment) => void): () => void {
    this.segmentCbs.add(cb)
    return () => this.segmentCbs.delete(cb)
  }

  isSpeaking(): boolean {
    return this.detected
  }

  reset(): void {
    this.vad.reset()
    this.pending = new Float32Array(0)
    this.detected = false
    this.segmentSinceStart = false
  }
}
