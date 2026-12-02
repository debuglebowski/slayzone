import { VoiceSettingsSections } from '@slayzone/voice/client'
import { SettingsTabIntro } from './SettingsTabIntro'

/** Settings → Preferences → Voice: this device's speech models and reply voice. */
export function VoiceSettingsTab() {
  return (
    <div className="space-y-6">
      <SettingsTabIntro
        title="Voice"
        description="Conversation mode lets you talk to a chat's agent hands-free and hear its replies. The speech models are an optional download that stays on this computer."
      />
      <VoiceSettingsSections />
    </div>
  )
}
