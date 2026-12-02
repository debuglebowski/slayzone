/**
 * The local voice models: an optional download, never in an app bundle. The user
 * installs them from Settings → Voice (desktop: `model-installer.ts` in main; phone:
 * the app's installer over the `slayzone-voice` module). The same files serve the
 * desktop (sherpa-onnx-node) and the phone (sherpa-onnx's iOS xcframework). Paths are
 * relative to the models directory (desktop: `<client root>/voice-models`).
 *
 * Pinned: sherpa-onnx 2.0.1 on both; models from k2-fsa/sherpa-onnx GitHub releases,
 * each file by size and sha256 (the release's asset digest). An installer verifies
 * the hash before anything lands in the models directory.
 */

export const SHERPA_ONNX_VERSION = '2.0.1'

export interface VoiceModelFile {
  /** What to download: a `.tar.bz2` is extracted (its top folder is `installed`). */
  url: string
  /** Path (in the models dir) that exists once installed — only ever renamed into place. */
  installed: string
  /** Download size in bytes. */
  bytes: number
  /** Hex sha256 of the download. */
  sha256: string
  approxMb: number
}

/** The download is a `.tar.bz2` archive (its top-level folder is `installed`). */
export function isArchive(file: VoiceModelFile): boolean {
  return file.url.endsWith('.tar.bz2')
}

export interface VoiceModelSpec {
  id: string
  role: 'vad' | 'stt' | 'tts'
  label: string
  files: VoiceModelFile[]
}

const RELEASES = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'

export const SILERO_VAD: VoiceModelSpec = {
  id: 'silero-vad',
  role: 'vad',
  label: 'Silero VAD',
  files: [
    {
      url: `${RELEASES}/asr-models/silero_vad.onnx`,
      installed: 'silero_vad.onnx',
      bytes: 643854,
      sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
      approxMb: 1
    }
  ]
}

export const PARAKEET_TDT_V3: VoiceModelSpec = {
  id: 'parakeet-tdt-0.6b-v3-int8',
  role: 'stt',
  label: 'Parakeet TDT 0.6B v3 (int8)',
  files: [
    {
      url: `${RELEASES}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2`,
      installed: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
      bytes: 487211443,
      sha256: '1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9',
      approxMb: 490
    }
  ]
}

/**
 * The default TTS. No lexicon: it says identifiers and jargon Kokoro (lexicon-only in
 * sherpa-onnx 2.x) silently skips. Voice from a reference clip; the archive ships
 * `test_wavs/bria.wav`, the default.
 */
export const POCKET_TTS_INT8: VoiceModelSpec = {
  id: 'pocket-tts-int8',
  role: 'tts',
  label: 'Pocket TTS (Kyutai, int8)',
  files: [
    {
      url: `${RELEASES}/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2`,
      installed: 'sherpa-onnx-pocket-tts-int8-2026-01-26',
      bytes: 98337865,
      sha256: 'f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293',
      approxMb: 98
    }
  ]
}

/** Optional (evaluated): Supertone's Supertonic 3, 31 languages, reads raw characters. */
export const SUPERTONIC_3_INT8: VoiceModelSpec = {
  id: 'supertonic-3-int8',
  role: 'tts',
  label: 'Supertonic 3 (int8)',
  files: [
    {
      url: `${RELEASES}/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2`,
      installed: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11',
      bytes: 128774318,
      sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
      approxMb: 140
    }
  ]
}

/** Optional: faster on long sentences, but skips words not in its lexicon. */
export const KOKORO_EN_V0_19: VoiceModelSpec = {
  id: 'kokoro-en-v0_19',
  role: 'tts',
  label: 'Kokoro 82M (English)',
  files: [
    {
      url: `${RELEASES}/tts-models/kokoro-en-v0_19.tar.bz2`,
      installed: 'kokoro-en-v0_19',
      bytes: 319625534,
      sha256: '912804855a04745fa77a30be545b3f9a5d15c4d66db00b88cbcd4921df605ac7',
      approxMb: 320
    },
    // sherpa-onnx 2.x dropped espeak-ng: Kokoro needs an explicit lexicon.
    {
      url: `${RELEASES}/tts-models/lexicon-en-us.txt`,
      installed: 'lexicon-en-us.txt',
      bytes: 6305773,
      sha256: '8b67ae549a465eee78f92ecb74644ad90c3c58ce65f19c68baf85878a10ef73a',
      approxMb: 6
    }
  ]
}

/** What the default local voice loop needs. */
export const DEFAULT_VOICE_MODELS: readonly VoiceModelSpec[] = [
  SILERO_VAD,
  PARAKEET_TDT_V3,
  POCKET_TTS_INT8
]

export const ALL_VOICE_MODELS: readonly VoiceModelSpec[] = [
  ...DEFAULT_VOICE_MODELS,
  KOKORO_EN_V0_19,
  SUPERTONIC_3_INT8
]

/** Every model, by id. */
export function voiceModel(id: string): VoiceModelSpec | undefined {
  return ALL_VOICE_MODELS.find((m) => m.id === id)
}

/** Download size of a model, in bytes. */
export function modelBytes(spec: VoiceModelSpec): number {
  return spec.files.reduce((sum, f) => sum + f.bytes, 0)
}

/** What listening needs whatever the voice: the VAD and the STT. */
export const CORE_VOICE_MODELS: readonly VoiceModelSpec[] = [SILERO_VAD, PARAKEET_TDT_V3]

/** Name of the models directory under the client root (`~/.slayzone/<channel>/client`). */
export const VOICE_MODELS_DIRNAME = 'voice-models'
