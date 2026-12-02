import { useEffect, useState } from 'react'
import { Button, cn, Input } from '@slayzone/ui'
import {
  parseVoiceSettings,
  TTS_CATALOG,
  ttsEntry,
  VOICE_SETTINGS_KEY,
  type TtsCatalogEntry,
  type TtsChoice,
  type VoiceSettings
} from '../shared'
import { VoiceEngineClient } from './engine-client'
import { useTRPCClient } from './trpc'
import { voiceSettingsChanged } from './useVoiceMode'
import { VoiceModelRow } from './VoiceModelRow'
import type { VoiceModelsApi } from './voice-models'

/**
 * Which voice speaks the replies, and for a cloud voice this device's key (stored
 * encrypted by the desktop app, never shown again) and voice id. Changes restart a
 * running session. Shown in the composer's voice popover and in Settings → Voice; with
 * `models`, each local voice shows its model (download / delete) under it.
 */
export function VoiceOptions({
  active = true,
  models
}: {
  /** Load when shown (the popover mounts it only while open). */
  active?: boolean
  models?: VoiceModelsApi
}): React.JSX.Element {
  const trpc = useTRPCClient()
  const [settings, setSettings] = useState<VoiceSettings | null>(null)
  const [keys, setKeys] = useState<Record<string, boolean>>({})
  const [keyDraft, setKeyDraft] = useState('')
  const [voiceDraft, setVoiceDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    void trpc.settings.get
      .query({ key: VOICE_SETTINGS_KEY })
      .catch(() => null)
      .then((raw) => {
        if (cancelled) return
        const s = parseVoiceSettings(typeof raw === 'string' ? raw : null)
        setSettings(s)
        setVoiceDraft(s.elevenLabsVoiceId)
      })
    void VoiceEngineClient.keyStatus().then((k) => {
      if (!cancelled) setKeys(k)
    })
    return () => {
      cancelled = true
    }
  }, [active, trpc])

  const save = (patch: Partial<VoiceSettings>): void => {
    if (!settings) return
    const next = { ...settings, ...patch }
    setSettings(next)
    setError(null)
    trpc.settings.set
      .mutate({ key: VOICE_SETTINGS_KEY, value: JSON.stringify(next) })
      .then(voiceSettingsChanged)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const storeKey = (provider: string, key: string): void => {
    setError(null)
    VoiceEngineClient.setKey(provider, key)
      .then(() => VoiceEngineClient.keyStatus())
      .then((k) => {
        setKeys(k)
        setKeyDraft('')
        voiceSettingsChanged()
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const current = settings ? ttsEntry(settings.tts) : null

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        {TTS_CATALOG.map((entry) => (
          <div key={entry.id} className="space-y-1">
            <button
              type="button"
              disabled={!settings}
              data-testid={`voice-choice-${entry.id}`}
              aria-pressed={settings?.tts === entry.id}
              onClick={() => save({ tts: entry.id as TtsChoice })}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors',
                settings?.tts === entry.id
                  ? 'bg-primary/15 text-foreground'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              )}
            >
              <span>{entry.label}</span>
              <EntryNote entry={entry} keys={keys} models={models} />
            </button>
            {models && entry.kind === 'local' && settings?.tts === entry.id && (
              <VoiceModelRow spec={entry.model} models={models} className="px-2 pb-1" />
            )}
          </div>
        ))}
      </div>
      {current?.kind === 'cloud' && (
        <div className="space-y-2 border-t border-border pt-2">
          <div className="space-y-1">
            <div className="text-muted-foreground">
              API key {keys[current.id] ? '(stored on this device)' : '(not set)'}
            </div>
            <div className="flex gap-1">
              <Input
                type="password"
                autoComplete="off"
                placeholder={keys[current.id] ? 'Replace key…' : current.keyHint}
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                className="h-7 text-xs"
              />
              <Button
                size="sm"
                className="h-7"
                disabled={!keyDraft.trim()}
                onClick={() => storeKey(current.id, keyDraft)}
              >
                Save
              </Button>
              {keys[current.id] && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => storeKey(current.id, '')}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground">Voice id (optional)</div>
            <Input
              placeholder="default voice"
              value={voiceDraft}
              onChange={(e) => setVoiceDraft(e.target.value)}
              onBlur={() => {
                if (settings && voiceDraft.trim() !== settings.elevenLabsVoiceId) {
                  save({ elevenLabsVoiceId: voiceDraft.trim() })
                }
              }}
              className="h-7 text-xs"
            />
          </div>
          <p className="text-3xs text-muted-foreground">
            Replies are sent to ElevenLabs to be spoken. Your speech stays on this device.
          </p>
        </div>
      )}
      {error && <p className="text-3xs text-destructive">{error}</p>}
    </div>
  )
}

function EntryNote({
  entry,
  keys,
  models
}: {
  entry: TtsCatalogEntry
  keys: Record<string, boolean>
  models?: VoiceModelsApi
}) {
  if (entry.kind === 'cloud') {
    return keys[entry.id] ? <span className="text-3xs text-muted-foreground">key set</span> : null
  }
  const state = models?.snapshot?.[entry.model.id]?.state
  if (!state || state === 'installed') return null
  return (
    <span className="text-3xs text-muted-foreground">
      {state === 'downloading' ? 'downloading…' : 'not downloaded'}
    </span>
  )
}
