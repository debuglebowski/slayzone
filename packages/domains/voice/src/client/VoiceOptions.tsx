import { useEffect, useState } from 'react'
import { Download, KeyRound, Trash2, X } from 'lucide-react'
import { Button, cn, Input } from '@slayzone/ui'
import {
  formatMegabytes,
  modelBytes,
  parseVoiceSettings,
  TTS_CATALOG,
  ttsEntry,
  VOICE_SETTINGS_KEY,
  type TtsCatalogEntry,
  type TtsChoice,
  type VoiceModelSpec,
  type VoiceModelState,
  type VoiceSettings
} from '../shared'
import { VoiceEngineClient } from './engine-client'
import { useTRPCClient } from './trpc'
import { voiceSettingsChanged } from './useVoiceMode'
import type { VoiceModelsApi } from './voice-models'

/**
 * Which voice speaks the replies, and for a cloud voice this device's key (stored
 * encrypted by the desktop app, never shown again) and voice id. Changes restart a
 * running session. Shown in the composer's voice popover and in Settings → Voice; with
 * `models`, each local voice shows its model's size and download / delete on its row.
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
  const local = TTS_CATALOG.filter((e) => e.kind === 'local')
  const cloud = TTS_CATALOG.filter((e) => e.kind === 'cloud')
  const row = (entry: TtsCatalogEntry) => (
    <VoiceChoiceRow
      key={entry.id}
      entry={entry}
      selected={settings?.tts === entry.id}
      disabled={!settings}
      keySet={!!keys[entry.id]}
      models={models}
      onSelect={() => save({ tts: entry.id as TtsChoice })}
    />
  )
  const currentModel =
    current?.kind === 'local' && models?.snapshot
      ? (models.snapshot[current.model.id]?.state ?? 'absent')
      : undefined

  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Voice" className="space-y-2">
        <div className="space-y-0.5">
          <GroupLabel>On this device</GroupLabel>
          {local.map(row)}
        </div>
        <div className="space-y-0.5">
          <GroupLabel>Cloud</GroupLabel>
          {cloud.map(row)}
        </div>
      </div>
      {current?.kind === 'local' && currentModel === 'absent' && (
        <p className="px-2 text-3xs text-muted-foreground" data-testid="voice-choice-needs-model">
          Download {current.label} to use it.
        </p>
      )}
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

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-2 pb-0.5 text-3xs uppercase tracking-wide text-muted-foreground">
      {children}
    </div>
  )
}

/** One voice: radio + name + what sets it apart; on the right its model's size/state or key status. */
function VoiceChoiceRow({
  entry,
  selected,
  disabled,
  keySet,
  models,
  onSelect
}: {
  entry: TtsCatalogEntry
  selected: boolean
  disabled: boolean
  keySet: boolean
  models?: VoiceModelsApi
  onSelect: () => void
}) {
  const modelState = entry.kind === 'local' ? models?.snapshot?.[entry.model.id] : undefined
  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-2 rounded-md pr-1 transition-colors',
          selected ? 'bg-primary/10' : 'hover:bg-muted/60'
        )}
      >
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          disabled={disabled}
          data-testid={`voice-choice-${entry.id}`}
          onClick={onSelect}
          className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-left"
        >
          <span
            className={cn(
              'grid size-3 shrink-0 place-items-center rounded-full border',
              selected ? 'border-primary' : 'border-muted-foreground'
            )}
          >
            {selected && <span className="size-1.5 rounded-full bg-primary" />}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-foreground">{entry.label}</span>
            <span className="block truncate text-3xs text-muted-foreground">{entry.detail}</span>
          </span>
        </button>
        {entry.kind === 'cloud' ? (
          keySet ? (
            <span className="mr-1 shrink-0 rounded-full border border-border px-1.5 text-3xs text-muted-foreground">
              key set
            </span>
          ) : (
            <KeyRound
              className="mr-1.5 size-3.5 shrink-0 text-muted-foreground"
              aria-label="No key"
            />
          )
        ) : (
          models && <ModelSlot spec={entry.model} state={modelState} models={models} />
        )}
      </div>
      {modelState?.state === 'failed' && (
        <p className="px-2 pb-1 pl-7.5 text-3xs text-destructive">{modelState.error}</p>
      )}
    </div>
  )
}

/** A local voice's model, compact: download (size), progress + cancel, or size + delete. */
function ModelSlot({
  spec,
  state = { state: 'absent' },
  models
}: {
  spec: VoiceModelSpec
  state?: VoiceModelState
  models: VoiceModelsApi
}) {
  const size = formatMegabytes(modelBytes(spec))
  const slot = (children: React.ReactNode) => (
    <div
      className="flex shrink-0 items-center gap-1"
      data-testid={`voice-model-${spec.id}`}
      data-state={state.state}
    >
      {children}
    </div>
  )
  if (state.state === 'downloading') {
    const frac = state.total > 0 ? state.received / state.total : 0
    return slot(
      <>
        <span className="text-3xs tabular-nums text-muted-foreground">
          {Math.floor(frac * 100)}%
        </span>
        <ProgressRing value={frac} />
        <Button
          size="icon"
          variant="ghost"
          className="size-6 text-muted-foreground"
          onClick={() => models.cancel(spec.id)}
          aria-label={`Cancel downloading ${spec.label}`}
        >
          <X className="size-3.5" />
        </Button>
      </>
    )
  }
  if (state.state === 'installed') {
    return slot(
      <>
        <span className="text-3xs text-muted-foreground">{size}</span>
        <Button
          size="icon"
          variant="ghost"
          className="size-6 text-muted-foreground"
          onClick={() => void models.remove(spec.id)}
          aria-label={`Delete ${spec.label}`}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </>
    )
  }
  const failed = state.state === 'failed'
  return slot(
    <Button
      size="sm"
      variant="outline"
      className={cn('h-6 px-2 text-xs', failed && 'text-destructive')}
      disabled={!models.snapshot}
      onClick={() => models.install(spec.id)}
      aria-label={`${failed ? 'Retry downloading' : 'Download'} ${spec.label}`}
      title={failed ? state.error : undefined}
    >
      <Download className="size-3" /> {failed ? 'Retry' : size}
    </Button>
  )
}

function ProgressRing({ value }: { value: number }) {
  const r = 6
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden>
      <circle cx="8" cy="8" r={r} fill="none" strokeWidth="2" className="stroke-muted" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - value)}
        className="stroke-primary transition-[stroke-dashoffset]"
      />
    </svg>
  )
}
