import { Download } from 'lucide-react'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@slayzone/ui'
import { bytesToDownload, CORE_VOICE_MODELS, coreModelsInstalled, formatMegabytes } from '../shared'
import { VoiceModelRow } from './VoiceModelRow'
import { VoiceOptions } from './VoiceOptions'
import { useVoiceModels } from './voice-models'

/**
 * Settings → Voice: the speech models on this device (an optional download) and the
 * voice that reads replies. Everything here stays on this device.
 */
export function VoiceSettingsSections(): React.JSX.Element {
  const models = useVoiceModels()
  if (!models.supported) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="voice-settings-unsupported">
        Conversation mode runs in the SlayZone desktop app, which keeps its speech models on your
        computer.
      </p>
    )
  }
  const snapshot = models.snapshot
  const missingCore = snapshot ? bytesToDownload(snapshot, CORE_VOICE_MODELS) : 0
  return (
    <div className="space-y-4" data-testid="voice-settings">
      <Card>
        <CardHeader>
          <CardTitle>Speech recognition</CardTitle>
          <CardDescription>
            {snapshot && coreModelsInstalled(snapshot)
              ? 'Installed. Conversation mode is available in every chat (the mic beside the composer).'
              : 'Conversation mode needs these two models on this computer. Your speech never leaves it.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {CORE_VOICE_MODELS.map((spec) => (
            <VoiceModelRow key={spec.id} spec={spec} models={models} />
          ))}
          {missingCore > 0 && (
            <Button
              size="sm"
              onClick={() => {
                for (const spec of CORE_VOICE_MODELS) models.install(spec.id)
              }}
              data-testid="voice-download-core"
            >
              <Download className="size-3.5" /> Download both ({formatMegabytes(missingCore)})
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Voice</CardTitle>
          <CardDescription>
            Which voice reads replies aloud. A local voice is one more download; a cloud voice uses
            your own key.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          <VoiceOptions models={models} />
        </CardContent>
      </Card>
    </div>
  )
}
