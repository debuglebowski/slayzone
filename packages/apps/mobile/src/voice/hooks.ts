/**
 * Conversation mode's state for the screens: this phone's models (live, downloads
 * included) and one chat's voice session. As on desktop, at most ONE chat has the mic
 * (one pair of headphones): turning it on in a chat turns it off in any other.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import {
  coreModelsInstalled,
  type VoiceModelsSnapshot,
  type VoiceSessionStatus
} from '@slayzone/voice/shared'
import { SlayzoneVoice } from '../../modules/slayzone-voice'
import { useStableCallback } from '../chat/useStableCallback'
import { resetPhoneVoiceEngine } from './engine'
import { phoneVoiceModels } from './model-storage'
import { PhoneVoiceSession } from './session'
import { readVoiceSettings, subscribeVoiceSettings } from './voice-prefs'

export interface PhoneVoiceModels {
  /** This build has the voice engine. */
  supported: boolean
  /** Null until read from disk. */
  snapshot: VoiceModelsSnapshot | null
  install: (id: string) => void
  cancel: (id: string) => void
  remove: (id: string) => Promise<void>
}

export function useVoiceModels(): PhoneVoiceModels {
  const supported = SlayzoneVoice !== null
  const [snapshot, setSnapshot] = useState<VoiceModelsSnapshot | null>(null)
  useEffect(() => {
    if (!supported) return
    const manager = phoneVoiceModels()
    const off = manager.subscribe(setSnapshot)
    manager.refresh().then(setSnapshot, () => undefined)
    return off
  }, [supported])
  return {
    supported,
    snapshot,
    install: (id) => void phoneVoiceModels().install(id),
    cancel: (id) => phoneVoiceModels().cancel(id),
    remove: async (id) => {
      // A session holding the model ends; the next one loads what is installed.
      setActiveTab(null)
      resetPhoneVoiceEngine()
      await phoneVoiceModels().remove(id)
    }
  }
}

let activeTab: string | null = null
let settingsRevision = 0
const subscribers = new Set<() => void>()

function setActiveTab(tabId: string | null): void {
  activeTab = tabId
  for (const s of subscribers) s()
}

subscribeVoiceSettings(() => {
  settingsRevision++
  for (const s of subscribers) s()
})

function subscribe(cb: () => void): () => void {
  subscribers.add(cb)
  return () => {
    subscribers.delete(cb)
  }
}

export interface PhoneVoiceMode {
  supported: boolean
  /** The speech models (VAD + STT) are on this phone. */
  available: boolean
  models: PhoneVoiceModels
  enabled: boolean
  toggle: () => void
  status: VoiceSessionStatus | null
  /** The word that ends a turn (Settings → Voice). */
  endKeyword: string
}

export function useVoiceMode({
  tabId,
  sendMessage,
  subscribeEvents
}: {
  tabId: string
  sendMessage: (text: string, id: string) => Promise<void>
  subscribeEvents: (listener: (event: AgentEvent) => void) => () => void
}): PhoneVoiceMode {
  const enabled = useSyncExternalStore(subscribe, () => activeTab === tabId)
  const revision = useSyncExternalStore(subscribe, () => settingsRevision)
  const [status, setStatus] = useState<VoiceSessionStatus | null>(null)
  const models = useVoiceModels()
  const available = models.snapshot !== null && coreModelsInstalled(models.snapshot)
  const sendTurn = useStableCallback((text: string, id: string) => sendMessage(text, id))
  const onEvents = useStableCallback((listener: (event: AgentEvent) => void) =>
    subscribeEvents(listener)
  )

  useEffect(() => {
    if (!enabled) return
    void revision
    const session = new PhoneVoiceSession({
      settings: readVoiceSettings(),
      sendTurn,
      subscribeEvents: onEvents,
      onStatus: setStatus
    })
    return () => {
      session.stop()
      setStatus(null)
    }
  }, [enabled, revision, sendTurn, onEvents])

  // The chat goes away: its mic must not stay open.
  useEffect(
    () => () => {
      if (activeTab === tabId) setActiveTab(null)
    },
    [tabId]
  )

  const toggle = useStableCallback(() => setActiveTab(activeTab === tabId ? null : tabId))
  return {
    supported: models.supported,
    available,
    models,
    enabled,
    toggle,
    status,
    // Read on every render: a settings change bumps `revision`, re-rendering.
    endKeyword: readVoiceSettings().endKeyword
  }
}
