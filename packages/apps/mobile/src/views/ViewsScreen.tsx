import type { ReactNode } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import type { HubFeed } from '../hub-board'
import { useHubFeeds } from '../hub-connections'
import { Loading } from '../Screen'
import { type ChromeColors, useTheme } from '../theme'
import { CountBadge } from '../ui-kit/Chrome'
import { type PhoneView, VIEW_ICON_GLYPHS, VIEW_SHOW_LABELS, viewsOnPhone } from './phone-views'
import { usePhoneViews } from './PhoneViewsProvider'
import { mergeAsks, viewCount } from './view-asks'

/** The list stays a readable width on an iPad. */
const MAX_CONTENT_WIDTH = 720

/** The project a view is scoped to, by name, from whichever hub's board has it. */
export function scopeName(scope: string | null, feeds: readonly HubFeed[]): string | null {
  if (scope === null) return null
  for (const feed of feeds) {
    const project = feed.board.data?.projects.find((p) => p?.id === scope)
    if (project) return project.name
  }
  return 'One project'
}

/** What a view shows, in a line: its project and its "Show" filter. */
export function viewSubtitle(view: PhoneView, feeds: readonly HubFeed[]): string {
  const parts = [scopeName(view.scope, feeds) ?? 'All projects']
  if (view.show !== 'all') parts.push(VIEW_SHOW_LABELS[view.show])
  return parts.join(' · ')
}

/**
 * The Views tab: the user's views marked "On the phone" (a view's settings on desktop),
 * in desktop's order, each with its open questions' count (unless its badge is off).
 * Tap one: its questions, one card at a time.
 *
 * Until the views are in: a spinner; when they can't be read: why, and Retry. With
 * several hubs signed in it says which hub the views are from (the first one signed in
 * to); a hub whose questions can't be read says so under the list.
 */
export function ViewsScreen({ onOpen }: { onOpen: (viewId: string) => void }) {
  const theme = useTheme()
  const styles = makeStyles(theme)
  const { feeds, retry } = useHubFeeds()
  const { viewsHub, views, hubs } = usePhoneViews()
  const shown = views.list ? viewsOnPhone(views.list) : []
  const open = mergeAsks(hubs, 'open')
  const failed = hubs.filter((h) => h.open.error !== null)

  let body: ReactNode
  if (!views.list && views.error !== null) {
    body = (
      <View style={styles.message}>
        <Text style={styles.messageText}>Couldn’t load your views. {views.error}</Text>
        {viewsHub ? (
          <Pressable
            onPress={() => retry(viewsHub.id)}
            accessibilityRole="button"
            style={styles.action}
          >
            <Text style={styles.link}>Retry</Text>
          </Pressable>
        ) : null}
      </View>
    )
  } else if (!views.list) {
    body = <Loading />
  } else if (shown.length === 0) {
    body = (
      <View style={styles.message}>
        <Text style={styles.messageTitle}>No views on this phone</Text>
        <Text style={styles.messageText}>
          On the desktop, open a view’s settings and set On the phone to Show.
        </Text>
      </View>
    )
  } else {
    body = (
      <FlatList
        data={shown}
        keyExtractor={(view) => view.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const count = viewCount(item, open, feeds)
          const subtitle = viewSubtitle(item, feeds)
          return (
            <Pressable
              testID={`view-${item.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${item.name}, ${subtitle}${count ? `, ${count} open` : ''}`}
              onPress={() => onOpen(item.id)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Text style={styles.glyph} maxFontSizeMultiplier={1.3}>
                {VIEW_ICON_GLYPHS[item.icon]}
              </Text>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {subtitle}
                </Text>
              </View>
              {count ? <CountBadge count={count} /> : null}
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          )
        }}
        ListFooterComponent={
          failed.length > 0 ? (
            <View style={styles.footer}>
              {failed.map((h) => (
                <Text key={h.hub.id} style={styles.problem}>
                  Couldn’t load the questions of {h.hub.label}. {h.open.error}
                </Text>
              ))}
            </View>
          ) : undefined
        }
      />
    )
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.headerTitle} accessibilityRole="header">
          Views
        </Text>
        {viewsHub && hubs.length > 1 ? (
          <Text style={styles.headerMeta}>From {viewsHub.label}</Text>
        ) : null}
      </View>
      {body}
    </View>
  )
}

const makeStyles = (t: ChromeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.background },
    header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 },
    headerTitle: { fontSize: 24, fontWeight: '700', color: t.foreground },
    headerMeta: { fontSize: 12, color: t.mutedForeground, marginTop: 2 },
    list: {
      width: '100%',
      maxWidth: MAX_CONTENT_WIDTH,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingBottom: 40,
      gap: 8
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 60,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      backgroundColor: t.surface1
    },
    pressed: { opacity: 0.7 },
    glyph: { fontSize: 20, width: 28, textAlign: 'center', color: t.foreground },
    rowText: { flex: 1 },
    rowTitle: { fontSize: 16, fontWeight: '600', color: t.foreground },
    rowMeta: { fontSize: 12, color: t.mutedForeground, marginTop: 2 },
    chevron: { fontSize: 20, color: t.mutedForeground },
    message: { padding: 24, gap: 8, alignItems: 'center' },
    messageTitle: { fontSize: 16, fontWeight: '600', color: t.foreground, textAlign: 'center' },
    messageText: { fontSize: 14, color: t.mutedForeground, textAlign: 'center' },
    action: { minHeight: 44, justifyContent: 'center' },
    link: { fontSize: 15, color: t.primary, fontWeight: '600' },
    footer: { paddingTop: 8, gap: 4 },
    problem: { fontSize: 12, color: t.mutedForeground }
  })
