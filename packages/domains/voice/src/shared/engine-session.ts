import { createCloudTts } from './cloud-tts'
import { isCloudTts, ttsEntry, type CloudTtsProvider, type TtsChoice } from './tts-catalog'
import {
  VOICE_TICK_SAMPLES,
  voiceNow,
  type VoiceClientMessage,
  type VoiceEngineInfo,
  type VoiceEngineMessage
} from './engine-protocol'
import { CORE_VOICE_MODELS, type VoiceModelSpec } from './models'
import type { SttProvider, TtsProvider, VadProvider } from './providers'
import { SpeechInput } from './speech-input'

/**
 * One conversation-mode session on the voice engine, platform-neutral: control
 * messages in (`VoiceClientMessage`), mic frames in, `VoiceEngineMessage`s out. The
 * desktop runs it in its voice utility process behind two MessagePorts; the phone runs
 * it in-process. The backend loads the platform's models.
 */

export interface LoadedVoice {
  stt: SttProvider
  tts: TtsProvider & { readonly sampleRate: number }
  info: VoiceEngineInfo
}

export interface VoiceEngineBackend {
  /** Where the models live (named in `models-missing`). */
  readonly modelsDir: string
  /** Installed paths of `specs`' files that are not installed. */
  missingFiles(specs: readonly VoiceModelSpec[]): Promise<string[]> | string[]
  /** STT + this voice (models loaded once, shared by sessions, is the backend's call). */
  loadVoice(choice: TtsChoice, ttsVoice: string | undefined): Promise<LoadedVoice>
  /** A fresh VAD (per session: it holds the stream's state). */
  createVad(): VadProvider
}

export type LocalTtsChoice = Exclude<TtsChoice, CloudTtsProvider>

export interface VoiceModelLoaders {
  loadStt(): Promise<SttProvider>
  loadLocalTts(choice: LocalTtsChoice): Promise<TtsProvider & { readonly sampleRate: number }>
  /** This device's key for a bring-your-own-key cloud voice. */
  cloudKey(provider: CloudTtsProvider): string | undefined
}

/**
 * `VoiceEngineBackend.loadVoice` over the platform's loaders: the STT and each local
 * voice load once and are shared by every later session (a failed load is retried by
 * the next one); a cloud voice is made per session with this device's key.
 */
export function cachedVoiceLoader(
  loaders: VoiceModelLoaders
): (choice: TtsChoice, ttsVoice: string | undefined) => Promise<LoadedVoice> {
  let stt: Promise<SttProvider> | null = null
  const local = new Map<LocalTtsChoice, Promise<TtsProvider & { readonly sampleRate: number }>>()
  const loadStt = (): Promise<SttProvider> => {
    if (!stt) {
      const p = loaders.loadStt()
      stt = p
      p.catch(() => {
        if (stt === p) stt = null
      })
    }
    return stt
  }
  const loadLocal = (choice: LocalTtsChoice) => {
    let p = local.get(choice)
    if (!p) {
      p = loaders.loadLocalTts(choice)
      local.set(choice, p)
      p.catch(() => local.delete(choice))
    }
    return p
  }
  return (choice, ttsVoice) => {
    const startedAt = voiceNow()
    let tts: Promise<TtsProvider & { readonly sampleRate: number }>
    if (isCloudTts(choice)) {
      const key = loaders.cloudKey(choice)
      if (!key) return Promise.reject(new Error('No API key set for ElevenLabs (voice settings)'))
      tts = Promise.resolve(createCloudTts(choice, key, ttsVoice))
    } else {
      tts = loadLocal(choice)
    }
    return Promise.all([loadStt(), tts]).then(([s, t]) => ({
      stt: s,
      tts: t,
      info: {
        stt: s.id,
        tts: t.id,
        vad: 'silero-vad',
        ttsSampleRate: t.sampleRate,
        loadMs: Math.round(voiceNow() - startedAt)
      }
    }))
  }
}

export class VoiceEngineSession {
  private input: SpeechInput | null = null
  private loaded: LoadedVoice | null = null
  private synthAbort = new AbortController()
  private closed = false
  private sinceTick = 0

  constructor(
    private readonly backend: VoiceEngineBackend,
    private readonly send: (m: VoiceEngineMessage) => void,
    private readonly onClose?: () => void
  ) {}

  handle(msg: VoiceClientMessage): void {
    if (this.closed) return
    switch (msg?.type) {
      case 'start':
        void this.start(msg.tts, msg.ttsVoice)
        return
      case 'synthesize':
        this.synthesize(msg.id, msg.text)
        return
      case 'cancel-synthesis':
        this.synthAbort.abort()
        this.synthAbort = new AbortController()
        return
      case 'stop':
        this.close()
        return
    }
  }

  /** Mic audio at 16 kHz. Every ~50 ms of it is a `tick` (the loop's clock). */
  accept(frame: Float32Array): void {
    if (!this.input || this.closed) return
    this.input.accept(frame)
    this.sinceTick += frame.length
    if (this.sinceTick >= VOICE_TICK_SAMPLES) {
      this.sinceTick = 0
      this.send({ type: 'tick' })
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.synthAbort.abort()
    this.input?.dispose()
    this.input = null
    this.onClose?.()
  }

  private async start(choice: TtsChoice, ttsVoice: string | undefined): Promise<void> {
    const voice = ttsEntry(choice)
    const needed = voice.kind === 'local' ? [...CORE_VOICE_MODELS, voice.model] : CORE_VOICE_MODELS
    let missing: string[]
    try {
      missing = await this.backend.missingFiles(needed)
    } catch (err) {
      this.send({ type: 'error', message: `Voice failed to start: ${errorText(err)}` })
      return
    }
    if (this.closed) return
    if (missing.length > 0) {
      this.send({ type: 'models-missing', dir: this.backend.modelsDir, missing })
      return
    }
    let m: LoadedVoice
    try {
      m = await this.backend.loadVoice(choice, ttsVoice)
    } catch (err) {
      if (!this.closed) {
        this.send({ type: 'error', message: `Voice failed to start: ${errorText(err)}` })
      }
      return
    }
    if (this.closed) return
    this.loaded = m
    this.input = new SpeechInput(this.backend.createVad(), m.stt, voiceNow, {
      speechStart: (at) => this.send({ type: 'speech-start', at }),
      speechProbe: (text, at) => this.send({ type: 'speech-probe', text, at }),
      speechEnd: (segmentId, at) => this.send({ type: 'speech-end', segmentId, at }),
      transcript: (segmentId, text, at, sttMs) =>
        this.send({ type: 'transcript', segmentId, text, at, sttMs }),
      error: (message) => this.send({ type: 'error', message })
    })
    this.send({ type: 'ready', info: m.info })
  }

  private synthesize(id: number, text: string): void {
    const m = this.loaded
    if (!m) {
      this.send({ type: 'synthesis-failed', id, message: 'Voice engine not ready' })
      return
    }
    const signal = this.synthAbort.signal
    const startedAt = voiceNow()
    m.tts.synthesize(text, signal).then(
      (out) => {
        if (signal.aborted || this.closed) return
        this.send({
          type: 'synthesized',
          id,
          pcm: out.pcm,
          sampleRate: out.sampleRate,
          ms: voiceNow() - startedAt
        })
      },
      (err: unknown) => {
        if (signal.aborted || this.closed) return
        this.send({ type: 'synthesis-failed', id, message: String(err) })
      }
    )
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
