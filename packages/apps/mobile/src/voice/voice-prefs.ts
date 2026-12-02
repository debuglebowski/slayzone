/**
 * Conversation mode's settings on this phone. Device-local, unlike desktop's (kept in
 * its computer's settings): the voice to speak with depends on the models this phone
 * downloaded. A file in the documents directory; the cloud voice key in the keychain.
 */
import { File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import {
  parseVoiceSettings,
  type CloudTtsProvider,
  type VoiceSettings
} from '@slayzone/voice/shared'

const settingsFile = (): File => new File(Paths.document, 'voice-settings.json')
const keyName = (provider: CloudTtsProvider) => `slayzone.voice-key.${provider}`

const listeners = new Set<() => void>()
let cached: VoiceSettings | null = null

export function readVoiceSettings(): VoiceSettings {
  if (cached) return cached
  const file = settingsFile()
  cached = parseVoiceSettings(file.exists ? file.textSync() : null)
  return cached
}

export function saveVoiceSettings(patch: Partial<VoiceSettings>): VoiceSettings {
  const next = { ...readVoiceSettings(), ...patch }
  settingsFile().writeSync(JSON.stringify(next))
  cached = next
  changed()
  return next
}

/** Every change of the settings or a key (a running session restarts with them). */
export function subscribeVoiceSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function changed(): void {
  for (const l of listeners) l()
}

export async function readCloudKeys(): Promise<Partial<Record<CloudTtsProvider, string>>> {
  const key = await SecureStore.getItemAsync(keyName('elevenlabs'))
  return key ? { elevenlabs: key } : {}
}

/** Store (or clear, with '') this phone's key for a cloud voice. */
export async function setCloudKey(provider: CloudTtsProvider, key: string): Promise<void> {
  if (key.trim()) await SecureStore.setItemAsync(keyName(provider), key.trim())
  else await SecureStore.deleteItemAsync(keyName(provider))
  changed()
}
