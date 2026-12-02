/** One voice model on this phone: what it does, size, and download / cancel / delete. */
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  formatMegabytes,
  modelBytes,
  type VoiceModelSpec,
  type VoiceModelState
} from '@slayzone/voice/shared'
import { useThemedStyles } from '../chat/styles'
import type { ChromeColors } from '../theme'
import { confirmDeleteVoiceModel } from '../ui-kit/confirm'
import type { PhoneVoiceModels } from './hooks'

const ROLE: Record<VoiceModelSpec['role'], string> = {
  vad: 'Hears when you speak',
  stt: 'Turns your speech into text',
  tts: 'Reads replies aloud'
}

export function VoiceModelRow({
  spec,
  models
}: {
  spec: VoiceModelSpec
  models: PhoneVoiceModels
}) {
  const { s } = useThemedStyles(makeStyles)
  const state: VoiceModelState = models.snapshot?.[spec.id] ?? { state: 'absent' }
  return (
    <View style={s.row} testID={`voice-model-${spec.id}`}>
      <View style={s.text}>
        <Text style={s.title}>
          {spec.label} <Text style={s.size}>{formatMegabytes(modelBytes(spec))}</Text>
        </Text>
        <Status spec={spec} state={state} s={s} />
      </View>
      <Action spec={spec} state={state} models={models} s={s} />
    </View>
  )
}

type Styles = ReturnType<typeof makeStyles>

function Status({ spec, state, s }: { spec: VoiceModelSpec; state: VoiceModelState; s: Styles }) {
  if (state.state === 'downloading') {
    const pct = state.total > 0 ? Math.floor((state.received / state.total) * 100) : 0
    return (
      <View style={s.progressWrap}>
        <View style={s.track}>
          <View style={[s.fill, { width: `${pct}%` }]} />
        </View>
        <Text style={s.meta}>
          Downloading… {formatMegabytes(state.received)} of {formatMegabytes(state.total)}
        </Text>
      </View>
    )
  }
  if (state.state === 'failed') return <Text style={s.error}>{state.error}</Text>
  return (
    <Text style={s.meta}>
      {ROLE[spec.role]}
      {state.state === 'installed' ? ' · on this phone' : ''}
    </Text>
  )
}

function Action({
  spec,
  state,
  models,
  s
}: {
  spec: VoiceModelSpec
  state: VoiceModelState
  models: PhoneVoiceModels
  s: Styles
}) {
  if (state.state === 'downloading') {
    return (
      <Pressable
        onPress={() => models.cancel(spec.id)}
        hitSlop={8}
        style={s.action}
        accessibilityRole="button"
        accessibilityLabel={`Cancel downloading ${spec.label}`}
      >
        <Text style={s.link}>Cancel</Text>
      </Pressable>
    )
  }
  if (state.state === 'installed') {
    return (
      <Pressable
        onPress={() => confirmDeleteVoiceModel(spec.label, () => void models.remove(spec.id))}
        hitSlop={8}
        style={s.action}
        accessibilityRole="button"
        accessibilityLabel={`Delete ${spec.label}`}
      >
        <Text style={s.destructive}>Delete</Text>
      </Pressable>
    )
  }
  return (
    <Pressable
      onPress={() => models.install(spec.id)}
      disabled={!models.snapshot}
      hitSlop={8}
      style={s.action}
      accessibilityRole="button"
      accessibilityLabel={`Download ${spec.label}`}
    >
      <Text style={s.link}>{state.state === 'failed' ? 'Retry' : 'Download'}</Text>
    </Pressable>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
    text: { flex: 1, gap: 4 },
    title: { fontSize: 15, color: t.foreground },
    size: { fontSize: 12, color: t.mutedForeground },
    meta: { fontSize: 12, color: t.mutedForeground },
    error: { fontSize: 12, color: t.destructive },
    progressWrap: { gap: 4 },
    track: { height: 4, borderRadius: 2, backgroundColor: t.muted, overflow: 'hidden' },
    fill: { height: 4, backgroundColor: t.primary },
    // A text button a finger can hit: 44pt tall.
    action: { minHeight: 44, justifyContent: 'center' },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' },
    destructive: { fontSize: 14, color: t.destructive, fontWeight: '500' }
  })
