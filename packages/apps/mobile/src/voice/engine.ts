/**
 * The phone's voice engine: the shared `VoiceEngineSession` (VAD → STT → speech events,
 * TTS on request) over the `slayzone-voice` native module, in-process — the desktop runs
 * the same session in a utility process. Models load once and are shared by sessions.
 */
import {
  abortError,
  cachedVoiceLoader,
  KOKORO_EN_V0_19,
  PARAKEET_TDT_V3,
  POCKET_TTS_INT8,
  SILERO_VAD,
  SileroVad,
  sileroVadConfig,
  SUPERTONIC_3_INT8,
  VoiceEngineConnection,
  VoiceEngineSession,
  type CloudTtsProvider,
  type LocalTtsChoice,
  type PcmAudio,
  type SttProvider,
  type TtsProvider,
  type VoiceEngineBackend,
  type VoiceModelSpec
} from '@slayzone/voice/shared'
import {
  pcmBytes,
  pcmFromBytes,
  SlayzoneVoice,
  type NativeRecognizer,
  type NativeTts,
  type SlayzoneVoiceNative
} from '../../modules/slayzone-voice'
import { PhoneModelStorage, voiceModelPath } from './model-storage'

/** Silence padded after a segment: the transducer drops a clipped last word (the keyword!). */
const TAIL_PAD_S = 0.1

class PhoneParakeetStt implements SttProvider {
  readonly id = 'parakeet-tdt-0.6b-v3'
  constructor(private readonly rec: NativeRecognizer) {}

  async transcribeSegment(pcm: Float32Array, sampleRate: number): Promise<string> {
    if (pcm.length === 0) return ''
    const padded = new Float32Array(pcm.length + Math.round(TAIL_PAD_S * sampleRate))
    padded.set(pcm)
    return (await this.rec.decode(pcmBytes(padded), sampleRate)).trim()
  }
}

class PhoneTts implements TtsProvider {
  constructor(
    readonly id: string,
    private readonly tts: NativeTts
  ) {}

  get sampleRate(): number {
    return this.tts.sampleRate
  }

  async synthesize(sentence: string, signal: AbortSignal): Promise<PcmAudio> {
    if (signal.aborted) throw abortError()
    const stop = () => this.tts.cancel()
    signal.addEventListener('abort', stop, { once: true })
    try {
      const bytes = await this.tts.generate(sentence, 0, 1.0)
      if (signal.aborted || !bytes) throw abortError()
      return { pcm: pcmFromBytes(bytes), sampleRate: this.tts.sampleRate }
    } finally {
      signal.removeEventListener('abort', stop)
    }
  }
}

function dirOf(spec: VoiceModelSpec, index = 0): string {
  return spec.files[index].installed
}

function loadStt(native: SlayzoneVoiceNative): Promise<SttProvider> {
  const dir = dirOf(PARAKEET_TDT_V3)
  return native
    .createRecognizer(
      voiceModelPath(dir, 'encoder.int8.onnx'),
      voiceModelPath(dir, 'decoder.int8.onnx'),
      voiceModelPath(dir, 'joiner.int8.onnx'),
      voiceModelPath(dir, 'tokens.txt'),
      native.defaultThreads
    )
    .then((rec) => new PhoneParakeetStt(rec))
}

async function loadLocalTts(
  native: SlayzoneVoiceNative,
  choice: LocalTtsChoice
): Promise<TtsProvider & { readonly sampleRate: number }> {
  if (choice === 'kokoro') {
    const dir = dirOf(KOKORO_EN_V0_19)
    const tts = await native.createTts(
      'kokoro',
      {
        model: voiceModelPath(dir, 'model.onnx'),
        voices: voiceModelPath(dir, 'voices.bin'),
        tokens: voiceModelPath(dir, 'tokens.txt'),
        lexicon: voiceModelPath(dirOf(KOKORO_EN_V0_19, 1))
      },
      native.defaultThreads
    )
    return new PhoneTts('kokoro-82m', tts)
  }
  if (choice === 'supertonic') {
    const dir = dirOf(SUPERTONIC_3_INT8)
    const tts = await native.createTts(
      'supertonic',
      {
        durationPredictor: voiceModelPath(dir, 'duration_predictor.int8.onnx'),
        textEncoder: voiceModelPath(dir, 'text_encoder.int8.onnx'),
        vectorEstimator: voiceModelPath(dir, 'vector_estimator.int8.onnx'),
        vocoder: voiceModelPath(dir, 'vocoder.int8.onnx'),
        ttsJson: voiceModelPath(dir, 'tts.json'),
        unicodeIndexer: voiceModelPath(dir, 'unicode_indexer.bin'),
        voiceStyle: voiceModelPath(dir, 'voice.bin')
      },
      native.defaultThreads
    )
    return new PhoneTts('supertonic-3', tts)
  }
  const dir = dirOf(POCKET_TTS_INT8)
  const tts = await native.createTts(
    'pocket',
    {
      lmFlow: voiceModelPath(dir, 'lm_flow.int8.onnx'),
      lmMain: voiceModelPath(dir, 'lm_main.int8.onnx'),
      encoder: voiceModelPath(dir, 'encoder.onnx'),
      decoder: voiceModelPath(dir, 'decoder.int8.onnx'),
      textConditioner: voiceModelPath(dir, 'text_conditioner.onnx'),
      vocabJson: voiceModelPath(dir, 'vocab.json'),
      tokenScoresJson: voiceModelPath(dir, 'token_scores.json'),
      referenceWav: voiceModelPath(dir, 'test_wavs', 'bria.wav')
    },
    native.defaultThreads
  )
  return new PhoneTts('pocket-tts', tts)
}

function createVad(native: SlayzoneVoiceNative): SileroVad {
  const config = sileroVadConfig()
  const vad = new native.VadObject(
    voiceModelPath(SILERO_VAD.files[0].installed),
    config.threshold,
    config.minSilenceDuration,
    config.minSpeechDuration,
    config.maxSpeechDuration,
    config.windowSize,
    config.sampleRate,
    60
  )
  return new SileroVad({
    acceptWaveform: (samples) => vad.acceptWaveform(samples),
    isEmpty: () => vad.isEmpty(),
    front: () => ({ start: vad.frontStart(), samples: pcmFromBytes(vad.frontSamples()) }),
    pop: () => vad.pop(),
    isDetected: () => vad.isDetected(),
    reset: () => vad.reset()
  })
}

/** This phone's keys for cloud voices (read when a session starts). */
let cloudKeys: Partial<Record<CloudTtsProvider, string>> = {}
export function setPhoneCloudKeys(keys: Partial<Record<CloudTtsProvider, string>>): void {
  cloudKeys = keys
}

let load: ReturnType<typeof cachedVoiceLoader> | null = null

function backend(native: SlayzoneVoiceNative): VoiceEngineBackend {
  load ??= cachedVoiceLoader({
    loadStt: () => loadStt(native),
    loadLocalTts: (choice) => loadLocalTts(native, choice),
    cloudKey: (provider) => cloudKeys[provider]
  })
  const storage = new PhoneModelStorage()
  return {
    modelsDir: 'this phone',
    missingFiles: async (specs) => {
      const files = specs.flatMap((s) => s.files)
      const installed = await Promise.all(files.map((f) => storage.isInstalled(f)))
      return files.filter((_, i) => !installed[i]).map((f) => f.installed)
    },
    loadVoice: (choice, ttsVoice) => load!(choice, ttsVoice),
    createVad: () => createVad(native)
  }
}

/** Forget loaded models (after one was deleted): the next session loads them again. */
export function resetPhoneVoiceEngine(): void {
  load = null
}

export interface PhoneEngine {
  connection: VoiceEngineConnection
  /** Mic audio (16 kHz mono). */
  accept: (frame: Float32Array) => void
}

/** One in-process engine session joined to its client side. Null without the module. */
export function openPhoneEngine(): PhoneEngine | null {
  const native = SlayzoneVoice
  if (!native) return null
  let session: VoiceEngineSession | null = null
  const connection = new VoiceEngineConnection({
    // Deferred a tick like a port message: the session never re-enters its caller.
    post: (m) => queueMicrotask(() => session?.handle(m)),
    close: () => session?.close()
  })
  session = new VoiceEngineSession(backend(native), (m) => connection.receive(m))
  return { connection, accept: (frame) => session?.accept(frame) }
}
