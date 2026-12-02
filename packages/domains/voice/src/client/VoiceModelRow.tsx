import { Download, Trash2, X } from 'lucide-react'
import { Button, cn } from '@slayzone/ui'
import { formatMegabytes, modelBytes, type VoiceModelSpec, type VoiceModelState } from '../shared'
import type { VoiceModelsApi } from './voice-models'

const ROLE: Record<VoiceModelSpec['role'], string> = {
  vad: 'Hears when you speak',
  stt: 'Turns your speech into text',
  tts: 'Reads replies aloud'
}

/** One model: what it does, its size, and download / cancel / delete with progress. */
export function VoiceModelRow({
  spec,
  models,
  className
}: {
  spec: VoiceModelSpec
  models: VoiceModelsApi
  className?: string
}): React.JSX.Element {
  const state: VoiceModelState = models.snapshot?.[spec.id] ?? { state: 'absent' }
  const size = formatMegabytes(modelBytes(spec))
  return (
    <div
      className={cn('flex items-center gap-3', className)}
      data-testid={`voice-model-${spec.id}`}
      data-state={state.state}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm text-foreground">{spec.label}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{size}</span>
        </div>
        <ModelStatus spec={spec} state={state} />
      </div>
      <ModelAction spec={spec} state={state} models={models} />
    </div>
  )
}

function ModelStatus({ spec, state }: { spec: VoiceModelSpec; state: VoiceModelState }) {
  if (state.state === 'downloading') {
    const pct = state.total > 0 ? Math.floor((state.received / state.total) * 100) : 0
    return (
      <div className="space-y-0.5">
        <div className="h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <div className="text-xs text-muted-foreground">
          Downloading… {formatMegabytes(state.received)} of {formatMegabytes(state.total)}
        </div>
      </div>
    )
  }
  if (state.state === 'failed') {
    return <div className="text-xs text-destructive">{state.error}</div>
  }
  return (
    <div className="text-xs text-muted-foreground">
      {ROLE[spec.role]}
      {state.state === 'installed' ? ' · on this device' : ''}
    </div>
  )
}

function ModelAction({
  spec,
  state,
  models
}: {
  spec: VoiceModelSpec
  state: VoiceModelState
  models: VoiceModelsApi
}) {
  if (state.state === 'downloading') {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-7"
        onClick={() => models.cancel(spec.id)}
        aria-label={`Cancel downloading ${spec.label}`}
      >
        <X className="size-3.5" /> Cancel
      </Button>
    )
  }
  if (state.state === 'installed') {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-muted-foreground"
        onClick={() => void models.remove(spec.id)}
        aria-label={`Delete ${spec.label}`}
      >
        <Trash2 className="size-3.5" /> Delete
      </Button>
    )
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7"
      disabled={!models.snapshot}
      onClick={() => models.install(spec.id)}
      aria-label={`Download ${spec.label}`}
    >
      <Download className="size-3.5" /> {state.state === 'failed' ? 'Retry' : 'Download'}
    </Button>
  )
}
