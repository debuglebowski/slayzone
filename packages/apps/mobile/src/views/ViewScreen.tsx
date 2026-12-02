import { HubScope } from '@slayzone/transport/client'
import { type ReactNode, useEffect, useState } from 'react'
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from 'react-native'
import { ScreenHeader } from '../artifacts/ScreenHeader'
import { useHubFeeds } from '../hub-connections'
import { Loading } from '../Screen'
import { type ChromeColors, useTheme } from '../theme'
import { Pill } from '../ui-kit/Chrome'
import { AskCard, type WinningAnswer } from './AskCard'
import { usePhoneViews, useAnsweredAsks } from './PhoneViewsProvider'
import { viewSubtitle } from './ViewsScreen'
import {
  asksForView,
  cardQueue,
  type HubAsks,
  type HubPeopleNames,
  mergeAsks,
  type ViewAsk,
  waitedFor,
  whoAnswered
} from './view-asks'

/** The cards stay a readable width on an iPad. */
const MAX_CONTENT_WIDTH = 640

/** What became of the last card: answered here, or someone was first. */
type Outcome =
  | { kind: 'answered'; question: string; text: string; delivered: boolean }
  | { kind: 'taken'; question: string; who: string | null; text: string | null }

function outcomeText(outcome: Outcome): string {
  if (outcome.kind === 'answered') {
    return outcome.delivered
      ? `Answered “${outcome.text}”. Sent to the agent.`
      : `Answered “${outcome.text}”. The agent gets it when it checks.`
  }
  if (outcome.who === null || outcome.text === null) return 'Someone answered this one first.'
  return `${outcome.who} answered first: “${outcome.text}”`
}

/**
 * One view on the phone — "one card, big answers, reply by voice": the view's open
 * questions (its project, its "Show" filter; every signed-in hub's) one card at a time,
 * the agent that has waited longest first. Answer it (an option, or your own words,
 * typed or dictated), or Skip it to the back of the pile for now; the next card comes
 * up. Answering writes the hub's record — the desktop's card updates too — and when
 * someone else answered first, the card says who and with what.
 *
 * Answered: the view's answered questions, newest first, each with who answered
 * (You, a teammate's name on a shared hub, an agent) — history, read-only.
 */
export function ViewScreen({
  viewId,
  onBack,
  onOpenTask
}: {
  viewId: string
  onBack: () => void
  /** Open a question's task (its hub, its id). */
  onOpenTask: (hubLabel: string, taskId: string) => void
}) {
  const theme = useTheme()
  const styles = makeStyles(theme)
  const { feeds } = useHubFeeds()
  const { views, hubs } = usePhoneViews()
  const [segment, setSegment] = useState<'open' | 'answered'>('open')
  const [skipped, setSkipped] = useState<string[]>([])
  /** Answered from this screen: gone at once, before the hub's list reloads. */
  const [settled, setSettled] = useState<string[]>([])
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const now = useClock()
  useAnsweredAsks(segment === 'answered')

  const view = views.list?.find((v) => v.id === viewId)
  if (!view) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="View" onBack={onBack} backLabel="Views" />
        {views.list ? (
          <Text style={styles.empty}>This view is gone. It was deleted on another device.</Text>
        ) : views.error !== null ? (
          <Text style={styles.empty}>Couldn’t load your views. {views.error}</Text>
        ) : (
          <Loading />
        )}
      </View>
    )
  }

  const severalHubs = hubs.length > 1
  const peopleOf = (hubId: string): HubPeopleNames | null =>
    hubs.find((h) => h.hub.id === hubId)?.people ?? null
  const open = asksForView(view, mergeAsks(hubs, 'open'), feeds).filter(
    (row) => !settled.includes(row.key)
  )
  const queue = cardQueue(open, skipped)
  const current = queue[0] ?? null
  const next = queue[1] ?? null
  const answered = asksForView(view, mergeAsks(hubs, 'answered'), feeds, 'answered')
  const state = segment === 'open' ? 'open' : 'answered'
  // Nothing from any hub yet: a spinner. Else what is in, and a note per hub still
  // loading or failing (one unreachable hub never hides the others' questions).
  const nothingYet = hubs.every((h) => h[state].asks === undefined && h[state].error === null)
  const notes = <HubNotes hubs={hubs} state={state} severalHubs={severalHubs} quiet={nothingYet} />

  const settle = (row: ViewAsk, result: Outcome): void => {
    setSettled((keys) => [...keys, row.key])
    setSkipped((keys) => keys.filter((k) => k !== row.key))
    setOutcome(result)
  }
  const onAnswered = (row: ViewAsk, text: string, delivered: boolean): void =>
    settle(row, { kind: 'answered', question: row.ask.question, text, delivered })
  const onAlreadyAnswered = (row: ViewAsk, winner: WinningAnswer | null): void =>
    settle(row, {
      kind: 'taken',
      question: row.ask.question,
      who: winner ? whoAnswered(winner.author, peopleOf(row.hubId)) : null,
      text: winner?.text ?? null
    })
  const skip = (row: ViewAsk): void => {
    setOutcome(null)
    setSkipped((keys) => [...keys.filter((k) => k !== row.key), row.key])
  }
  const openTask = (row: ViewAsk): void => onOpenTask(row.hubLabel, row.ask.taskId)

  let body: ReactNode
  if (segment === 'open') {
    body = current ? (
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {outcome ? <OutcomeBanner outcome={outcome} onClose={() => setOutcome(null)} /> : null}
        <HubScope key={current.key} hubId={current.hubId}>
          <AskCard
            row={current}
            hubLabel={severalHubs ? current.hubLabel : null}
            now={now}
            onAnswered={onAnswered}
            onAlreadyAnswered={onAlreadyAnswered}
            onOpenTask={openTask}
          />
        </HubScope>
        <View style={styles.deal}>
          {queue.length > 1 ? (
            <Pressable
              testID="ask-skip"
              onPress={() => skip(current)}
              accessibilityRole="button"
              style={styles.action}
            >
              <Text style={styles.link}>Skip</Text>
            </Pressable>
          ) : null}
          <Text style={styles.position}>
            {queue.length > 1 ? `1 of ${queue.length}` : 'The last one'}
          </Text>
          <Pressable
            onPress={() => openTask(current)}
            accessibilityRole="button"
            style={styles.action}
          >
            <Text style={styles.link}>Open task</Text>
          </Pressable>
        </View>
        {next ? (
          <Text style={styles.peek} numberOfLines={2}>
            Next: {next.ask.question}
          </Text>
        ) : null}
        {notes}
      </ScrollView>
    ) : (
      <View style={styles.content}>
        {outcome ? <OutcomeBanner outcome={outcome} onClose={() => setOutcome(null)} /> : null}
        {nothingYet ? (
          <Loading />
        ) : (
          <View style={styles.clear}>
            <Text style={styles.clearGlyph}>☕</Text>
            <Text style={styles.empty}>Nothing waiting on you.</Text>
          </View>
        )}
        {notes}
      </View>
    )
  } else {
    body = (
      <FlatList
        data={answered}
        keyExtractor={(row) => row.key}
        contentContainerStyle={styles.content}
        ListEmptyComponent={
          nothingYet ? <Loading /> : <Text style={styles.empty}>Nothing answered yet.</Text>
        }
        ListFooterComponent={notes}
        renderItem={({ item }) => {
          const answer = item.ask.answer
          return (
            <Pressable
              testID={`answered-${item.ask.id}`}
              onPress={() => openTask(item)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.history, pressed && styles.pressed]}
            >
              <Text style={styles.historyQuestion}>{item.ask.question}</Text>
              {answer ? (
                <Text style={styles.historyAnswer}>
                  <Text style={styles.who}>
                    {whoAnswered(answer.author, peopleOf(item.hubId))}:{' '}
                  </Text>
                  {answer.text}
                </Text>
              ) : null}
              <Text style={styles.historyMeta} numberOfLines={1}>
                {[
                  item.ask.taskTitle || 'A task',
                  severalHubs ? item.hubLabel : null,
                  answer ? `${waitedFor(answer.createdAt, now)} ago` : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </Pressable>
          )
        }}
      />
    )
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <ScreenHeader
        title={view.name}
        subtitle={viewSubtitle(view, feeds)}
        onBack={onBack}
        backLabel="Views"
      />
      <View style={styles.segments}>
        <Pill
          label={open.length > 0 ? `Open ${open.length}` : 'Open'}
          active={segment === 'open'}
          onPress={() => setSegment('open')}
          accessibilityRole="tab"
          testID="view-open"
        />
        <Pill
          label="Answered"
          active={segment === 'answered'}
          onPress={() => setSegment('answered')}
          accessibilityRole="tab"
          testID="view-answered"
        />
      </View>
      {body}
    </KeyboardAvoidingView>
  )
}

/** A line per hub whose questions are still loading (unless `quiet`) or could not be read. */
function HubNotes({
  hubs,
  state,
  severalHubs,
  quiet
}: {
  hubs: readonly HubAsks[]
  state: 'open' | 'answered'
  severalHubs: boolean
  quiet: boolean
}) {
  const styles = makeStyles(useTheme())
  const lines = hubs.flatMap((h) => {
    const load = h[state]
    const from = severalHubs ? ` of ${h.hub.label}` : ''
    if (load.error !== null) return [`Couldn’t load the questions${from}. ${load.error}`]
    if (load.asks === undefined && !quiet) return [`Loading the questions${from}…`]
    return []
  })
  if (lines.length === 0) return null
  return (
    <View style={styles.notes}>
      {lines.map((line) => (
        <Text key={line} style={styles.note}>
          {line}
        </Text>
      ))}
    </View>
  )
}

/** The clock "waiting 12m" reads, ticking each half minute. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

function OutcomeBanner({ outcome, onClose }: { outcome: Outcome; onClose: () => void }) {
  const styles = makeStyles(useTheme())
  return (
    <View style={styles.banner} testID="ask-outcome" accessibilityLiveRegion="polite">
      <Text style={styles.bannerText}>{outcomeText(outcome)}</Text>
      <Pressable
        onPress={onClose}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
      >
        <Text style={styles.bannerClose}>×</Text>
      </Pressable>
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.background },
    segments: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
    content: {
      width: '100%',
      maxWidth: MAX_CONTENT_WIDTH,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingBottom: 40,
      gap: 12,
      flexGrow: 1
    },
    deal: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 4
    },
    action: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
    link: { fontSize: 15, color: t.primary, fontWeight: '600' },
    position: { fontSize: 13, color: t.mutedForeground },
    peek: { fontSize: 13, color: t.mutedForeground, paddingHorizontal: 4 },
    clear: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: 80 },
    clearGlyph: { fontSize: 32 },
    empty: { fontSize: 14, color: t.mutedForeground, textAlign: 'center', padding: 24 },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: t.muted
    },
    bannerText: { flex: 1, fontSize: 14, color: t.foreground },
    bannerClose: { fontSize: 20, color: t.mutedForeground },
    history: {
      gap: 4,
      padding: 14,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      backgroundColor: t.surface1
    },
    pressed: { opacity: 0.7 },
    historyQuestion: { fontSize: 15, fontWeight: '600', color: t.foreground },
    historyAnswer: { fontSize: 14, color: t.foreground },
    who: { color: t.mutedForeground },
    historyMeta: { fontSize: 12, color: t.mutedForeground },
    notes: { gap: 4, paddingHorizontal: 4 },
    note: { fontSize: 12, color: t.mutedForeground }
  })
