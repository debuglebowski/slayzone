import { existsSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import sherpa from 'sherpa-onnx-node'
import {
  abortError,
  KOKORO_EN_V0_19,
  PARAKEET_TDT_V3,
  POCKET_TTS_INT8,
  SILERO_VAD,
  SUPERTONIC_3_INT8,
  SileroVad,
  sileroVadConfig,
  VOICE_SAMPLE_RATE,
  type PcmAudio,
  type SileroVadOptions,
  type SttProvider,
  type TtsProvider,
  type VoiceModelSpec
} from '../shared'

/**
 * Local providers on sherpa-onnx (Node addon, N-API — ABI-stable across Node and
 * Electron). Audio buffers are always copied out of the addon
 * (`enableExternalBuffer: false`): Electron refuses external buffers.
 */

/** Threads per model: STT and TTS can run at the same time (barge-in during synthesis). */
export function defaultThreads(): number {
  return Math.max(1, Math.min(4, Math.floor(cpus().length / 2)))
}

export function missingModels(dir: string, specs: readonly VoiceModelSpec[]): string[] {
  return specs.flatMap((s) =>
    s.files.filter((f) => !existsSync(join(dir, f.installed))).map((f) => f.installed)
  )
}

// ---- VAD -------------------------------------------------------------------

/** The Silero segmenter over sherpa-onnx-node's detector. */
export function createSileroVad(modelsDir: string, opts: SileroVadOptions = {}): SileroVad {
  const config = sileroVadConfig(opts)
  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: join(modelsDir, SILERO_VAD.files[0].installed),
        threshold: config.threshold,
        minSilenceDuration: config.minSilenceDuration,
        minSpeechDuration: config.minSpeechDuration,
        maxSpeechDuration: config.maxSpeechDuration,
        windowSize: config.windowSize
      },
      sampleRate: config.sampleRate,
      numThreads: 1
    },
    60
  )
  return new SileroVad(
    {
      acceptWaveform: (samples) => vad.acceptWaveform(samples),
      isEmpty: () => vad.isEmpty(),
      // Copied out of the addon: Electron refuses external buffers.
      front: () => vad.front(false),
      pop: () => vad.pop(),
      isDetected: () => vad.isDetected(),
      reset: () => vad.reset()
    },
    opts
  )
}

// ---- STT -------------------------------------------------------------------

/** Silence padded after a segment: the transducer drops a clipped last word (the keyword!). */
const TAIL_PAD_S = 0.1

export class ParakeetStt implements SttProvider {
  readonly id = 'parakeet-tdt-0.6b-v3'

  private constructor(
    private readonly rec: sherpa.OfflineRecognizer,
    private readonly tailPadS: number
  ) {}

  static async load(
    modelsDir: string,
    opts: { numThreads?: number; tailPadS?: number } = {}
  ): Promise<ParakeetStt> {
    const numThreads = opts.numThreads ?? defaultThreads()
    const dir = join(modelsDir, PARAKEET_TDT_V3.files[0].installed)
    const rec = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: VOICE_SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: join(dir, 'encoder.int8.onnx'),
          decoder: join(dir, 'decoder.int8.onnx'),
          joiner: join(dir, 'joiner.int8.onnx')
        },
        tokens: join(dir, 'tokens.txt'),
        modelType: 'nemo_transducer',
        numThreads,
        provider: 'cpu'
      },
      // modified_beam_search on TDT drops / hallucinates text (k2-fsa/sherpa-onnx#3267).
      decodingMethod: 'greedy_search'
    })
    return new ParakeetStt(rec, opts.tailPadS ?? TAIL_PAD_S)
  }

  async transcribeSegment(pcm: Float32Array, sampleRate: number): Promise<string> {
    if (pcm.length === 0) return ''
    const padded = new Float32Array(pcm.length + Math.round(this.tailPadS * sampleRate))
    padded.set(pcm)
    const stream = this.rec.createStream()
    stream.acceptWaveform({ sampleRate, samples: padded })
    const result = await this.rec.decodeAsync(stream)
    return result.text.trim()
  }
}

// ---- TTS -------------------------------------------------------------------

export interface KokoroOptions {
  /** Speaker id (kokoro-en-v0_19 has 11; 0 = af). */
  sid?: number
  speed?: number
  numThreads?: number
}

export class KokoroTts implements TtsProvider {
  readonly id = 'kokoro-82m'

  private constructor(
    private readonly tts: sherpa.OfflineTts,
    private readonly opts: KokoroOptions
  ) {}

  get sampleRate(): number {
    return this.tts.sampleRate
  }

  static async load(modelsDir: string, opts: KokoroOptions = {}): Promise<KokoroTts> {
    const dir = join(modelsDir, KOKORO_EN_V0_19.files[0].installed)
    const tts = await sherpa.OfflineTts.createAsync({
      model: {
        kokoro: {
          model: join(dir, 'model.onnx'),
          voices: join(dir, 'voices.bin'),
          tokens: join(dir, 'tokens.txt'),
          lexicon: join(modelsDir, KOKORO_EN_V0_19.files[1].installed)
        },
        numThreads: opts.numThreads ?? defaultThreads(),
        provider: 'cpu'
      },
      maxNumSentences: 1
    })
    return new KokoroTts(tts, opts)
  }

  /** `voice` overrides the instance's speaker / speed for this sentence. */
  async synthesize(
    sentence: string,
    signal: AbortSignal,
    voice?: Pick<KokoroOptions, 'sid' | 'speed'>
  ): Promise<PcmAudio> {
    if (signal.aborted) throw abortError()
    const audio = await this.tts.generateAsync({
      text: sentence,
      sid: voice?.sid ?? this.opts.sid ?? 0,
      speed: voice?.speed ?? this.opts.speed ?? 1.0,
      enableExternalBuffer: false,
      // Returning 0 stops generation (between chunks).
      onProgress: () => (signal.aborted ? 0 : 1)
    })
    if (signal.aborted) throw abortError()
    return { pcm: audio.samples, sampleRate: audio.sampleRate }
  }
}

/**
 * Pocket TTS (Kyutai, int8): zero-shot voice from a reference clip. Optional —
 * evaluated next to Kokoro for long technical replies; not the default.
 */
export class PocketTts implements TtsProvider {
  readonly id = 'pocket-tts'

  private constructor(
    private readonly tts: sherpa.OfflineTts,
    private readonly reference: { samples: Float32Array; sampleRate: number }
  ) {}

  get sampleRate(): number {
    return this.tts.sampleRate
  }

  static async load(
    modelsDir: string,
    opts: { referenceWav?: string; numThreads?: number } = {}
  ): Promise<PocketTts> {
    const dir = join(modelsDir, POCKET_TTS_INT8.files[0].installed)
    const tts = await sherpa.OfflineTts.createAsync({
      model: {
        pocket: {
          lmFlow: join(dir, 'lm_flow.int8.onnx'),
          lmMain: join(dir, 'lm_main.int8.onnx'),
          encoder: join(dir, 'encoder.onnx'),
          decoder: join(dir, 'decoder.int8.onnx'),
          textConditioner: join(dir, 'text_conditioner.onnx'),
          vocabJson: join(dir, 'vocab.json'),
          tokenScoresJson: join(dir, 'token_scores.json')
        },
        numThreads: opts.numThreads ?? defaultThreads(),
        provider: 'cpu'
      },
      maxNumSentences: 1
    })
    const reference = sherpa.readWave(
      opts.referenceWav ?? join(dir, 'test_wavs', 'bria.wav'),
      false
    )
    return new PocketTts(tts, reference)
  }

  async synthesize(sentence: string, signal: AbortSignal): Promise<PcmAudio> {
    if (signal.aborted) throw abortError()
    const audio = await this.tts.generateAsync({
      text: sentence,
      generationConfig: new sherpa.GenerationConfig({
        referenceAudio: this.reference.samples,
        referenceSampleRate: this.reference.sampleRate
      }),
      enableExternalBuffer: false,
      onProgress: () => (signal.aborted ? 0 : 1)
    })
    if (signal.aborted) throw abortError()
    return { pcm: audio.samples, sampleRate: audio.sampleRate }
  }
}

/** Supertonic 3 (int8): character-level (no lexicon), fixed voice. Optional. */
export class SupertonicTts implements TtsProvider {
  readonly id = 'supertonic-3'

  private constructor(private readonly tts: sherpa.OfflineTts) {}

  get sampleRate(): number {
    return this.tts.sampleRate
  }

  static async load(modelsDir: string, opts: { numThreads?: number } = {}): Promise<SupertonicTts> {
    const dir = join(modelsDir, SUPERTONIC_3_INT8.files[0].installed)
    const tts = await sherpa.OfflineTts.createAsync({
      model: {
        supertonic: {
          durationPredictor: join(dir, 'duration_predictor.int8.onnx'),
          textEncoder: join(dir, 'text_encoder.int8.onnx'),
          vectorEstimator: join(dir, 'vector_estimator.int8.onnx'),
          vocoder: join(dir, 'vocoder.int8.onnx'),
          ttsJson: join(dir, 'tts.json'),
          unicodeIndexer: join(dir, 'unicode_indexer.bin'),
          voiceStyle: join(dir, 'voice.bin')
        },
        numThreads: opts.numThreads ?? defaultThreads(),
        provider: 'cpu'
      },
      maxNumSentences: 1
    })
    return new SupertonicTts(tts)
  }

  async synthesize(sentence: string, signal: AbortSignal): Promise<PcmAudio> {
    if (signal.aborted) throw abortError()
    const audio = await this.tts.generateAsync({
      text: sentence,
      sid: 0,
      speed: 1.0,
      enableExternalBuffer: false,
      onProgress: () => (signal.aborted ? 0 : 1)
    })
    if (signal.aborted) throw abortError()
    return { pcm: audio.samples, sampleRate: audio.sampleRate }
  }
}
