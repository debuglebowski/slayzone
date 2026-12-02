import { useEffect, useState } from 'react'
import { electronBootstrap } from '@slayzone/transport/client'
import type { VoiceModelsSnapshot } from '../shared'

export interface VoiceModelsApi {
  /** This device can run voice (a desktop voice host); false in the web shell. */
  supported: boolean
  /** Null until main answered. */
  snapshot: VoiceModelsSnapshot | null
  install: (id: string) => void
  cancel: (id: string) => void
  remove: (id: string) => Promise<void>
}

/** This device's voice models, live (download progress included). */
export function useVoiceModels(): VoiceModelsApi {
  const host = electronBootstrap.voiceHost()
  const [snapshot, setSnapshot] = useState<VoiceModelsSnapshot | null>(null)
  useEffect(() => {
    if (!host) return
    return host.onModelsChanged((s) => setSnapshot(s as VoiceModelsSnapshot))
  }, [host])
  return {
    supported: host !== null,
    snapshot,
    install: (id) => void host?.installModel(id).catch(() => undefined),
    cancel: (id) => void host?.cancelModel(id).catch(() => undefined),
    remove: (id) => host?.removeModel(id) ?? Promise.resolve()
  }
}
