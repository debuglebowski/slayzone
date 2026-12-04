/**
 * Conversation mode's audio on the phone (react-native-audio-api, the Web Audio API's
 * shape): the mic at 16 kHz for the engine, and speech playback for the loop. Headphones
 * only, as on desktop: no echo cancellation (it would color the VAD input). The iOS
 * session is play-and-record with Bluetooth, active while conversation mode is on, and
 * the app's background audio mode keeps it running with the screen locked.
 */
import { AudioContext, AudioManager, AudioRecorder } from 'react-native-audio-api'
import { VOICE_SAMPLE_RATE, resample, type AudioSink, type PcmAudio } from '@slayzone/voice/shared'

/** Ask for the microphone (once; iOS remembers the answer). */
export async function microphoneAllowed(): Promise<boolean> {
  const status = await AudioManager.checkRecordingPermissions()
  if (status === 'Granted') return true
  if (status === 'Denied') return false
  return (await AudioManager.requestRecordingPermissions()) === 'Granted'
}

export async function activateVoiceAudio(): Promise<void> {
  AudioManager.setSystemOptions({
    ios: {
      category: 'playAndRecord',
      mode: 'default',
      options: ['allowBluetoothHFP', 'allowBluetoothA2DP']
    }
  })
  await AudioManager.setAudioSessionActivity(true)
}

export function deactivateVoiceAudio(): void {
  AudioManager.setAudioSessionActivity(false).catch(() => undefined)
}

/** Mono samples from `from` Hz to `to` Hz (linear; the mic rarely needs it). */
export function resampleLinear(pcm: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return pcm
  const ratio = from / to
  const out = new Float32Array(Math.floor(pcm.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio
    const j = Math.floor(x)
    const f = x - j
    out[i] = (pcm[j] ?? 0) * (1 - f) + (pcm[j + 1] ?? pcm[j] ?? 0) * f
  }
  return out
}

/** The mic, ~32 ms frames at 16 kHz. Resolves once recording runs. */
export async function openPhoneMic(onFrame: (frame: Float32Array) => void): Promise<() => void> {
  const recorder = new AudioRecorder({ iosVoiceProcessing: false })
  const ready = recorder.onAudioReady(
    { sampleRate: VOICE_SAMPLE_RATE, bufferLength: 512, channelCount: 1 },
    (e) => {
      const channel = e.buffer.getChannelData(0).subarray(0, e.numFrames)
      // Copied: the buffer belongs to the recorder.
      onFrame(resampleLinear(Float32Array.from(channel), e.buffer.sampleRate, VOICE_SAMPLE_RATE))
    }
  )
  if (ready.status === 'error') throw new Error(`Microphone: ${ready.message}`)
  const started = await recorder.start()
  if (started.status === 'error') {
    recorder.clearOnAudioReady()
    throw new Error(`Microphone: ${started.message}`)
  }
  return () => {
    recorder.clearOnAudioReady()
    void recorder.stop()
  }
}

/** Speech playback (the desktop `WebAudioSink`, on react-native-audio-api). */
export class PhoneAudioSink implements AudioSink {
  private readonly ctx = new AudioContext()
  /** Speech goes through this: ducked while a sound may be the user cutting in. */
  private readonly volume = this.ctx.createGain()
  private current: {
    source: ReturnType<AudioContext['createBufferSource']>
    resolve: (done: boolean) => void
  } | null = null

  constructor() {
    this.volume.connect(this.ctx.destination)
  }

  play(audio: PcmAudio, onStart: () => void): Promise<boolean> {
    this.stop()
    return new Promise<boolean>((resolve) => {
      // At the context's rate: the library plays a buffer frame per output frame whatever
      // the buffer's own rate (24 kHz speech on a 48 kHz context = double speed, octave up).
      // Read per clip: a Bluetooth route change can move the hardware rate.
      const rate = this.ctx.sampleRate
      const pcm = resample(audio.pcm, audio.sampleRate, rate)
      const buffer = this.ctx.createBuffer(1, pcm.length, rate)
      buffer.copyToChannel(pcm, 0)
      const source = this.ctx.createBufferSource()
      source.buffer = buffer
      source.connect(this.volume)
      const entry = { source, resolve }
      this.current = entry
      source.onended = () => {
        if (this.current !== entry) return
        this.current = null
        resolve(true)
      }
      const begin = (): void => {
        if (this.current !== entry) return
        source.start()
        onStart()
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().then(begin, begin)
      else begin()
    })
  }

  stop(): void {
    const entry = this.current
    if (!entry) return
    this.current = null
    entry.source.onended = null
    try {
      entry.source.stop()
    } catch {
      // never started
    }
    entry.resolve(false)
  }

  duck(on: boolean): void {
    const t = this.ctx.currentTime
    this.volume.gain.cancelScheduledValues(t)
    this.volume.gain.setTargetAtTime(on ? 0.2 : 1, t, on ? 0.02 : 0.08)
  }

  tone(): void {
    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.15, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
    osc.connect(gain).connect(this.ctx.destination)
    osc.start(t)
    osc.stop(t + 0.2)
  }

  close(): void {
    this.stop()
    void this.ctx.close()
  }
}
