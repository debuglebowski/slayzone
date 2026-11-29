/**
 * Settings → Notifications: whether iOS lets SlayZone notify (with the way to change
 * it), how notifications are shown — one per agent or one summary, the phone's choice,
 * written to every hub — and, per hub, which kinds it sends: an agent ready for review,
 * an agent that hit an error. The demo hub sends none.
 */
import type { PushStyle } from '@slayzone/push'
import { HubScope } from '@slayzone/transport/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { AppState, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native'
import { useHubFeeds } from '../hub-connections'
import type { HubSession } from '../hub-session'
import { type ChromeColors, useTheme } from '../theme'
import { useTRPC, useTRPCClient } from '../trpc'
import { Pill } from '../ui-kit/Chrome'
import { usePushSettings } from './PushProvider'
import type { PushPermission } from './push-controller'

const STYLES: ReadonlyArray<{ style: PushStyle; label: string }> = [
  { style: 'each', label: 'Each agent' },
  { style: 'summary', label: 'Summary' }
]

export function NotificationSettings({ sessions }: { sessions: readonly HubSession[] }) {
  const styles = makeStyles(useTheme())
  const { device, resync } = usePushSettings()
  const { clientFor } = useHubFeeds()
  const real = sessions.filter((s) => s.inProcess === undefined)
  const [permission, setPermission] = useState<PushPermission | null>(null)
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [style, setStyle] = useState<PushStyle | null>(null)

  useEffect(() => {
    const read = () =>
      void device
        .permission()
        .then(setPermission)
        .catch(() => undefined)
    read()
    void device
      .deviceId()
      .then(setDeviceId)
      .catch(() => undefined)
    // Back from iOS Settings: read it again.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') read()
    })
    return () => sub.remove()
  }, [device])

  const allow = () =>
    void device
      .request()
      .then((granted) => {
        setPermission(granted ? 'granted' : 'denied')
        if (granted) resync()
      })
      .catch(() => undefined)

  const chooseStyle = (next: PushStyle) => {
    if (!deviceId) return
    setStyle(next)
    for (const s of real) {
      let client: ReturnType<typeof clientFor>
      try {
        client = clientFor(s.entry.id)
      } catch {
        continue
      }
      // Best effort: a hub that misses it keeps its style until the next change.
      void client.push.setPrefs.mutate({ deviceId, style: next }).catch(() => undefined)
    }
  }

  return (
    <View style={styles.card} testID="notification-settings">
      {permission === 'granted' ? null : (
        <View style={styles.row}>
          <Text style={styles.meta}>
            {permission === 'denied'
              ? 'Notifications are off for SlayZone in iOS Settings.'
              : 'Allow notifications to hear when an agent is ready for review.'}
          </Text>
          {permission === null ? null : (
            <Pressable
              accessibilityRole="button"
              style={styles.action}
              onPress={permission === 'denied' ? () => void Linking.openSettings() : allow}
            >
              <Text style={styles.link}>{permission === 'denied' ? 'Open Settings' : 'Allow'}</Text>
            </Pressable>
          )}
        </View>
      )}
      <View style={styles.row}>
        <Text style={styles.label}>Show</Text>
        <View style={styles.pills}>
          {STYLES.map((o) => (
            <Pill
              key={o.style}
              label={o.label}
              active={(style ?? 'each') === o.style}
              accessibilityRole="tab"
              testID={`push-style-${o.style}`}
              onPress={deviceId && real.length > 0 ? () => chooseStyle(o.style) : undefined}
            />
          ))}
        </View>
      </View>
      {deviceId
        ? real.map((s) => (
            <HubScope key={s.entry.id} hubId={s.entry.id}>
              <HubNotifications
                session={s}
                deviceId={deviceId}
                showName={real.length > 1}
                onStyle={(hubStyle) => setStyle((current) => current ?? hubStyle)}
              />
            </HubScope>
          ))
        : null}
    </View>
  )
}

function HubNotifications({
  session,
  deviceId,
  showName,
  onStyle
}: {
  session: HubSession
  deviceId: string
  showName: boolean
  onStyle: (style: PushStyle) => void
}) {
  const styles = makeStyles(useTheme())
  const trpc = useTRPC()
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const status = useQuery(trpc.push.status.queryOptions({ deviceId }, { retry: 1 }))
  const device = status.data?.device ?? null
  const hubStyle = device?.style
  useEffect(() => {
    if (hubStyle) onStyle(hubStyle)
  }, [hubStyle, onStyle])

  const set = (prefs: { ready?: boolean; errors?: boolean }) => {
    queryClient.setQueryData(trpc.push.status.queryKey({ deviceId }), (old) =>
      old?.device ? { ...old, device: { ...old.device, ...prefs } } : old
    )
    void client.push.setPrefs
      .mutate({ deviceId, ...prefs })
      .catch(() => undefined)
      .then(() => queryClient.invalidateQueries(trpc.push.status.queryFilter()))
  }

  let body
  if (status.error)
    body = (
      <Text style={styles.meta}>This hub can't send notifications yet: update SlayZone on it.</Text>
    )
  else if (!status.data) body = null
  else if (!status.data.enabled)
    body = <Text style={styles.meta}>Notifications are turned off on this hub.</Text>
  else if (!device)
    body = <Text style={styles.meta}>Not set up yet: allow notifications above.</Text>
  else
    body = (
      <>
        <Toggle
          label="Ready for review"
          value={device.ready}
          onChange={(ready) => set({ ready })}
          testID={`push-ready-${session.entry.id}`}
        />
        <Toggle
          label="Errors"
          value={device.errors}
          onChange={(errors) => set({ errors })}
          testID={`push-errors-${session.entry.id}`}
        />
      </>
    )

  return (
    <View style={styles.hub}>
      {showName ? <Text style={styles.hubName}>{session.entry.label}</Text> : null}
      {body}
    </View>
  )
}

function Toggle({
  label,
  value,
  onChange,
  testID
}: {
  label: string
  value: boolean
  onChange: (value: boolean) => void
  testID: string
}) {
  const styles = makeStyles(useTheme())
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} testID={testID} />
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: t.surface1,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      paddingHorizontal: 14,
      paddingVertical: 6,
      gap: 2
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 44
    },
    pills: { flexDirection: 'row', gap: 6 },
    label: { fontSize: 16, color: t.foreground },
    meta: { fontSize: 13, color: t.mutedForeground, flexShrink: 1 },
    hub: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border,
      paddingTop: 4
    },
    hubName: { fontSize: 12, color: t.mutedForeground, marginTop: 6 },
    action: { minHeight: 44, justifyContent: 'center' },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' }
  })
