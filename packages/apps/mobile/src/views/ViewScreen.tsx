import { isUnread } from '@slayzone/task-contracts'
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native'
import { agentGroupTitle } from '../agents/hub-agents'
import { agentStateLabel } from '../agents/agent-status'
import { ScreenHeader } from '../artifacts/ScreenHeader'
import { agentDotOf } from '../board/card-model'
import type { HubFeed } from '../hub-board'
import { useHubFeeds } from '../hub-connections'
import { Loading } from '../Screen'
import { type ChromeColors, useTheme } from '../theme'
import { AgentDot, UnreadDiamond } from '../ui-kit/TaskGlyphs'
import { usePhoneViews } from './PhoneViewsProvider'
import { viewSubtitle } from './ViewsScreen'
import { openHubTasks, tasksForView, type ViewTask } from './view-tasks'

/** The list stays a readable width on an iPad. */
const MAX_CONTENT_WIDTH = 720

/**
 * `Website · Idle` (with several hubs, the hub too): the main agent's state, or "Waiting
 * for you" while an agent of the task is blocked on the user.
 */
function taskSubtitle(row: ViewTask, showHub: boolean): string {
  const state = row.blocked
    ? 'Waiting for you'
    : row.mainState
      ? agentStateLabel(row.mainState)
      : null
  return [row.project?.name ?? 'Unknown project', showHub ? row.hubLabel : null, state]
    .filter(Boolean)
    .join(' · ')
}

/** `rows` (already in group order, `openHubTasks`) under a header per agent group. */
function sectionsOf(rows: readonly ViewTask[]): Array<{ title: string; data: ViewTask[] }> {
  const sections: Array<{ group: string; title: string; data: ViewTask[] }> = []
  for (const row of rows) {
    const last = sections.at(-1)
    if (last?.group === row.group) last.data.push(row)
    else sections.push({ group: row.group, title: agentGroupTitle(row.group), data: [row] })
  }
  return sections
}

/** Every hub's board is in (or could not be read, and says so). */
const boardsSettled = (feeds: readonly HubFeed[]): boolean =>
  feeds.every((f) => f.board.data !== undefined || f.board.error !== null)

/**
 * One view on the phone: its open tasks (its projects, its "Show" filter; every
 * signed-in hub's) under a header per agent group, Needs you first — the same group the
 * board's 🔔 and the push notifications follow. Tap one: its task.
 */
export function ViewScreen({
  viewId,
  onBack,
  onOpenTask
}: {
  viewId: string
  onBack: () => void
  /** Open a task (its hub, its id). */
  onOpenTask: (hubLabel: string, taskId: string) => void
}) {
  const theme = useTheme()
  const styles = makeStyles(theme)
  const { feeds } = useHubFeeds()
  const { views } = usePhoneViews()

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

  const severalHubs = feeds.length > 1
  const rows = tasksForView(view, openHubTasks(feeds))
  const settled = boardsSettled(feeds)
  // A line per hub whose board could not be read (one unreachable hub never hides the
  // others' tasks), or is still loading while others are in.
  const notes = feeds.flatMap((f) => {
    const from = severalHubs ? ` of ${f.hub.label}` : ''
    if (f.board.data === undefined && f.board.error !== null)
      return [`Couldn’t load the tasks${from}. ${f.board.error}`]
    if (f.board.data === undefined && rows.length > 0) return [`Loading the tasks${from}…`]
    return []
  })

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={view.name}
        subtitle={viewSubtitle(view, feeds)}
        onBack={onBack}
        backLabel="Views"
      />
      <SectionList
        sections={sectionsOf(rows)}
        keyExtractor={(row) => row.key}
        contentContainerStyle={styles.content}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <Text style={styles.header} accessibilityRole="header">
            {section.title}
          </Text>
        )}
        ListEmptyComponent={
          !settled ? (
            <Loading />
          ) : (
            <View style={styles.clear}>
              <Text style={styles.empty}>
                {view.taskFilters.includes('needs') && view.taskFilters.length === 1
                  ? 'Nothing waiting on you.'
                  : 'No tasks here.'}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          notes.length > 0 ? (
            <View style={styles.notes}>
              {notes.map((line) => (
                <Text key={line} style={styles.note}>
                  {line}
                </Text>
              ))}
            </View>
          ) : undefined
        }
        renderItem={({ item }) => {
          const dot = agentDotOf(item.mainState)
          return (
            <Pressable
              testID={`view-task-${item.task.id}`}
              accessibilityRole="button"
              onPress={() => onOpenTask(item.hubLabel, item.task.id)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.dot}>{dot ? <AgentDot kind={dot} /> : null}</View>
              <View style={styles.text}>
                <View style={styles.titleRow}>
                  <Text style={styles.title} numberOfLines={1}>
                    {item.task.title}
                  </Text>
                  {isUnread(item.task) ? <UnreadDiamond /> : null}
                </View>
                <Text style={styles.sub} numberOfLines={1}>
                  {taskSubtitle(item, severalHubs)}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          )
        }}
      />
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.background },
    content: {
      width: '100%',
      maxWidth: MAX_CONTENT_WIDTH,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingBottom: 40,
      flexGrow: 1
    },
    header: {
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0.6,
      color: t.mutedForeground,
      textTransform: 'uppercase',
      paddingTop: 14,
      paddingBottom: 6
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 52,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border
    },
    pressed: { opacity: 0.7 },
    dot: { width: 12, alignItems: 'center' },
    text: { flex: 1 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    title: { flexShrink: 1, fontSize: 15, color: t.foreground },
    sub: { fontSize: 12, color: t.mutedForeground, marginTop: 2 },
    chevron: { fontSize: 20, color: t.mutedForeground },
    clear: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 80 },
    empty: { fontSize: 14, color: t.mutedForeground, textAlign: 'center', padding: 24 },
    notes: { gap: 4, paddingTop: 12 },
    note: { fontSize: 12, color: t.mutedForeground }
  })
