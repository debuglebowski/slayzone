import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { type ChromeColors, useTheme } from '../theme'
import { useTRPC, useTRPCClient } from '../trpc'
import { holderOf, type ViewAsk, waitedFor } from './view-asks'

/** The answer that won, when another one beat this phone's to the question. */
export interface WinningAnswer {
  text: string
  author: ViewAsk['ask']['author']
}

/** The hub refused a second answer: the first answer wins (`reports.add` → CONFLICT). */
export function isAlreadyAnswered(error: unknown): boolean {
  return (error as { data?: { code?: string } } | null)?.data?.code === 'CONFLICT'
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * One open question as the phone deals it: big enough to decide from — its task and
 * how long the agent has waited, who holds it (if an orchestrator or another agent
 * does), the question, its context and the artifacts it points to — and big answers:
 * each option the agent offered (title and description) as a button, and the user's
 * own words (typed, or spoken with the keyboard's dictation). The answer is written to
 * the question's hub (`reports.add`, the same record desktop answers with, so the
 * desktop card updates too) and delivered into the asking agent's session there.
 *
 * Another answer may land first (a teammate, the desktop, an orchestrator): the hub
 * refuses this one, and the card says who won and with what (`onAnswered` /
 * `onAlreadyAnswered`). A question the agent asked with its own tool is answered in its
 * session: the card opens the task instead.
 *
 * Must sit inside the question's hub's `HubScope`.
 */
export function AskCard({
  row,
  hubLabel,
  now,
  onAnswered,
  onAlreadyAnswered,
  onOpenTask
}: {
  row: ViewAsk
  /** The hub's name, when several hubs are signed in; null = don't say. */
  hubLabel: string | null
  now: number
  onAnswered: (row: ViewAsk, text: string, delivered: boolean) => void
  onAlreadyAnswered: (row: ViewAsk, winner: WinningAnswer | null) => void
  onOpenTask: (row: ViewAsk) => void
}) {
  const theme = useTheme()
  const styles = makeStyles(theme)
  const trpc = useTRPC()
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const [own, setOwn] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const { ask } = row
  const fromHook = ask.source === 'hook'
  const holder = holderOf(ask)
  const reload = () => void queryClient.invalidateQueries(trpc.reports.asks.queryFilter())

  const answer = (text: string): void => {
    if (sending !== null || text === '') return
    setSending(text)
    client.reports.add
      .mutate({ taskId: ask.taskId, report: { type: 'answer', ref: ask.id, text } })
      .then((result) => onAnswered(row, text, result.delivered))
      .catch(async (error: unknown) => {
        if (!isAlreadyAnswered(error)) {
          Alert.alert('Couldn’t answer', messageOf(error))
          return
        }
        // Who won, and with what: the task's own record of the question.
        const winner = await client.reports.listForTask
          .query({ taskId: ask.taskId })
          .then((reports) => reports.asks.find((a) => a.id === ask.id)?.answer ?? null)
          .catch(() => null)
        onAlreadyAnswered(row, winner)
      })
      .then(() => {
        setSending(null)
        reload()
      })
  }

  const takeBack = (): void => {
    client.reports.add
      .mutate({ taskId: ask.taskId, report: { type: 'forward', ref: ask.id } })
      .catch((error: unknown) => Alert.alert('Couldn’t take it back', messageOf(error)))
      .then(reload)
  }

  const crumb = [ask.taskTitle || 'A task', hubLabel, `waiting ${waitedFor(ask.createdAt, now)}`]
    .filter(Boolean)
    .join(' · ')
  const busy = sending !== null

  return (
    <View style={styles.card} testID="ask-card">
      <Text style={styles.crumb} numberOfLines={2}>
        {crumb}
      </Text>
      {holder ? (
        <View style={styles.holder} testID="ask-holder">
          <Text style={styles.holderText}>
            With <Text style={styles.holderName}>{holder}</Text>. It answers here, or passes it back
            to you.
          </Text>
          {ask.handedTo ? (
            <Pressable onPress={takeBack} accessibilityRole="button" style={styles.inlineAction}>
              <Text style={styles.link}>Take back</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Text style={styles.question} accessibilityRole="header">
        {ask.question}
      </Text>
      {ask.context ? <Text style={styles.context}>{ask.context}</Text> : null}
      {ask.artifacts.length > 0 ? (
        <View style={styles.chips}>
          {ask.artifacts.map((a) => (
            <Text key={a} style={styles.chip} numberOfLines={1}>
              {a}
            </Text>
          ))}
        </View>
      ) : null}
      {fromHook ? (
        <View style={styles.hook}>
          <Text style={styles.context}>Asked in the agent’s own session: answer it there.</Text>
          <Pressable
            onPress={() => onOpenTask(row)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.option, pressed && styles.pressed]}
          >
            <Text style={styles.optionTitle}>Open the task</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.answers}>
          {ask.options.map((option, i) => (
            <Pressable
              key={option.title}
              testID={`ask-option-${i}`}
              onPress={() => answer(option.title)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={
                option.description ? `${option.title}. ${option.description}` : option.title
              }
              accessibilityState={{ disabled: busy }}
              style={({ pressed }) => [
                styles.option,
                pressed && styles.pressed,
                busy && sending !== option.title && styles.dimmed
              ]}
            >
              <View style={styles.optionText}>
                <Text style={styles.optionTitle}>{option.title}</Text>
                {option.description ? (
                  <Text style={styles.optionDescription}>{option.description}</Text>
                ) : null}
              </View>
              {sending === option.title ? <ActivityIndicator color={theme.foreground} /> : null}
            </Pressable>
          ))}
          <View style={styles.ownRow}>
            <TextInput
              testID="ask-own-answer"
              value={own}
              onChangeText={setOwn}
              editable={!busy}
              multiline
              placeholder={
                ask.options.length > 0
                  ? 'Or your own answer (type or dictate)…'
                  : 'Your answer (type or dictate)…'
              }
              placeholderTextColor={theme.mutedForeground}
              accessibilityLabel="Your answer"
              style={styles.input}
            />
            <Pressable
              testID="ask-send"
              onPress={() => answer(own.trim())}
              disabled={busy || own.trim() === ''}
              accessibilityRole="button"
              accessibilityLabel="Answer"
              accessibilityState={{ disabled: busy || own.trim() === '' }}
              style={[styles.send, (busy || own.trim() === '') && styles.dimmed]}
            >
              {busy && sending === own.trim() ? (
                <ActivityIndicator color={theme.primaryForeground} />
              ) : (
                <Text style={styles.sendText}>Answer</Text>
              )}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  )
}

/** A finger-sized answer: Apple's minimum is 44pt, these are bigger. */
const ANSWER_HEIGHT = 56

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    card: {
      gap: 12,
      padding: 18,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      backgroundColor: t.surface1
    },
    crumb: { fontSize: 13, color: t.mutedForeground },
    holder: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: t.muted
    },
    holderText: { flex: 1, fontSize: 13, color: t.mutedForeground },
    holderName: { fontWeight: '600', color: t.foreground },
    inlineAction: { minHeight: 44, justifyContent: 'center' },
    link: { fontSize: 14, color: t.primary, fontWeight: '600' },
    question: { fontSize: 22, fontWeight: '700', color: t.foreground, lineHeight: 28 },
    context: { fontSize: 15, color: t.mutedForeground, lineHeight: 21 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: {
      fontSize: 12,
      color: t.mutedForeground,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      overflow: 'hidden'
    },
    hook: { gap: 10 },
    answers: { gap: 10 },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: ANSWER_HEIGHT,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.background
    },
    pressed: { opacity: 0.7 },
    dimmed: { opacity: 0.5 },
    optionText: { flex: 1, gap: 2 },
    optionTitle: { fontSize: 17, fontWeight: '600', color: t.foreground },
    optionDescription: { fontSize: 14, color: t.mutedForeground, lineHeight: 19 },
    ownRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    input: {
      flex: 1,
      minHeight: ANSWER_HEIGHT,
      maxHeight: 160,
      paddingHorizontal: 14,
      paddingTop: 16,
      paddingBottom: 16,
      fontSize: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: t.input,
      color: t.foreground,
      backgroundColor: t.background
    },
    send: {
      minHeight: ANSWER_HEIGHT,
      minWidth: 88,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 12,
      backgroundColor: t.primary
    },
    sendText: { fontSize: 16, fontWeight: '600', color: t.primaryForeground }
  })
