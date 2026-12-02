/**
 * The phone's speech engine primitives (`ios/SlayzoneVoiceModule.swift`): sherpa-onnx's
 * Silero VAD, Parakeet recognizer and local TTS voices, and the `.tar.bz2` extraction the
 * model installer uses. Null where the native module is not in the binary (tests, an
 * over-the-air update running on an older build): the app then offers no voice.
 *
 * Paths are file paths, not `file://` URIs. PCM crosses as the bytes of a Float32Array
 * (`Uint8Array` views): copied on the JS thread, so native work never reads JS memory.
 */
import { requireOptionalNativeModule } from 'expo'

export interface NativeVad {
  acceptWaveform(samples: Float32Array): void
  isEmpty(): boolean
  isDetected(): boolean
  pop(): void
  reset(): void
  /** The oldest finished segment's first sample (stream index); -1 when none. */
  frontStart(): number
  /** The oldest finished segment's samples (Float32 bytes). */
  frontSamples(): Uint8Array
}

export interface NativeRecognizer {
  decode(pcm: Uint8Array, sampleRate: number): Promise<string>
}

export interface NativeTts {
  readonly sampleRate: number
  /** Float32 bytes of the speech; null when `cancel()` stopped it. */
  generate(text: string, sid: number, speed: number): Promise<Uint8Array | null>
  cancel(): void
}

export interface SlayzoneVoiceNative {
  VadObject: new (
    model: string,
    threshold: number,
    minSilence: number,
    minSpeech: number,
    maxSpeech: number,
    windowSize: number,
    sampleRate: number,
    bufferSeconds: number
  ) => NativeVad
  createRecognizer(
    encoder: string,
    decoder: string,
    joiner: string,
    tokens: string,
    threads: number
  ): Promise<NativeRecognizer>
  createTts(
    kind: 'pocket' | 'supertonic' | 'kokoro',
    files: Record<string, string>,
    threads: number
  ): Promise<NativeTts>
  extractTarBz2(archive: string, dest: string, jobId: string): Promise<void>
  cancelExtract(jobId: string): void
  excludeFromBackup(path: string): void
  readonly defaultThreads: number
}

export const SlayzoneVoice = requireOptionalNativeModule<SlayzoneVoiceNative>('SlayzoneVoice')

/** A `file://` URI (expo-file-system) as the file path native code takes. */
export function uriToPath(uri: string): string {
  return uri.startsWith('file://') ? decodeURIComponent(uri.slice('file://'.length)) : uri
}

/** Float32 samples as the bytes native code takes (a view, no copy). */
export function pcmBytes(pcm: Float32Array): Uint8Array {
  return new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
}

/** Float32 samples from native bytes (copied: a native buffer's offset may be unaligned). */
export function pcmFromBytes(bytes: Uint8Array): Float32Array {
  const out = new Float32Array(Math.floor(bytes.byteLength / 4))
  new Uint8Array(out.buffer).set(bytes.subarray(0, out.length * 4))
  return out
}
