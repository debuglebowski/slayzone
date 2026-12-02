import { join } from 'node:path'
import {
  ipcMain,
  MessageChannelMain,
  net,
  utilityProcess,
  type UtilityProcess,
  type WebContents
} from 'electron'
import { getClientRoot } from '@slayzone/platform'
import {
  coreModelsInstalled,
  isTtsChoice,
  VOICE_MODELS_DIRNAME,
  VoiceModelManager,
  type CloudTtsProvider
} from '@slayzone/voice/shared'
import { NodeModelStorage } from '@slayzone/voice/model-installer'
import { isAppRenderer } from './browser-host-ipc'
import type { TokenCipher } from './hub-tokens'
import { readVoiceKeys, setVoiceKey, voiceKeyStatus } from './voice-keys'

/**
 * The client-local voice engine (conversation mode): speech models run in ONE
 * utility process on this device — never in main, never in a renderer, never on the
 * hub. Main only brokers: per `voice-host:connect` it creates two channels (control,
 * audio), gives one end of each to the engine and the other to the asking renderer.
 * From then on PCM and speech events flow renderer ⇄ engine directly.
 *
 * Started on first use (most sessions never talk), restarted on the next connect if
 * it died. Models live in `<client root>/voice-models`, an optional download the user
 * manages in Settings → Voice: main installs them (`VoiceModelManager` over
 * `NodeModelStorage`) and pushes every state change to subscribed renderers. Bring-your-own-key cloud voice keys (voice-keys.ts) are
 * decrypted here and handed to the engine with each session — never to a renderer.
 */

let engine: UtilityProcess | null = null

function voiceModelsDir(): string {
  return join(getClientRoot(), VOICE_MODELS_DIRNAME)
}

function ensureEngine(): UtilityProcess {
  if (engine) return engine
  const child = utilityProcess.fork(join(__dirname, 'voice-engine.js'), [], {
    serviceName: 'SlayZone Voice',
    stdio: 'inherit'
  })
  child.once('exit', (code) => {
    if (engine === child) engine = null
    if (code !== 0) console.warn(`[voice] engine exited with code ${code}`)
  })
  engine = child
  return child
}

let models: VoiceModelManager | null = null

/** This computer's voice models (created on first use; stale staging cleaned then). */
function modelManager(): VoiceModelManager {
  if (models) return models
  // net.fetch: the system proxy and certificates, like the rest of the app.
  const storage = new NodeModelStorage(voiceModelsDir(), (input, init) =>
    net.fetch(input as string, init)
  )
  void storage.cleanStaging()
  models = new VoiceModelManager(storage)
  return models
}

function isCloudProvider(value: unknown): value is CloudTtsProvider {
  return isTtsChoice(value) && value === 'elevenlabs'
}

export function registerVoiceHostIpc(cipher: TokenCipher | null): void {
  const keysDir = getClientRoot()
  ipcMain.on('voice-host:connect', (e, requestId: unknown) => {
    if (typeof requestId !== 'string' || !isAppRenderer(e.sender)) return
    const sender = e.sender
    void readVoiceKeys(keysDir, cipher).then((keys) => {
      if (sender.isDestroyed()) return
      const control = new MessageChannelMain()
      const audio = new MessageChannelMain()
      ensureEngine().postMessage({ type: 'connect', modelsDir: voiceModelsDir(), keys }, [
        control.port1,
        audio.port1
      ])
      sender.postMessage('voice-host:ports', requestId, [control.port2, audio.port2])
    })
  })
  ipcMain.handle('voice-host:set-key', async (e, provider: unknown, key: unknown) => {
    if (!isAppRenderer(e.sender)) throw new Error('voice host: not an app renderer')
    if (!isCloudProvider(provider) || typeof key !== 'string')
      throw new Error('voice host: bad key')
    await setVoiceKey(keysDir, cipher, provider, key)
  })
  // Listening needs the VAD and STT models on this device (an optional download).
  ipcMain.handle('voice-host:available', async (e) => {
    if (!isAppRenderer(e.sender)) throw new Error('voice host: not an app renderer')
    return coreModelsInstalled(await modelManager().refresh())
  })

  // ---- models (Settings → Voice) ----
  const subscribers = new Set<WebContents>()
  let relaying = false
  ipcMain.handle('voice-host:models', (e) => {
    if (!isAppRenderer(e.sender)) throw new Error('voice host: not an app renderer')
    return modelManager().refresh()
  })
  ipcMain.on('voice-host:models-subscribe', (e) => {
    if (!isAppRenderer(e.sender)) return
    const manager = modelManager()
    if (!relaying) {
      relaying = true
      manager.subscribe((snapshot) => {
        for (const wc of subscribers) {
          if (wc.isDestroyed()) subscribers.delete(wc)
          else wc.send('voice-host:models-changed', snapshot)
        }
      })
    }
    subscribers.add(e.sender)
    e.sender.send('voice-host:models-changed', manager.current())
  })
  ipcMain.on('voice-host:models-unsubscribe', (e) => {
    subscribers.delete(e.sender)
  })
  ipcMain.handle('voice-host:install-model', (e, id: unknown) => {
    if (!isAppRenderer(e.sender) || typeof id !== 'string') throw new Error('voice host: bad model')
    // Not awaited: progress and the outcome arrive as `models-changed`.
    void modelManager().install(id)
  })
  ipcMain.handle('voice-host:cancel-model', (e, id: unknown) => {
    if (!isAppRenderer(e.sender) || typeof id !== 'string') throw new Error('voice host: bad model')
    modelManager().cancel(id)
  })
  ipcMain.handle('voice-host:remove-model', async (e, id: unknown) => {
    if (!isAppRenderer(e.sender) || typeof id !== 'string') throw new Error('voice host: bad model')
    // A running engine may hold the files open (Windows cannot delete them then);
    // its sessions end, the next one starts a fresh engine.
    stopVoiceEngine()
    await modelManager().remove(id)
  })
  ipcMain.handle('voice-host:key-status', (e) => {
    if (!isAppRenderer(e.sender)) throw new Error('voice host: not an app renderer')
    return voiceKeyStatus(keysDir)
  })
}

export function stopVoiceEngine(): void {
  engine?.kill()
  engine = null
}
