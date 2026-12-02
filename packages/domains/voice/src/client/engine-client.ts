import { electronBootstrap } from '@slayzone/transport/client'
import { VOICE_HOST_PORTS_MESSAGE } from '@slayzone/platform/electron-bootstrap-contract'
import { VoiceEngineConnection, type VoiceClientMessage, type VoiceEngineMessage } from '../shared'

/** Ask this device's voice host for an engine session's two ports. */
function openPorts(
  timeoutMs = 10_000
): Promise<{ control: MessagePort; audio: MessagePort } | null> {
  const host = electronBootstrap.voiceHost()
  if (!host) return Promise.resolve(null)
  const requestId = crypto.randomUUID()
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent): void => {
      const data = e.data as { type?: string; requestId?: string }
      if (e.source !== window || data?.type !== VOICE_HOST_PORTS_MESSAGE) return
      if (data.requestId !== requestId) return
      window.removeEventListener('message', onMessage)
      clearTimeout(timer)
      const [control, audio] = e.ports
      resolve(control && audio ? { control, audio } : null)
    }
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage)
      resolve(null)
    }, timeoutMs)
    window.addEventListener('message', onMessage)
    host.connect(requestId)
  })
}

/**
 * One session with the desktop voice engine (the utility process), over its control
 * port. The audio port goes to the capture worklet (`takeAudioPort`), so mic PCM
 * bypasses this thread.
 */
export class VoiceEngineClient extends VoiceEngineConnection {
  private audioPort: MessagePort | null

  private constructor(control: MessagePort, audio: MessagePort) {
    super({
      post: (m: VoiceClientMessage) => control.postMessage(m),
      close: () => {
        control.close()
        this.audioPort?.close()
      }
    })
    this.audioPort = audio
    control.onmessage = (e: MessageEvent) => this.receive(e.data as VoiceEngineMessage)
  }

  /** Conversation mode can run here: a voice host and the speech models. */
  static available(): Promise<boolean> {
    const host = electronBootstrap.voiceHost()
    return host ? host.available().catch(() => false) : Promise.resolve(false)
  }

  /** This device's stored cloud-voice keys: which are set (never the keys). */
  static keyStatus(): Promise<Record<string, boolean>> {
    return electronBootstrap.voiceHost()?.keyStatus() ?? Promise.resolve({})
  }

  /** Store (or clear, with '') this device's key for a cloud voice. */
  static setKey(provider: string, key: string): Promise<void> {
    const host = electronBootstrap.voiceHost()
    return host ? host.setKey(provider, key) : Promise.reject(new Error('Needs the desktop app'))
  }

  static async open(): Promise<VoiceEngineClient | null> {
    const ports = await openPorts()
    return ports ? new VoiceEngineClient(ports.control, ports.audio) : null
  }

  /** The audio port, once: the capture worklet owns it from then on. */
  takeAudioPort(): MessagePort | null {
    const port = this.audioPort
    this.audioPort = null
    return port
  }
}
