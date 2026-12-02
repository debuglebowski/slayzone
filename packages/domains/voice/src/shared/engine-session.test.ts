import { describe, expect, it, vi } from 'vitest'
import { VoiceEngineConnection } from './engine-connection'
import type { VoiceEngineMessage } from './engine-protocol'
import { cachedVoiceLoader, VoiceEngineSession, type VoiceEngineBackend } from './engine-session'
import type { SttProvider, TtsProvider, VadProvider, VadSegment } from './providers'

function fakeVad(): VadProvider & { emit: (s: VadSegment) => void; start: () => void } {
  const starts = new Set<() => void>()
  const segs = new Set<(s: VadSegment) => void>()
  return {
    id: 'fake-vad',
    sampleRate: 16000,
    accept: () => {},
    onSpeechStart: (cb) => {
      starts.add(cb)
      return () => starts.delete(cb)
    },
    onSegment: (cb) => {
      segs.add(cb)
      return () => segs.delete(cb)
    },
    isSpeaking: () => false,
    reset: () => {},
    emit: (s) => {
      for (const cb of segs) cb(s)
    },
    start: () => {
      for (const cb of starts) cb()
    }
  }
}

const stt: SttProvider = { id: 'fake-stt', transcribeSegment: async () => 'hello over' }
const tts: TtsProvider & { sampleRate: number } = {
  id: 'fake-tts',
  sampleRate: 24000,
  synthesize: async () => ({ pcm: new Float32Array(4), sampleRate: 24000 })
}

/** Session + connection joined in-process, as on the phone. */
function joined(backend: Partial<VoiceEngineBackend> = {}) {
  const vad = fakeVad()
  const loadVoice = vi.fn(
    cachedVoiceLoader({
      loadStt: async () => stt,
      loadLocalTts: async () => tts,
      cloudKey: () => undefined
    })
  )
  let session: VoiceEngineSession | null = null
  const sent: VoiceEngineMessage[] = []
  const conn = new VoiceEngineConnection({
    post: (m) => session?.handle(m),
    close: () => {}
  })
  session = new VoiceEngineSession(
    {
      modelsDir: '/models',
      missingFiles: () => [],
      loadVoice,
      createVad: () => vad,
      ...backend
    },
    (m) => {
      sent.push(m)
      conn.receive(m)
    }
  )
  return { conn, session, vad, sent, loadVoice }
}

describe('VoiceEngineSession + VoiceEngineConnection', () => {
  it('starts, transcribes segments and ticks on mic audio', async () => {
    const { conn, session, vad, sent } = joined()
    const started = await conn.start('pocket')
    expect(started).toMatchObject({ ok: true, info: { stt: 'fake-stt', tts: 'fake-tts' } })
    vad.start()
    vad.emit({ pcm: new Float32Array(1600), sampleRate: 16000, startSample: 0, endSample: 1600 })
    session.accept(new Float32Array(800))
    await new Promise((r) => setTimeout(r, 0))
    expect(sent.map((m) => m.type)).toEqual([
      'ready',
      'speech-start',
      'speech-end',
      'tick',
      'transcript'
    ])
    expect(sent.find((m) => m.type === 'transcript')).toMatchObject({ text: 'hello over' })
  })

  it('reports missing models instead of loading', async () => {
    const { conn, loadVoice } = joined({ missingFiles: async () => ['silero_vad.onnx'] })
    const started = await conn.start('pocket')
    expect(started).toEqual({
      ok: false,
      reason: 'models-missing',
      message: 'Voice models missing in /models: silero_vad.onnx'
    })
    expect(loadVoice).not.toHaveBeenCalled()
  })

  it('synthesizes through the connection as a TtsProvider', async () => {
    const { conn } = joined()
    await conn.start('pocket')
    const out = await conn.tts.synthesize('Hi.', new AbortController().signal)
    expect(out.sampleRate).toBe(24000)
  })

  it('a cloud voice without a key fails to start', async () => {
    const { conn } = joined()
    const started = await conn.start('elevenlabs')
    expect(started).toMatchObject({ ok: false, reason: 'error' })
  })

  it('loads the STT once across sessions', async () => {
    const loadStt = vi.fn(async () => stt)
    const load = cachedVoiceLoader({
      loadStt,
      loadLocalTts: async () => tts,
      cloudKey: () => 'k'
    })
    await load('pocket', undefined)
    await load('elevenlabs', undefined)
    expect(loadStt).toHaveBeenCalledTimes(1)
  })
})
