import { useRouter } from 'expo-router'
import { useHubFeeds } from '../../../hub-connections'
import { useHubSessions } from '../../../hub-sessions'
import { NotificationSettings } from '../../../push/NotificationSettings'
import { useSignOutHub } from '../../../push/PushProvider'
import { ADD_HUB } from '../../../routes'
import { SettingsScreen } from '../../../SettingsScreen'

/** `/settings` (the Settings tab): hubs (add, retry, sign out, computers), theme, about. */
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
    />
  )
}
