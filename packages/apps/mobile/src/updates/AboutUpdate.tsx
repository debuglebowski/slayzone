import * as Updates from 'expo-updates'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { type ChromeColors, useTheme } from '../theme'
import { describeRunning } from './app-updates'

/**
 * Settings → About: which code is running (built in, or an over-the-air update) and,
 * once an update has downloaded, a button that restarts into it.
 */
export function AboutUpdate() {
  const styles = makeStyles(useTheme())
  const { currentlyRunning, isUpdatePending, isRestarting } = Updates.useUpdates()
  return (
    <View style={styles.row}>
      <Text style={styles.meta}>
        {describeRunning({
          isEnabled: Updates.isEnabled,
          isEmbeddedLaunch: currentlyRunning.isEmbeddedLaunch,
          updateId: currentlyRunning.updateId,
          createdAt: currentlyRunning.createdAt
        })}
      </Text>
      {isUpdatePending ? (
        <Pressable
          accessibilityRole="button"
          disabled={isRestarting}
          onPress={() => void Updates.reloadAsync().catch(() => undefined)}
          style={styles.action}
        >
          <Text style={styles.link}>{isRestarting ? 'Restarting…' : 'Restart to update'}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    meta: { fontSize: 13, color: t.mutedForeground, flexShrink: 1 },
    action: { minHeight: 44, justifyContent: 'center' },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' }
  })
