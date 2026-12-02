import { useState } from 'react'
import { AudioLines, Download, Mic, MicOff } from 'lucide-react'
import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { bytesToDownload, CORE_VOICE_MODELS, coreModelsInstalled, formatMegabytes } from '../shared'
import { VoiceModelRow } from './VoiceModelRow'
import type { VoiceModelsApi } from './voice-models'
import type { VoiceSessionStatus } from './voice-session'

const ACTIVITY_LABEL = {
  listening: 'Listening',
  'user-turn': 'Hearing you',
  waiting: 'Waiting for reply',
  speaking: 'Speaking'
} as const

function describe(enabled: boolean, status: VoiceSessionStatus | null, endKeyword: string): string {
  if (!enabled) return `Conversation mode: talk hands-free, end each turn with "${endKeyword}"`
  if (!status || status.phase === 'starting') return 'Starting voice (loading models)…'
  if (status.phase === 'error') return `Voice off: ${status.error ?? 'failed'}`
  const loop = status.loop
  const activity = loop ? ACTIVITY_LABEL[loop.activity] : 'Listening'
  const heard = loop?.buffer ? ` — "${loop.buffer}"` : ''
  return `${activity}${heard}. Click to turn conversation mode off.`
}

/**
 * The composer-footer toggle for conversation mode (the mic is open only while on).
 * Until the speech models are on this device it offers to download them instead.
 */
export function VoiceModeButton({
  enabled,
  status,
  onToggle,
  models,
  endKeyword = 'over'
}: {
  enabled: boolean
  status: VoiceSessionStatus | null
  onToggle: () => void
  /** With models missing (and not on), the button opens the download offer. */
  models?: VoiceModelsApi
  endKeyword?: string
}): React.JSX.Element {
  if (!enabled && models?.snapshot && !coreModelsInstalled(models.snapshot)) {
    return <VoiceSetupButton models={models} endKeyword={endKeyword} />
  }
  const label = describe(enabled, status, endKeyword)
  const failed = enabled && status?.phase === 'error'
  const speaking = enabled && status?.loop?.activity === 'speaking'
  const hearing = enabled && status?.loop?.activity === 'user-turn'
  const Icon = failed ? MicOff : speaking ? AudioLines : Mic
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid="voice-mode-toggle"
          data-voice-state={enabled ? (status?.phase ?? 'starting') : 'off'}
          data-voice-activity={status?.loop?.activity ?? ''}
          data-voice-error={failed ? (status?.error ?? '') : undefined}
          aria-pressed={enabled}
          aria-label={enabled ? 'Turn conversation mode off' : 'Turn conversation mode on'}
          onClick={onToggle}
          className={cn(
            'flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-colors',
            enabled
              ? failed
                ? 'bg-destructive/15 text-destructive'
                : 'bg-primary/15 text-foreground'
              : 'hover:bg-muted/60 hover:text-foreground'
          )}
        >
          <Icon className={cn('size-3', hearing && 'animate-pulse')} />
          {enabled && status?.phase === 'starting' && <span>…</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-80">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** The mic while the speech models are missing: a popover to download them. */
function VoiceSetupButton({
  models,
  endKeyword
}: {
  models: VoiceModelsApi
  endKeyword: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const missing = models.snapshot ? bytesToDownload(models.snapshot, CORE_VOICE_MODELS) : 0
  const downloading = CORE_VOICE_MODELS.some(
    (s) => models.snapshot?.[s.id]?.state === 'downloading'
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="voice-mode-toggle"
                data-voice-state="needs-models"
                aria-label="Set up conversation mode"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                <Mic className={cn('size-3', downloading && 'animate-pulse')} />
              </button>
            </PopoverTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-80">
          Conversation mode: talk hands-free. Needs the speech models first.
        </TooltipContent>
      </Tooltip>
      <PopoverContent side="top" align="end" className="w-80 space-y-3 text-xs">
        <div className="space-y-1">
          <div className="font-medium text-foreground">Conversation mode</div>
          <p className="text-muted-foreground">
            Talk to the agent hands-free and hear its replies (headphones). End each turn with
            &ldquo;{endKeyword}&rdquo;. Speech recognition runs on this computer, so it needs two
            models first.
          </p>
        </div>
        <div className="space-y-2">
          {CORE_VOICE_MODELS.map((spec) => (
            <VoiceModelRow key={spec.id} spec={spec} models={models} />
          ))}
        </div>
        {missing > 0 && !downloading && (
          <Button
            size="sm"
            className="w-full"
            data-testid="voice-setup-download"
            onClick={() => {
              for (const spec of CORE_VOICE_MODELS) models.install(spec.id)
            }}
          >
            <Download className="size-3.5" /> Download ({formatMegabytes(missing)})
          </Button>
        )}
        <p className="text-3xs text-muted-foreground">
          Manage voice models any time in Settings → Voice.
        </p>
      </PopoverContent>
    </Popover>
  )
}
