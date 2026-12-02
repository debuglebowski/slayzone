import Constants from 'expo-constants'
import type { ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { type HubFeed, hubProblem } from './hub-board'
import type { HubSession } from './hub-session'
import { HubDetails } from './hubs/HubDetails'
import { type ChromeColors, useTheme, useThemeVariant } from './theme'
import { Caption } from './ui-kit/Chrome'
import { AboutUpdate } from './updates/AboutUpdate'
import { confirmExitDemo, confirmSignOut } from './ui-kit/confirm'

/** Settings stay a readable width on an iPad. */
const MAX_CONTENT_WIDTH = 720

/**
 * The Settings tab, like desktop's Settings:
 *
 * - Hubs (desktop's Connections): the hubs this app is signed in to, in sign-in order,
 *   each with its connection, who the app is signed in as there, its computers (live),
 *   Retry while it can't be reached, and Sign out (which removes it: its tasks and agents
 *   leave every list, its bearer and the theme kept from it are forgotten) once the user
 *   confirms. Add a hub opens the sign-in screen. The demo hub (`HubSession.inProcess`)
 *   shows as the demo, with Exit demo instead of Sign out (both go through `onSignOut`,
 *   which closes the demo for its hub).
 * - Notifications (`notifications`, given by the route: `push/NotificationSettings`):
 *   iOS permission, one per agent or a summary, and per hub which kinds it sends.
 * - Voice (`onVoice`): conversation mode on this phone — its downloadable models and
 *   the voice replies are read in (`voice/VoiceSettingsScreen`).
 * - Appearance: the theme is the first hub's (desktop's Appearance settings there); the
 *   demo's is the default.
 * - About: the app's version, the over-the-air update it runs, and Restart to update
 *   once a newer one has downloaded (`updates/`).
 *
 * A project's folders and computer are its settings (the project switcher's ⋯).
 */
export function SettingsScreen({
  feeds,
  sessions,
  onAdd,
  onSignOut,
  onRetry,
  notifications,
  onVoice
}: {
  feeds: readonly HubFeed[]
  sessions: readonly HubSession[]
  onAdd: () => void
  onSignOut: (hubId: string) => void
  /** Reconnect to a hub that can't be reached (or reload one that failed). */
  onRetry: (hubId: string) => void
  /** Settings → Notifications; absent in screens without push (tests). */
  notifications?: ReactNode
  /** Opens Settings → Voice; absent where the app has no voice engine. */
  onVoice?: () => void
}) {
  const theme = useTheme()
  const variant = useThemeVariant()
  const styles = makeStyles(theme)
  const themeFeed = feeds[0]
  const themeFromDemo =
    themeFeed !== undefined &&
    sessions.some((s) => s.entry.id === themeFeed.hub.id && s.inProcess !== undefined)
  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.headerTitle} accessibilityRole="header">
          Settings
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.list}>
        <View style={styles.sectionHead}>
          <Caption>Hubs</Caption>
          <Pressable
            onPress={onAdd}
            hitSlop={8}
            style={styles.action}
            accessibilityRole="button"
            testID="add-hub"
          >
            <Text style={styles.link}>＋ Add a hub</Text>
          </Pressable>
        </View>
        {feeds.map((item, index) => {
          const status = statusOf(item)
          const session = sessions.find((s) => s.entry.id === item.hub.id)
          const demo = session?.inProcess !== undefined
          const name = item.hub.label
          const problem = hubProblem(item)
          return (
            <View key={item.hub.id} testID={`hub-${item.hub.id}`} style={styles.card}>
              <View style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{demo ? 'SlayZone demo' : name}</Text>
                  <Text style={styles.rowMeta}>
                    {demo
                      ? 'Sample data inside the app — nothing is sent anywhere'
                      : index === 0
                        ? `${status} · theme from this hub`
                        : status}
                  </Text>
                </View>
                {problem && !demo ? (
                  <Pressable
                    onPress={() => onRetry(item.hub.id)}
                    hitSlop={8}
                    style={styles.action}
                    accessibilityRole="button"
                    accessibilityLabel={`Retry ${name}`}
                  >
                    <Text style={styles.link}>Retry</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() =>
                    demo
                      ? confirmExitDemo(() => onSignOut(item.hub.id))
                      : confirmSignOut(name, () => onSignOut(item.hub.id))
                  }
                  hitSlop={8}
                  style={styles.action}
                  accessibilityRole="button"
                  accessibilityLabel={demo ? 'Exit demo' : `Sign out of ${name}`}
                >
                  <Text style={styles.destructive}>{demo ? 'Exit demo' : 'Sign out'}</Text>
                </Pressable>
              </View>
              {session ? <HubDetails session={session} /> : null}
            </View>
          )
        })}

        {notifications ? (
          <>
            <View style={styles.sectionHead}>
              <Caption>Notifications</Caption>
            </View>
            {notifications}
          </>
        ) : null}

        {onVoice ? (
          <>
            <View style={styles.sectionHead}>
              <Caption>Voice</Caption>
            </View>
            <Pressable
              onPress={onVoice}
              style={styles.card}
              accessibilityRole="button"
              testID="settings-voice"
            >
              <View style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>Conversation mode</Text>
                  <Text style={styles.rowMeta}>
                    Talk to an agent hands-free. Speech models download on demand.
                  </Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </View>
            </Pressable>
          </>
        ) : null}

        <View style={styles.sectionHead}>
          <Caption>Appearance</Caption>
        </View>
        <View style={styles.card}>
          <Text style={styles.rowTitle}>{variant === 'dark' ? 'Dark' : 'Light'} appearance</Text>
          <Text style={styles.rowMeta}>
            {themeFromDemo
              ? "The demo uses SlayZone's default look."
              : themeFeed
                ? `Matches the theme picked in SlayZone on your computer (Settings → Appearance) for ${themeFeed.hub.label}.`
                : "SlayZone's default look, light or dark like your device."}
          </Text>
        </View>

        <View style={styles.sectionHead}>
          <Caption>About</Caption>
        </View>
        <View style={styles.card}>
          <Text style={styles.rowTitle}>SlayZone {Constants.expoConfig?.version ?? ''}</Text>
          <AboutUpdate />
          <Text style={styles.rowMeta}>
            To change a project's folders or computer, tap the project name on the Board, then ⋯
            beside the project.
          </Text>
        </View>
      </ScrollView>
    </View>
  )
}

function statusOf(feed: HubFeed): string {
  const problem = hubProblem(feed)
  if (problem?.kind === 'unreachable') return "Can't reach"
  if (problem?.kind === 'failed') return problem.message
  return feed.connection?.status === 'open' ? 'Connected' : 'Connecting…'
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.background },
    header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 },
    headerTitle: { fontSize: 24, fontWeight: '700', color: t.foreground },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' },
    destructive: { fontSize: 14, color: t.destructive, fontWeight: '500' },
    // A text button a finger can hit: 44pt tall.
    action: { minHeight: 44, justifyContent: 'center' },
    list: {
      width: '100%',
      maxWidth: MAX_CONTENT_WIDTH,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingBottom: 40,
      gap: 8
    },
    sectionHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 4,
      paddingTop: 14
    },
    card: {
      backgroundColor: t.surface1,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 6
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    rowText: { flex: 1 },
    rowTitle: { fontSize: 16, color: t.foreground },
    rowMeta: { fontSize: 12, color: t.mutedForeground, marginTop: 2 },
    chevron: { fontSize: 22, color: t.mutedForeground }
  })
