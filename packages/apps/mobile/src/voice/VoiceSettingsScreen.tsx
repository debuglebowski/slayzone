/**
 * Settings → Voice: conversation mode on this phone. The speech models (an optional
 * download, kept on the phone), the voice that reads replies (a local model, or a cloud
 * voice with the user's own key, kept in the keychain). Desktop's counterpart is
 * Settings → Preferences → Voice.
 */
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  bytesToDownload,
  CORE_VOICE_MODELS,
  coreModelsInstalled,
  formatMegabytes,
  TTS_CATALOG,
  type TtsChoice,
  type VoiceSettings
} from '@slayzone/voice/shared'
import { useThemedStyles } from '../chat/styles'
import type { ChromeColors } from '../theme'
import { ScreenHeader } from '../artifacts/ScreenHeader'
import { Caption } from '../ui-kit/Chrome'
import { useVoiceModels } from './hooks'
import { VoiceModelRow } from './VoiceModelRow'
import { readCloudKeys, readVoiceSettings, saveVoiceSettings, setCloudKey } from './voice-prefs'

/** Settings stay a readable width on an iPad. */
const MAX_CONTENT_WIDTH = 720

export function VoiceSettingsScreen({ onBack }: { onBack?: () => void }) {
  const { s, theme } = useThemedStyles(makeStyles)
  const models = useVoiceModels()
  const [settings, setSettings] = useState<VoiceSettings>(readVoiceSettings)
  const [keySet, setKeySet] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [voiceDraft, setVoiceDraft] = useState(settings.elevenLabsVoiceId)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    readCloudKeys().then(
      (keys) => {
        if (!cancelled) setKeySet(Boolean(keys.elevenlabs))
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [])

  const save = (patch: Partial<VoiceSettings>) => setSettings(saveVoiceSettings(patch))
  const storeKey = (key: string) => {
    setError(null)
    setCloudKey('elevenlabs', key).then(
      () => {
        setKeySet(Boolean(key.trim()))
        setKeyDraft('')
      },
      (err: unknown) => setError(err instanceof Error ? err.message : String(err))
    )
  }

  if (!models.supported) {
    return (
      <View style={s.screen}>
        <ScreenHeader title="Voice" onBack={onBack} backLabel="Settings" />
        <Text style={[s.meta, s.pad]} testID="voice-unsupported">
          This version of the app has no voice engine yet. Update SlayZone to use conversation mode.
        </Text>
      </View>
    )
  }
  const snapshot = models.snapshot
  const missingCore = snapshot ? bytesToDownload(snapshot, CORE_VOICE_MODELS) : 0
  return (
    <View style={s.screen}>
      <ScreenHeader title="Voice" onBack={onBack} backLabel="Settings" />
      <ScrollView contentContainerStyle={s.list} testID="voice-settings">
        <Text style={s.intro}>
          Conversation mode: talk to a task’s agent hands-free and hear its replies, with
          headphones. End each turn with “{settings.endKeyword}”. Your speech is turned into text on
          this phone; the agent only ever gets text.
        </Text>

        <View style={s.sectionHead}>
          <Caption>Speech recognition</Caption>
        </View>
        <View style={s.card}>
          <Text style={s.meta}>
            {snapshot && coreModelsInstalled(snapshot)
              ? 'Installed. The mic beside the message box starts conversation mode.'
              : 'Conversation mode needs these two models on this phone. Downloads continue in the background; Wi-Fi recommended.'}
          </Text>
          {CORE_VOICE_MODELS.map((spec) => (
            <VoiceModelRow key={spec.id} spec={spec} models={models} />
          ))}
          {missingCore > 0 ? (
            <Pressable
              onPress={() => {
                for (const spec of CORE_VOICE_MODELS) models.install(spec.id)
              }}
              style={s.primary}
              accessibilityRole="button"
              testID="voice-download-core"
            >
              <Text style={s.primaryText}>Download both ({formatMegabytes(missingCore)})</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={s.sectionHead}>
          <Caption>Voice</Caption>
        </View>
        <View style={s.card}>
          {TTS_CATALOG.map((entry) => {
            const selected = settings.tts === entry.id
            return (
              <View key={entry.id} style={s.choiceBlock}>
                <Pressable
                  onPress={() => save({ tts: entry.id as TtsChoice })}
                  style={[s.choice, selected && s.choiceSelected]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  testID={`voice-choice-${entry.id}`}
                >
                  <View style={s.choiceLabel}>
                    <Text style={selected ? s.choiceTextSelected : s.choiceText}>
                      {entry.label}
                    </Text>
                    <Text style={s.meta}>
                      {entry.kind === 'local' ? 'On this phone' : 'Cloud'} · {entry.detail}
                    </Text>
                  </View>
                  <Text style={s.meta}>{selected ? '✓' : ''}</Text>
                </Pressable>
                {selected && entry.kind === 'local' ? (
                  <VoiceModelRow spec={entry.model} models={models} />
                ) : null}
              </View>
            )
          })}
          {settings.tts === 'elevenlabs' ? (
            <View style={s.cloud}>
              <Text style={s.meta}>
                API key {keySet ? '(stored in this phone’s keychain)' : '(not set)'}
              </Text>
              <View style={s.keyRow}>
                <TextInput
                  value={keyDraft}
                  onChangeText={setKeyDraft}
                  placeholder={keySet ? 'Replace key…' : 'xi-api-key'}
                  placeholderTextColor={theme.mutedForeground}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={s.input}
                  accessibilityLabel="ElevenLabs API key"
                />
                <Pressable
                  onPress={() => storeKey(keyDraft)}
                  disabled={!keyDraft.trim()}
                  style={s.action}
                  accessibilityRole="button"
                >
                  <Text style={[s.link, !keyDraft.trim() && s.off]}>Save</Text>
                </Pressable>
                {keySet ? (
                  <Pressable
                    onPress={() => storeKey('')}
                    style={s.action}
                    accessibilityRole="button"
                  >
                    <Text style={s.destructive}>Clear</Text>
                  </Pressable>
                ) : null}
              </View>
              <TextInput
                value={voiceDraft}
                onChangeText={setVoiceDraft}
                onEndEditing={() => {
                  if (voiceDraft.trim() !== settings.elevenLabsVoiceId) {
                    save({ elevenLabsVoiceId: voiceDraft.trim() })
                  }
                }}
                placeholder="Voice id (optional)"
                placeholderTextColor={theme.mutedForeground}
                autoCapitalize="none"
                autoCorrect={false}
                style={s.input}
                accessibilityLabel="ElevenLabs voice id"
              />
              <Text style={s.meta}>
                Replies are sent to ElevenLabs to be spoken. Your speech stays on this phone.
              </Text>
            </View>
          ) : null}
          {error ? <Text style={s.error}>{error}</Text> : null}
        </View>
      </ScrollView>
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.background },
    pad: { padding: 16 },
    list: {
      width: '100%',
      maxWidth: MAX_CONTENT_WIDTH,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingBottom: 40,
      gap: 8
    },
    intro: { fontSize: 13, color: t.mutedForeground, paddingHorizontal: 4, paddingTop: 12 },
    sectionHead: { paddingHorizontal: 4, paddingTop: 14 },
    card: {
      backgroundColor: t.surface1,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 8
    },
    meta: { fontSize: 12, color: t.mutedForeground },
    error: { fontSize: 12, color: t.destructive },
    primary: {
      minHeight: 44,
      borderRadius: 10,
      backgroundColor: t.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 4
    },
    primaryText: { fontSize: 15, fontWeight: '600', color: t.primaryForeground },
    choiceBlock: { gap: 4 },
    choice: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6
    },
    choiceLabel: { flexShrink: 1, gap: 2 },
    choiceSelected: { backgroundColor: t.accent },
    choiceText: { fontSize: 15, color: t.mutedForeground },
    choiceTextSelected: { fontSize: 15, color: t.accentForeground, fontWeight: '600' },
    cloud: { gap: 8, paddingTop: 4 },
    keyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    input: {
      flex: 1,
      minHeight: 40,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.input,
      paddingHorizontal: 10,
      fontSize: 15,
      color: t.foreground
    },
    action: { minHeight: 44, justifyContent: 'center' },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' },
    destructive: { fontSize: 14, color: t.destructive, fontWeight: '500' },
    off: { opacity: 0.4 }
  })
