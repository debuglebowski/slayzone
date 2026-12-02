import { describe, expect, it } from 'vitest'
import { SileroVad, sileroVadConfig, type SileroVadBackend } from './silero-vad'

/**
 * A scripted detector: `speechAt` says which 512-sample windows (by index) are speech;
 * a segment is queued once speech is followed by a silent window.
 */
function scripted(speech: (window: number) => boolean): SileroVadBackend & { windows: number } {
  let windows = 0
  let detected = false
  let start = 0
  let buf: number[] = []
  const queue: Array<{ start: number; samples: Float32Array }> = []
  return {
    get windows() {
      return windows
    },
    acceptWaveform(samples) {
      expect(samples.length).toBe(512)
      const isSpeech = speech(windows)
      if (isSpeech) {
        if (!detected) start = windows * 512
        buf.push(...samples)
      } else if (detected) {
        queue.push({ start, samples: Float32Array.from(buf) })
        buf = []
      }
      detected = isSpeech
      windows++
    },
    isEmpty: () => queue.length === 0,
    front: () => queue[0],
    pop: () => {
      queue.shift()
    },
    isDetected: () => detected,
    reset: () => {
      detected = false
      buf = []
      queue.length = 0
    }
  }
}

describe('SileroVad', () => {
  it('windows any frame size into 512 and emits start, then the segment', () => {
    const backend = scripted((w) => w >= 2 && w < 5)
    const vad = new SileroVad(backend)
    const events: string[] = []
    vad.onSpeechStart(() => events.push('start'))
    vad.onSegment((s) => events.push(`segment ${s.startSample}-${s.endSample}`))
    // 300-sample frames: the segmenter must carry the remainder over.
    for (let i = 0; i < 12; i++) vad.accept(new Float32Array(300).fill(i))
    expect(backend.windows).toBe(Math.floor((12 * 300) / 512))
    expect(events).toEqual(['start', `segment ${2 * 512}-${5 * 512}`])
    expect(vad.isSpeaking()).toBe(false)
  })

  it('prepends the pre-roll from its own history', () => {
    const backend = scripted((w) => w === 3)
    const vad = new SileroVad(backend, { preRollMs: 32 })
    let seg: Float32Array | null = null
    vad.onSegment((s) => {
      seg = s.pcm
    })
    for (let w = 0; w < 5; w++) vad.accept(new Float32Array(512).fill(w))
    expect(seg).not.toBeNull()
    const pcm = seg as unknown as Float32Array
    expect(pcm.length).toBe(512 + 512)
    expect(pcm[0]).toBe(2)
    expect(pcm[pcm.length - 1]).toBe(3)
  })

  it('configures the detector from the same options', () => {
    expect(sileroVadConfig({ minSilenceMs: 300, maxSpeechS: 10 })).toEqual({
      threshold: 0.5,
      minSilenceDuration: 0.3,
      minSpeechDuration: 0.2,
      maxSpeechDuration: 10,
      windowSize: 512,
      sampleRate: 16000
    })
  })
})
