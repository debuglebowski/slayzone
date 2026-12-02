/**
 * Conversation mode in a chat's composer: the mic beside ＋ (on/off; the mic is open
 * only while on), and the line above the input saying what the session is doing. Until
 * the speech models are on this phone the mic offers to download them instead. The
 * desktop counterpart is `@slayzone/voice/client`'s `VoiceModeButton`.
 */
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  bytesToDownload,
  CORE_VOICE_MODELS,
  coreModelsInstalled,
  formatMegabytes,
  type VoiceSessionStatus
} from '@slayzone/voice/shared'
import { useThemedStyles } from '../chat/styles'
import type { ChromeColors } from '../theme'
import { BottomSheet } from '../ui-kit/Chrome'
import type { PhoneVoiceMode } from './hooks'
import { VoiceModelRow } from './VoiceModelRow'

/** 40pt drawn, 44pt+ to a finger (as the composer's other buttons). */
const BUTTON_SLOP = 4

const ACTIVITY_LABEL = {
  listening: 'Listening',
  'user-turn': 'Hearing you',
  waiting: 'Waiting for the reply',
  speaking: 'Speaking'
} as const

/** What the session is doing, in a line; null when off. */
export function voiceStatusLine(
  enabled: boolean,
  status: VoiceSessionStatus | null,
  endKeyword: string
): string | null {
  if (!enabled) return null
  if (!status || status.phase === 'starting') return 'Starting voice (loading models)…'
  if (status.phase === 'error') return `Voice off: ${status.error ?? 'failed'}`
  const loop = status.loop
  const activity = loop ? ACTIVITY_LABEL[loop.activity] : 'Listening'
  const heard = loop?.buffer ? ` — “${loop.buffer}”` : ''
  return `${activity}${heard} · end with “${endKeyword}”`
}

export function VoiceModeButton({
  voice,
  endKeyword,
  onOpenSettings,
  floating
}: {
  voice: PhoneVoiceMode
  endKeyword: string
  /** Settings → Voice (from the download sheet). */
  onOpenSettings?: () => void
  /** In the floating capsule: no fill of its own. */
  floating: boolean
}) {
  const { s } = useThemedStyles(makeStyles)
  const [sheet, setSheet] = useState(false)
  const snapshot = voice.models.snapshot
  const needsModels = !voice.enabled && snapshot !== null && !coreModelsInstalled(snapshot)
  const failed = voice.enabled && voice.status?.phase === 'error'
  const downloading = CORE_VOICE_MODELS.some((m) => snapshot?.[m.id]?.state === 'downloading')
  const missing = snapshot ? bytesToDownload(snapshot, CORE_VOICE_MODELS) : 0
  return (
    <>
      <Pressable
        onPress={needsModels ? () => setSheet(true) : voice.toggle}
        hitSlop={BUTTON_SLOP}
        style={[
          s.button,
          voice.enabled ? (failed ? s.failed : s.on) : floating ? s.plain : s.idle,
          downloading && s.busy
        ]}
        accessibilityRole="button"
        accessibilityLabel={
          needsModels
            ? 'Set up conversation mode'
            : voice.enabled
              ? 'Turn conversation mode off'
              : 'Turn conversation mode on'
        }
        accessibilityState={{ selected: voice.enabled }}
        testID="voice-mode-toggle"
      >
        <Text style={voice.enabled && !failed ? s.iconOn : s.icon}>🎙</Text>
      </Pressable>
      {needsModels || sheet ? (
        <BottomSheet visible={sheet} onClose={() => setSheet(false)} testID="voice-setup-sheet">
          <View style={s.sheetBody}>
            <Text style={s.title}>Conversation mode</Text>
            <Text style={s.meta}>
              Talk to the agent hands-free and hear its replies (headphones). End each turn with “
              {endKeyword}”. Your speech is turned into text on this phone, so it needs two models
              first. Downloads continue in the background; Wi-Fi recommended.
            </Text>
            {CORE_VOICE_MODELS.map((spec) => (
              <VoiceModelRow key={spec.id} spec={spec} models={voice.models} />
            ))}
            {missing > 0 && !downloading ? (
              <Pressable
                onPress={() => {
                  for (const spec of CORE_VOICE_MODELS) voice.models.install(spec.id)
                }}
                style={s.primary}
                accessibilityRole="button"
                testID="voice-setup-download"
              >
                <Text style={s.primaryText}>Download ({formatMegabytes(missing)})</Text>
              </Pressable>
            ) : null}
            {snapshot && coreModelsInstalled(snapshot) ? (
              <Pressable
                onPress={() => {
                  setSheet(false)
                  voice.toggle()
                }}
                style={s.primary}
                accessibilityRole="button"
                testID="voice-setup-start"
              >
                <Text style={s.primaryText}>Start conversation mode</Text>
              </Pressable>
            ) : null}
            {onOpenSettings ? (
              <Pressable
                onPress={() => {
                  setSheet(false)
                  onOpenSettings()
                }}
                style={s.action}
                accessibilityRole="button"
              >
                <Text style={s.link}>Voice settings</Text>
              </Pressable>
            ) : null}
          </View>
        </BottomSheet>
      ) : null}
    </>
  )
}

/** The line above the input while conversation mode is on. */
export function VoiceStatusBanner({
  voice,
  endKeyword
}: {
  voice: PhoneVoiceMode
  endKeyword: string
}) {
  const { s } = useThemedStyles(makeStyles)
  const line = voiceStatusLine(voice.enabled, voice.status, endKeyword)
  if (!line) return null
  const failed = voice.status?.phase === 'error'
  return (
    <View style={s.banner} testID="voice-status">
      <Text
        style={failed ? s.bannerError : s.bannerText}
        numberOfLines={2}
        accessibilityLiveRegion="polite"
      >
        {line}
      </Text>
      <Pressable
        onPress={voice.toggle}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Turn conversation mode off"
      >
        <Text style={s.link}>{failed ? 'Close' : 'Stop'}</Text>
      </Pressable>
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    button: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center'
    },
    idle: { backgroundColor: t.surface2 },
    plain: { backgroundColor: 'transparent' },
    on: { backgroundColor: t.primary },
    failed: { backgroundColor: t.destructive },
    busy: { opacity: 0.6 },
    icon: { fontSize: 17, color: t.foreground },
    iconOn: { fontSize: 17, color: t.primaryForeground },
    sheetBody: { gap: 10, paddingHorizontal: 4 },
    title: { fontSize: 17, fontWeight: '600', color: t.foreground },
    meta: { fontSize: 13, color: t.mutedForeground },
    primary: {
      minHeight: 44,
      borderRadius: 10,
      backgroundColor: t.primary,
      alignItems: 'center',
      justifyContent: 'center'
    },
    primaryText: { fontSize: 15, fontWeight: '600', color: t.primaryForeground },
    action: { minHeight: 44, justifyContent: 'center', alignItems: 'center' },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 6
    },
    bannerText: { flex: 1, fontSize: 13, color: t.mutedForeground },
    bannerError: { flex: 1, fontSize: 13, color: t.destructive }
  })
