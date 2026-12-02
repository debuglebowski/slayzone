/**
 * Conversation mode for one chat on the phone: mic → in-process engine (VAD, STT) → the
 * shared loop → the chat's send; the chat's replies → loop → engine TTS → headphones.
 * The desktop counterpart is `@slayzone/voice/client`'s `VoiceSession`; both run
 * `runConversation`. The mic is open exactly while a session exists.
 */
import type { AgentEvent } from '@slayzone/terminal-contracts'
import {
  runConversation,
  VOICE_NOT_DOWNLOADED,
  voiceNow,
  type VoiceSessionStatus,
  type VoiceSettings
} from '@slayzone/voice/shared'
import { newMessageId } from '../chat/ids'
import { openPhoneEngine, setPhoneCloudKeys } from './engine'
import { readCloudKeys } from './voice-prefs'

export interface PhoneVoiceSessionDeps {
  settings: VoiceSettings
  sendTurn: (text: string, id: string) => Promise<void>
  subscribeEvents: (listener: (event: AgentEvent) => void) => () => void
  onStatus: (status: VoiceSessionStatus) => void
}

export class PhoneVoiceSession {
  private stopped = false
  private readonly cleanups: Array<() => void> = []
  private status: VoiceSessionStatus = { phase: 'starting', error: null, loop: null, engine: null }

  constructor(private readonly deps: PhoneVoiceSessionDeps) {
    this.start().catch((err: unknown) =>
      this.fail(err instanceof Error ? err.message : String(err))
    )
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    for (const cleanup of this.cleanups.splice(0).reverse()) {
      try {
        cleanup()
      } catch {
        // best effort: keep closing the rest
      }
    }
  }

  private async start(): Promise<void> {
    const engine = openPhoneEngine()
    if (!engine) return this.fail('This version of the app cannot run voice yet: update it.')
    this.own(() => engine.connection.close())
    // Loaded on first use: the audio library throws at import without its native module
    // (a build from before voice), and conversation mode is the only thing needing it.
    const {
      activateVoiceAudio,
      deactivateVoiceAudio,
      microphoneAllowed,
      openPhoneMic,
      PhoneAudioSink
    } = await import('./audio')
    if (!(await microphoneAllowed())) {
      return this.fail('Microphone access is off. Allow it in the iOS Settings app → SlayZone.')
    }
    if (this.stopped) return
    setPhoneCloudKeys(await readCloudKeys())

    const { tts, elevenLabsVoiceId } = this.deps.settings
    const started = await engine.connection.start(
      tts,
      tts === 'elevenlabs' ? elevenLabsVoiceId || undefined : undefined
    )
    if (this.stopped) return
    if (!started.ok) {
      return this.fail(started.reason === 'models-missing' ? VOICE_NOT_DOWNLOADED : started.message)
    }

    await activateVoiceAudio()
    this.own(deactivateVoiceAudio)
    const sink = new PhoneAudioSink()
    this.own(() => sink.close())
    this.own(await openPhoneMic(engine.accept))
    if (this.stopped) return

    this.own(
      runConversation({
        engine: engine.connection,
        sink,
        settings: this.deps.settings,
        now: voiceNow,
        newId: newMessageId,
        sendTurn: this.deps.sendTurn,
        subscribeEvents: this.deps.subscribeEvents,
        onStatus: (s) => this.update({ loop: s }),
        onError: (message) => this.update({ error: message })
      })
    )
    this.update({ phase: 'running', engine: started.info })
  }

  /** Released at `stop()` — or at once when stopped while this was opening. */
  private own(cleanup: () => void): void {
    if (!this.stopped) {
      this.cleanups.push(cleanup)
      return
    }
    try {
      cleanup()
    } catch {
      // best effort
    }
  }

  private fail(message: string): void {
    this.update({ phase: 'error', error: message })
    this.stop()
  }

  private update(patch: Partial<VoiceSessionStatus>): void {
    if (this.stopped) return
    this.status = { ...this.status, ...patch }
    this.deps.onStatus(this.status)
  }
}
