import {
  cachedVoiceLoader,
  VoiceEngineSession,
  type CloudTtsProvider,
  type VoiceClientMessage,
  type VoiceEngineBackend,
  type VoiceEngineMessage
} from '../shared'
import {
  KokoroTts,
  missingModels,
  ParakeetStt,
  PocketTts,
  createSileroVad,
  SupertonicTts
} from './sherpa-providers'

/**
 * The desktop voice engine: the local providers in a process of their own (an
 * Electron utility process), so model inference never runs on the main process
 * or a renderer. Each renderer that turns conversation mode on gets a session:
 * its own VAD state over two ports (audio in, control both ways); the models
 * are loaded once and shared.
 */

/** Electron's MessagePortMain, minimally (kept structural: no electron import here). */
export interface EnginePort {
  on(event: 'message', listener: (e: { data: unknown }) => void): unknown
  on(event: 'close', listener: () => void): unknown
  postMessage(message: unknown): void
  start(): void
  close(): void
}

/** `process.parentPort` of an Electron utility process. */
export interface EngineParentPort {
  on(event: 'message', listener: (e: { data: unknown; ports: EnginePort[] }) => void): unknown
}

export type EngineHostMessage = {
  type: 'connect'
  modelsDir: string
  /** Bring-your-own-key cloud voices: decrypted by main for this session only. */
  keys: Partial<Record<CloudTtsProvider, string>>
}

/**
 * Loaded once per engine and models dir, shared by sessions: STT and each local voice.
 * Keys are per connect (main hands the current ones with each), so the loader reads them
 * from the latest connect.
 */
const loaders = new Map<
  string,
  { keys: EngineHostMessage['keys']; load: ReturnType<typeof cachedVoiceLoader> }
>()

function loaderFor(modelsDir: string, keys: EngineHostMessage['keys']) {
  let entry = loaders.get(modelsDir)
  if (!entry) {
    const created: { keys: EngineHostMessage['keys']; load: ReturnType<typeof cachedVoiceLoader> } =
      {
        keys,
        load: cachedVoiceLoader({
          loadStt: () => ParakeetStt.load(modelsDir),
          loadLocalTts: (choice) =>
            choice === 'kokoro'
              ? KokoroTts.load(modelsDir)
              : choice === 'supertonic'
                ? SupertonicTts.load(modelsDir)
                : PocketTts.load(modelsDir),
          cloudKey: (provider) => created.keys[provider]
        })
      }
    entry = created
    loaders.set(modelsDir, entry)
  }
  entry.keys = keys
  return entry.load
}

export function runVoiceEngineHost(parent: EngineParentPort): void {
  parent.on('message', (e) => {
    const msg = e.data as EngineHostMessage
    if (msg?.type !== 'connect') return
    const [control, audio] = e.ports
    if (!control || !audio) return
    openSession(msg.modelsDir, msg.keys ?? {}, control, audio)
  })
}

function backendFor(modelsDir: string, keys: EngineHostMessage['keys']): VoiceEngineBackend {
  const load = loaderFor(modelsDir, keys)
  return {
    modelsDir,
    missingFiles: (specs) => missingModels(modelsDir, specs),
    loadVoice: (choice, ttsVoice) => load(choice, ttsVoice),
    createVad: () => createSileroVad(modelsDir)
  }
}

function openSession(
  modelsDir: string,
  keys: EngineHostMessage['keys'],
  control: EnginePort,
  audio: EnginePort
): void {
  const session = new VoiceEngineSession(
    backendFor(modelsDir, keys),
    (m: VoiceEngineMessage) => control.postMessage(m),
    () => {
      control.close()
      audio.close()
    }
  )
  control.on('message', (e) => session.handle(e.data as VoiceClientMessage))
  let reportedBadAudio = false
  audio.on('message', (e) => {
    const frame = asFloat32(e.data)
    if (!frame) {
      if (!reportedBadAudio) {
        reportedBadAudio = true
        const d = e.data as { constructor?: { name?: string } } | null
        const keys = d && typeof d === 'object' ? Object.keys(d).slice(0, 5).join(',') : ''
        control.postMessage({
          type: 'error',
          message: `Unreadable mic audio: ${d?.constructor?.name ?? typeof d} {${keys}}`
        } satisfies VoiceEngineMessage)
      }
      return
    }
    session.accept(frame)
  })
  const close = (): void => session.close()
  control.on('close', close)
  audio.on('close', close)
  control.start()
  audio.start()
}

/** Mic PCM as it arrives over the port (a Float32Array; tolerate a bare buffer). */
function asFloat32(data: unknown): Float32Array | null {
  if (data instanceof Float32Array) return data
  if (data instanceof ArrayBuffer) return new Float32Array(data)
  if (ArrayBuffer.isView(data)) {
    return new Float32Array(data.buffer, data.byteOffset, Math.floor(data.byteLength / 4))
  }
  return null
}
