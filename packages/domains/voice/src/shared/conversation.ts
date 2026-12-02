import type { AgentEvent } from '@slayzone/terminal-contracts'
import type { VoiceEngineConnection } from './engine-connection'
import type { VoiceEngineInfo } from './engine-protocol'
import type { TurnLatency } from './latency'
import type { VoiceSettings } from './settings'
import type { AudioSink } from './speech-queue'
import { VoiceLoop, type VoiceLoopStatus } from './voice-loop'

export type VoiceSessionPhase = 'starting' | 'running' | 'error'

/** A conversation-mode session's state, as its mic button shows it (desktop and phone). */
export interface VoiceSessionStatus {
  phase: VoiceSessionPhase
  error: string | null
  loop: VoiceLoopStatus | null
  engine: VoiceEngineInfo | null
}

/** A start that found models missing: what to tell the user. */
export const VOICE_NOT_DOWNLOADED =
  'This voice is not downloaded yet: download it in the voice settings, or pick another.'

export interface ConversationDeps {
  /** A started engine session. */
  engine: VoiceEngineConnection
  sink: AudioSink
  settings: VoiceSettings
  now: () => number
  newId: () => string
  /** The chat's own send (the composer's path), under a caller-chosen message id. */
  sendTurn: (text: string, id: string) => Promise<void>
  /** The chat's agent events, as its timeline applies them (live, after the history). */
  subscribeEvents: (listener: (event: AgentEvent) => void) => () => void
  onStatus: (status: VoiceLoopStatus) => void
  onError: (message: string) => void
  onLatency?: (sample: TurnLatency) => void
  /** Debug trail (engine events, sends). */
  note?: (line: string) => void
}

/**
 * Conversation mode's wiring, platform-neutral: the engine's speech events drive the
 * loop (its `tick` is the clock — audio-driven, so it keeps time in the background);
 * the chat's agent events feed its replies; its turns go out through the chat's send.
 * Returns the teardown.
 */
export function runConversation(deps: ConversationDeps): () => void {
  const { engine, note } = deps
  const loop = new VoiceLoop({
    config: deps.settings,
    now: deps.now,
    newId: deps.newId,
    tts: engine.tts,
    sink: deps.sink,
    sendTurn: (text, id) => {
      note?.(`send ${id} ${JSON.stringify(text.slice(-120))}`)
      return deps.sendTurn(text, id)
    },
    onStatus: deps.onStatus,
    onLatency: deps.onLatency,
    onError: (message) => {
      note?.(`error ${message}`)
      deps.onError(message)
    }
  })
  let ticks = 0
  const offEngine = engine.onEvent((m) => {
    if (m.type !== 'tick') note?.(`engine ${JSON.stringify(m).slice(0, 200)}`)
    else if (++ticks % 100 === 1) note?.(`tick ${ticks} (mic audio reaching the engine)`)
    if (m.type === 'tick') loop.tick()
    else if (m.type === 'speech-start') loop.speechStarted()
    else if (m.type === 'speech-probe') loop.speechProbe(m.text)
    else if (m.type === 'speech-end') loop.speechEnded(m.at)
    else if (m.type === 'transcript') loop.transcript(m.text, m.at)
    else if (m.type === 'error') deps.onError(m.message)
  })
  const offChat = deps.subscribeEvents((e) => loop.agentEvent(e))
  return () => {
    offChat()
    offEngine()
    loop.dispose()
  }
}
