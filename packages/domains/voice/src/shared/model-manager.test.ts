import { describe, expect, it } from 'vitest'
import {
  bytesToDownload,
  coreModelsInstalled,
  formatMegabytes,
  modelsForVoice,
  VoiceModelManager,
  type VoiceModelsSnapshot,
  type VoiceModelStorage
} from './model-manager'
import {
  ALL_VOICE_MODELS,
  KOKORO_EN_V0_19,
  PARAKEET_TDT_V3,
  POCKET_TTS_INT8,
  SILERO_VAD,
  type VoiceModelFile
} from './models'
import { abortError } from './providers'

/** In-memory storage: installs wait until the test releases them. */
function fakeStorage(initial: string[] = []) {
  const installed = new Set(initial)
  const waiting = new Map<
    string,
    { resolve: () => void; reject: (e: unknown) => void; progress: (n: number) => void }
  >()
  const storage: VoiceModelStorage = {
    isInstalled: async (f) => installed.has(f.installed),
    install: (f: VoiceModelFile, { signal, onProgress }) =>
      new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(abortError()), { once: true })
        waiting.set(f.installed, {
          resolve: () => {
            installed.add(f.installed)
            resolve()
          },
          reject,
          progress: onProgress
        })
      }),
    remove: async (f) => {
      installed.delete(f.installed)
    }
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))
  return { storage, installed, waiting, settle }
}

describe('model manifest', () => {
  it('pins every file by size and sha256', () => {
    for (const m of ALL_VOICE_MODELS) {
      for (const f of m.files) {
        expect(f.bytes).toBeGreaterThan(0)
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(f.url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\//)
      }
    }
  })
  it('names what each voice needs', () => {
    expect(modelsForVoice('pocket').map((m) => m.id)).toEqual([
      SILERO_VAD.id,
      PARAKEET_TDT_V3.id,
      POCKET_TTS_INT8.id
    ])
    expect(modelsForVoice('elevenlabs').map((m) => m.id)).toEqual([
      SILERO_VAD.id,
      PARAKEET_TDT_V3.id
    ])
  })
  it('counts only what is missing', () => {
    const snap: VoiceModelsSnapshot = {
      [SILERO_VAD.id]: { state: 'installed' },
      [PARAKEET_TDT_V3.id]: { state: 'absent' }
    }
    expect(coreModelsInstalled(snap)).toBe(false)
    expect(bytesToDownload(snap, modelsForVoice('elevenlabs'))).toBe(PARAKEET_TDT_V3.files[0].bytes)
    expect(formatMegabytes(487_211_443)).toBe('487 MB')
    expect(formatMegabytes(1_234_000_000)).toBe('1.2 GB')
  })
})

describe('VoiceModelManager', () => {
  it('reads what is installed', async () => {
    const { storage } = fakeStorage([SILERO_VAD.files[0].installed])
    const m = new VoiceModelManager(storage)
    const snap = await m.refresh()
    expect(snap[SILERO_VAD.id]).toEqual({ state: 'installed' })
    expect(snap[PARAKEET_TDT_V3.id]).toEqual({ state: 'absent' })
  })

  it('reports progress across a model’s files, then installed', async () => {
    const { storage, waiting, settle } = fakeStorage()
    const m = new VoiceModelManager(storage)
    const seen: string[] = []
    m.subscribe((s) => seen.push(JSON.stringify(s[KOKORO_EN_V0_19.id])))
    const done = m.install(KOKORO_EN_V0_19.id)
    await settle()
    const [archive, lexicon] = KOKORO_EN_V0_19.files
    waiting.get(archive.installed)?.progress(1000)
    expect(m.current()[KOKORO_EN_V0_19.id]).toEqual({
      state: 'downloading',
      received: 1000,
      total: archive.bytes + lexicon.bytes
    })
    waiting.get(archive.installed)?.resolve()
    await settle()
    waiting.get(lexicon.installed)?.progress(10)
    expect(m.current()[KOKORO_EN_V0_19.id]).toMatchObject({ received: archive.bytes + 10 })
    waiting.get(lexicon.installed)?.resolve()
    await done
    expect(m.current()[KOKORO_EN_V0_19.id]).toEqual({ state: 'installed' })
    expect(seen.length).toBeGreaterThan(3)
  })

  it('cancel leaves the model absent; a failure is shown until retried', async () => {
    const { storage, waiting, settle } = fakeStorage()
    const m = new VoiceModelManager(storage)
    const first = m.install(PARAKEET_TDT_V3.id)
    await settle()
    m.cancel(PARAKEET_TDT_V3.id)
    await first
    expect(m.current()[PARAKEET_TDT_V3.id]).toEqual({ state: 'absent' })

    const second = m.install(PARAKEET_TDT_V3.id)
    await settle()
    waiting.get(PARAKEET_TDT_V3.files[0].installed)?.reject(new Error('sha256 mismatch'))
    await second
    expect(m.current()[PARAKEET_TDT_V3.id]).toEqual({ state: 'failed', error: 'sha256 mismatch' })
    await m.refresh()
    expect(m.current()[PARAKEET_TDT_V3.id]).toMatchObject({ state: 'failed' })
  })

  it('a second install while one runs is a no-op; remove deletes the files', async () => {
    const { storage, waiting, installed, settle } = fakeStorage()
    const m = new VoiceModelManager(storage)
    const a = m.install(SILERO_VAD.id)
    const b = m.install(SILERO_VAD.id)
    await settle()
    waiting.get(SILERO_VAD.files[0].installed)?.resolve()
    await Promise.all([a, b])
    expect(installed.has(SILERO_VAD.files[0].installed)).toBe(true)
    await m.remove(SILERO_VAD.id)
    expect(installed.size).toBe(0)
    expect(m.current()[SILERO_VAD.id]).toEqual({ state: 'absent' })
  })
})
