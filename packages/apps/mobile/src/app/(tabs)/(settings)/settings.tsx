import { useRouter } from 'expo-router'
import { useHubFeeds } from '../../../hub-connections'
import { useHubSessions } from '../../../hub-sessions'
import { NotificationSettings } from '../../../push/NotificationSettings'
import { useSignOutHub } from '../../../push/PushProvider'
import { ADD_HUB, VOICE_SETTINGS } from '../../../routes'
import { SettingsScreen } from '../../../SettingsScreen'
import { SlayzoneVoice } from '../../../../modules/slayzone-voice'

/** `/settings` (the Settings tab): hubs (add, retry, sign out, computers), voice, theme, about. */
export default function SettingsRoute() {
  const { feeds, retry } = useHubFeeds()
  const { sessions = [] } = useHubSessions()
  const signOut = useSignOutHub()
  const router = useRouter()
  return (
    <SettingsScreen
      feeds={feeds}
      sessions={sessions}
      onAdd={() => router.push(ADD_HUB)}
      onSignOut={signOut}
      onRetry={retry}
      notifications={<NotificationSettings sessions={sessions} />}
      onVoice={SlayzoneVoice ? () => router.push(VOICE_SETTINGS) : undefined}
    />
  )
}
