import type { VoiceClientMessage, VoiceEngineInfo, VoiceEngineMessage } from './engine-protocol'
import { abortError, type PcmAudio, type TtsProvider } from './providers'
import type { TtsChoice } from './tts-catalog'

export type EngineStartResult =
  | { ok: true; info: VoiceEngineInfo }
  | { ok: false; reason: 'unavailable' | 'models-missing' | 'error'; message: string }

/** How the client side reaches its engine session: ports (desktop) or a direct call (phone). */
export interface EngineTransport {
  post(m: VoiceClientMessage): void
  /** Release the transport (after `stop` was posted). */
  close(): void
}

/**
 * The client side of one voice engine session, platform-neutral: start it, hear its
 * events, and use it as a `TtsProvider`. Feed it the engine's messages (`receive`).
 */
export class VoiceEngineConnection {
  private nextId = 1
  private readonly pending = new Map<
    number,
    { resolve: (a: PcmAudio) => void; reject: (e: unknown) => void }
  >()
  private readonly listeners = new Set<(m: VoiceEngineMessage) => void>()

  constructor(private readonly transport: EngineTransport) {}

  /** Load models (first session: seconds) and start listening. */
  start(tts: TtsChoice, ttsVoice?: string): Promise<EngineStartResult> {
    return new Promise((resolve) => {
      const off = this.onEvent((m) => {
        if (m.type === 'ready') {
          off()
          resolve({ ok: true, info: m.info })
        } else if (m.type === 'models-missing') {
          off()
          resolve({
            ok: false,
            reason: 'models-missing',
            message: `Voice models missing in ${m.dir}: ${m.missing.join(', ')}`
          })
        } else if (m.type === 'error') {
          off()
          resolve({ ok: false, reason: 'error', message: m.message })
        }
      })
      this.transport.post({ type: 'start', tts, ttsVoice })
    })
  }

  onEvent(listener: (m: VoiceEngineMessage) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly tts: TtsProvider = {
    id: 'engine',
    synthesize: (text, signal) => {
      if (signal.aborted) return Promise.reject(abortError())
      const id = this.nextId++
      return new Promise<PcmAudio>((resolve, reject) => {
        this.pending.set(id, { resolve, reject })
        signal.addEventListener(
          'abort',
          () => {
            if (!this.pending.delete(id)) return
            this.transport.post({ type: 'cancel-synthesis' })
            reject(abortError())
          },
          { once: true }
        )
        this.transport.post({ type: 'synthesize', id, text })
      })
    }
  }

  close(): void {
    this.transport.post({ type: 'stop' })
    for (const p of this.pending.values()) p.reject(abortError())
    this.pending.clear()
    this.listeners.clear()
    this.transport.close()
  }

  /** One message from the engine. */
  receive(m: VoiceEngineMessage): void {
    if (m.type === 'synthesized') {
      const p = this.pending.get(m.id)
      if (p) {
        this.pending.delete(m.id)
        p.resolve({ pcm: m.pcm, sampleRate: m.sampleRate })
      }
    } else if (m.type === 'synthesis-failed') {
      const p = this.pending.get(m.id)
      if (p) {
        this.pending.delete(m.id)
        p.reject(new Error(m.message))
      }
    }
    for (const l of [...this.listeners]) l(m)
  }
}
