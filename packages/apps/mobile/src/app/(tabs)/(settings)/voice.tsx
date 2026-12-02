import { useRouter } from 'expo-router'
import { SETTINGS } from '../../../routes'
import { VoiceSettingsScreen } from '../../../voice/VoiceSettingsScreen'

/** `/voice` (in the Settings tab): conversation mode's models and voice on this phone. */
export default function VoiceSettingsRoute() {
  const router = useRouter()
  return (
    <VoiceSettingsScreen
      onBack={() => (router.canGoBack() ? router.back() : router.replace(SETTINGS))}
    />
  )
}
