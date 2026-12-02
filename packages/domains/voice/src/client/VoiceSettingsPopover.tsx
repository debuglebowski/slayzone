import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { VoiceOptions } from './VoiceOptions'
import { useVoiceModels } from './voice-models'

/**
 * Conversation mode's voice options, beside the mic toggle (the same editor as
 * Settings → Voice, models included).
 */
export function VoiceSettingsPopover(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const models = useVoiceModels()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Voice settings"
                data-testid="voice-settings"
                className="flex items-center px-1 py-0.5 rounded-md transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                <SlidersHorizontal className="size-3" />
              </button>
            </PopoverTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">Voice settings</TooltipContent>
      </Tooltip>
      <PopoverContent side="top" align="end" className="w-80 space-y-2 text-xs">
        <div className="font-medium text-foreground">Voice</div>
        {open && <VoiceOptions models={models} />}
      </PopoverContent>
    </Popover>
  )
}
