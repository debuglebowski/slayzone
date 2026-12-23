/**
 * How a chat shows a turn's work, as plain data shared by every chat UI (desktop's
 * `ActivityTurn` / `AssistantAnswer`, the phone's turn blocks): which rows a turn
 * folds into its "Activities" (`activityView`), and which of those the user's display
 * settings show (`activityTurnDisplay`). The UIs only render what this decides.
 */
import type { ChatHistoryDisplay } from '@slayzone/terminal-contracts'
import type { TimelineItem } from './chat-timeline'
import { stableAnchorKey } from './chat-presentation'
import { turnChangeSources, unifiedChangeRows, workspaceChangesShows } from './chat-turn-changes'
import { artifactRefsOf, type ArtifactCreatedRef } from './turn-artifacts'

export type ActivityItem = Extract<TimelineItem, { kind: 'text' | 'thinking' | 'tool' | 'stderr' }>
export type SubAgentItem = Extract<TimelineItem, { kind: 'sub-agent' }>
export type TurnTriggerItem = Extract<TimelineItem, { kind: 'turn-trigger' }>
/** An artifact the turn created, and the call that created it. */
export interface TurnArtifact extends ArtifactCreatedRef {
  toolUseId: string
}

export interface ActivityTurn {
  /**
   * The turn's own key, the same whichever row hosts it: the host moves (the user's
   * message while the turn runs, its answer once it ends), and what the user opened
   * must not close with that. Absent: nothing in the turn identifies it.
   */
  key?: string
  /**
   * The same for its Activities (`items`). Absent when they belong to their row
   * (`messagesOutsideActivities`: one stretch of work per row).
   */
  itemsKey?: string
  items: ActivityItem[]
  /** The artifacts the turn's calls created, in order, each once: shown under the turn. */
  artifacts: TurnArtifact[]
  /** The turn's sub-agents: their own rows beside the Activities, never inside them. */
  subAgents: SubAgentItem[]
  files: Array<Extract<TimelineItem, { kind: 'files-changed' | 'workspace-changes' }>>
  /** What opened an agent-started turn (background work ended): the turn's header, no row of its own. */
  trigger?: TurnTriggerItem
  final: Extract<TimelineItem, { kind: 'text' }> | null
  result?: Extract<TimelineItem, { kind: 'result' }>
  userMessageId?: string
  /**
   * The message sent into this turn while it ran ("Send now"): the agent read it
   * here and the turn goes on after it, so this part has no answer of its own.
   */
  continuedBy?: Extract<TimelineItem, { kind: 'user-text' }>
  active: boolean
  /** When no other visible row exists, the host itself is an activity item. */
  hostIsActivity: boolean
}

export interface ActivityViewOptions {
  /**
   * The turn's assistant messages are rows of their own, in order, not activities:
   * only the work between them (tools, thinking, diagnostics) folds, each stretch
   * into its own Activities under the row before it (`messagesOutsideActivities`).
   */
  messagesOutsideActivities?: boolean
}

/** Group each loaded part of a turn without associating items across history gaps. */
export function activityView(
  rows: readonly TimelineItem[],
  inFlight: boolean,
  /** The agent's cwd: whether a capture shows a card depends on it (`workspaceChangesShows`). */
  cwd?: string,
  { messagesOutsideActivities = false }: ActivityViewOptions = {}
): {
  rows: TimelineItem[]
  turns: Map<TimelineItem, ActivityTurn>
  hosts: Map<TimelineItem, TimelineItem>
} {
  const sources = turnChangeSources(rows)
  rows = unifiedChangeRows(rows)
  // Captures may finish after the result, even after the next user message.
  // Attach by message identity; a gap ends the association window.
  const attached = new Map<TimelineItem, TimelineItem[]>()
  const consumed = new Set<TimelineItem>()
  let users = new Map<string, TimelineItem>()
  for (const item of rows) {
    if (item.kind === 'history-gap' || item.kind === 'conversation-branch') users = new Map()
    if (item.kind === 'user-text' && item.id) users.set(item.id, item)
    if (item.kind === 'workspace-changes') {
      const user = users.get(item.messageId)
      if (user) {
        attached.set(user, [...(attached.get(user) ?? []), item])
        consumed.add(item)
      }
    }
  }
  const output: TimelineItem[] = []
  const turns = new Map<TimelineItem, ActivityTurn>()
  const hosts = new Map<TimelineItem, TimelineItem>()
  let segment: TimelineItem[] = []
  let completed = false
  /**
   * `messagesOutsideActivities`: the segment's messages stay rows, and every visible
   * row hosts the work after it, up to the next visible row (work before any visible
   * row: its first activity hosts it). The turn's own parts (files, sub-agents,
   * artifacts, result, running state, its trigger) go to the host the grouped view
   * would give them; the other stretches are turns of their own work only.
   */
  const flushParts = (
    turn: {
      key: string | undefined
      entries: ActivityItem[]
      final: Extract<TimelineItem, { kind: 'text' }> | null
      result: Extract<TimelineItem, { kind: 'result' }> | undefined
      userMessageId: string | undefined
      files: ActivityTurn['files']
      allFiles: ActivityTurn['files']
      subAgents: SubAgentItem[]
      artifacts: TurnArtifact[]
      trigger: TurnTriggerItem | undefined
      empty: TimelineItem[]
    },
    active: boolean,
    continuedBy?: Extract<TimelineItem, { kind: 'user-text' }>
  ): void => {
    const { final, result, userMessageId, files, allFiles, subAgents, artifacts, trigger } = turn
    const work = turn.entries.filter((item) => item.kind !== 'text')
    const hidden = new Set<TimelineItem>([...work, ...allFiles, ...subAgents, ...turn.empty])
    if (final && result) hidden.add(result)
    if (trigger) hidden.add(trigger)
    const parts: Array<{ host: TimelineItem; items: ActivityItem[]; hostIsActivity: boolean }> = []
    const kept: TimelineItem[] = []
    const workSet = new Set<TimelineItem>(work)
    for (const item of segment) {
      if (!hidden.has(item)) {
        parts.push({ host: item, items: [], hostIsActivity: false })
        kept.push(item)
      } else if (workSet.has(item)) {
        const part = parts[parts.length - 1]
        if (part) part.items.push(item as ActivityItem)
        else {
          parts.push({ host: item, items: [item as ActivityItem], hostIsActivity: true })
          kept.push(item)
        }
      }
    }
    const shown = parts.filter((part) => !part.hostIsActivity)
    const host = final ?? shown[shown.length - 1]?.host ?? work[0] ?? subAgents[0] ?? files[0]
    const main = parts.find((part) => part.host === host)
    const hasTurn =
      !!host &&
      (work.length > 0 ||
        subAgents.length > 0 ||
        files.length > 0 ||
        active ||
        !!final ||
        host.kind === 'interrupted')
    for (const part of parts) {
      if (part === main || !part.items.length) continue
      turns.set(part.host, {
        items: part.items,
        artifacts: [],
        subAgents: [],
        files: [],
        final: null,
        userMessageId,
        active: false,
        hostIsActivity: part.hostIsActivity
      })
      for (const item of part.items) hosts.set(item, part.host)
    }
    if (host && hasTurn) {
      // Not yet a row (sub-agents / files only): the host shows as its activity.
      if (!main) kept.push(host)
      turns.set(host, {
        ...(turn.key ? { key: turn.key } : {}),
        items: main?.items ?? [],
        artifacts,
        subAgents,
        files,
        final,
        result,
        userMessageId,
        ...(continuedBy ? { continuedBy } : {}),
        active,
        hostIsActivity: main ? main.hostIsActivity : true
      })
      for (const item of main?.items ?? []) hosts.set(item, host)
      for (const item of allFiles) hosts.set(item, host)
      for (const item of subAgents) hosts.set(item, host)
      if (final && result) hosts.set(result, host)
    }
    if (trigger) {
      // A header only above what renders after it: an activity host's block, or an
      // answer (drawn under its header). Else it stays the row it is.
      const first = turns.get(kept[0])
      if (first && (first.hostIsActivity || first.final || kept[0].kind === 'interrupted')) {
        first.trigger = trigger
        hosts.set(trigger, kept[0])
      } else kept.unshift(trigger)
    }
    output.push(...kept)
  }
  const flush = (
    active: boolean,
    historyComplete = true,
    continuedBy?: Extract<TimelineItem, { kind: 'user-text' }>
  ): void => {
    if (!segment.length) return
    // A text / thinking block with no text shows nothing (Claude's hidden
    // thinking is one): no activity, no row. One still streaming counts.
    const empty = segment.filter(
      (item) =>
        (item.kind === 'text' || item.kind === 'thinking') &&
        !item.text &&
        item.stream !== 'open' &&
        !item.textDetail
    )
    const activity = segment.filter(
      (item): item is ActivityItem =>
        !empty.includes(item) &&
        (item.kind === 'text' ||
          item.kind === 'thinking' ||
          item.kind === 'stderr' ||
          (item.kind === 'tool' &&
            item.invocation.name !== 'ExitPlanMode' &&
            item.invocation.name !== 'AskUserQuestion'))
    )
    // Process diagnostics can arrive after the reply; they don't make it progress text.
    const last = activity.findLast((item) => item.kind !== 'stderr')
    const result = segment.find((item) => item.kind === 'result')
    const user = segment.find((item) => item.kind === 'user-text')
    // Session-file imports have answered user messages, but no live result events.
    // Never infer completion through a page boundary or an explicit interruption.
    const importedAnswer =
      historyComplete &&
      !active &&
      user?.delivery === 'answered' &&
      !segment.some((item) => item.kind === 'interrupted' || item.kind === 'turn-error')
    // A completed text block may still be progress. Only turn completion confirms
    // an answer; pauses, interruptions and history gaps must not promote it.
    const final =
      (result ? !result.isError : importedAnswer) && last?.kind === 'text' && last.stream !== 'open'
        ? last
        : null
    const entries = final ? activity.filter((item) => item !== final) : activity
    const allFiles = segment.filter(
      (item): item is Extract<TimelineItem, { kind: 'files-changed' | 'workspace-changes' }> =>
        item.kind === 'files-changed' || item.kind === 'workspace-changes'
    )
    // A capture that shows no card is no content: no turn block, no footer for it.
    const files = allFiles.filter(
      (item) =>
        item.kind !== 'workspace-changes' || workspaceChangesShows(item, sources.get(item), cwd)
    )
    const subAgents = segment.filter((item): item is SubAgentItem => item.kind === 'sub-agent')
    const artifacts: TurnArtifact[] = []
    for (const item of segment) {
      if (item.kind !== 'tool') continue
      for (const ref of artifactRefsOf(item.invocation)) {
        if (!artifacts.some((known) => known.ref === ref.ref))
          artifacts.push({ ...ref, toolUseId: item.invocation.id })
      }
    }
    const trigger = segment.find((item): item is TurnTriggerItem => item.kind === 'turn-trigger')
    // With no message to name the turn: its first block, even one that ended up empty
    // (hidden thinking), so the key stays the same from the turn's start to its end.
    const first = segment.find(
      (item) =>
        item.kind === 'text' ||
        item.kind === 'thinking' ||
        item.kind === 'tool' ||
        item.kind === 'sub-agent'
    )
    const anchor =
      (user && stableAnchorKey(user)) ??
      (trigger ? `trigger:${trigger.timestamp}` : first && stableAnchorKey(first))
    const key = anchor ? `turn:${anchor}` : undefined
    if (messagesOutsideActivities) {
      flushParts(
        {
          key,
          entries,
          final,
          result,
          userMessageId: user?.id,
          files,
          allFiles,
          subAgents,
          artifacts,
          trigger,
          empty
        },
        active,
        continuedBy
      )
      segment = []
      completed = false
      return
    }
    const hidden = new Set<TimelineItem>([...entries, ...allFiles, ...subAgents, ...empty])
    if (final && result) hidden.add(result)
    let kept = segment.filter((item) => !hidden.has(item))
    // A turn carries its trigger as a header; it never anchors the turn itself.
    const rest = kept.filter((item) => item !== trigger)
    // Preserve a row as an anchor for assistant-initiated turns with no final reply.
    const host = final ?? rest[rest.length - 1] ?? entries[0] ?? subAgents[0] ?? files[0]
    if (
      host &&
      (entries.length ||
        subAgents.length ||
        files.length ||
        active ||
        final ||
        host.kind === 'interrupted')
    ) {
      const hostIsActivity = hidden.has(host)
      kept = rest
      if (hostIsActivity) kept.push(host)
      turns.set(host, {
        ...(key ? { key, itemsKey: key } : {}),
        items: entries,
        artifacts,
        subAgents,
        files,
        final,
        result,
        userMessageId: user?.id,
        ...(continuedBy ? { continuedBy } : {}),
        active,
        hostIsActivity,
        trigger
      })
      if (trigger) hosts.set(trigger, host)
      for (const item of entries) hosts.set(item, host)
      for (const item of allFiles) hosts.set(item, host)
      for (const item of subAgents) hosts.set(item, host)
      if (final && result) hosts.set(result, host)
    }
    output.push(...kept)
    segment = []
    completed = false
  }
  for (const item of rows) {
    if (consumed.has(item)) continue
    // CLI process diagnostics and workspace captures are published after turn
    // completion. A capture with no user message to attach to (an agent-started
    // turn's) belongs to the turn that just ended: alone it is an empty turn
    // block, and the next turn would claim it. Keep them with that turn,
    // stopping at any new content or history boundary.
    if (completed && item.kind !== 'stderr' && item.kind !== 'workspace-changes') flush(false)
    if (item.kind === 'history-gap' || item.kind === 'conversation-branch') {
      flush(false, false)
      output.push(item)
    } else if (item.kind === 'user-text') {
      flush(false, true, item.joinsTurn ? item : undefined)
      segment.push(item, ...(attached.get(item) ?? []))
    } else {
      segment.push(item)
      if (item.kind === 'result' || item.kind === 'interrupted') completed = true
    }
  }
  flush(inFlight && !completed)
  return { rows: output, turns, hosts }
}

/** The user's chat display settings for a turn's activity (desktop: Chat display options). */
export interface ChatActivitySettings {
  /** The "Activities" summary of a turn shows (else only its preview, files, sub-agents). */
  showActivities: boolean
  /** A running turn previews its latest activity. */
  previewLatestActivity: boolean
  /** Intermediate assistant messages are activities shown. */
  showActivityMessages: boolean
  showThinking: boolean
  showActivityTools: boolean
  /**
   * A turn's assistant messages are rows of their own, never activities: only the
   * work between them folds (`ActivityViewOptions.messagesOutsideActivities`).
   */
  messagesOutsideActivities: boolean
}

export const DEFAULT_CHAT_ACTIVITY_SETTINGS: ChatActivitySettings = {
  showActivities: true,
  previewLatestActivity: true,
  showActivityMessages: true,
  showThinking: true,
  showActivityTools: true,
  messagesOutsideActivities: false
}

/** Whether the settings show this activity (process diagnostics always show). */
export function activityShown(item: ActivityItem, settings: ChatActivitySettings): boolean {
  switch (item.kind) {
    case 'stderr':
      return true
    case 'text':
      return settings.showActivityMessages
    case 'thinking':
      return settings.showThinking
    case 'tool':
      return settings.showActivityTools
  }
}

export interface ActivityTurnDisplay {
  /** The activities the summary lists (all of them while `forced`). */
  items: ActivityItem[]
  /** The "Activities" summary shows (the settings, or something inside asked to be seen). */
  showSummary: boolean
  /** The running turn's latest shown activity, previewed under it. */
  latest: ActivityItem | undefined
  /** Nothing of the turn's work shows: no block. */
  empty: boolean
}

/**
 * What a turn's activity block shows. `expanded`: the summary is open (its preview
 * then is the list itself). `forced`: something inside was asked for (a file's tool
 * card, a search hit), so every activity shows whatever the settings say.
 */
export function activityTurnDisplay(
  turn: Pick<ActivityTurn, 'items' | 'files' | 'subAgents' | 'active'>,
  settings: ChatActivitySettings,
  { expanded = false, forced = false }: { expanded?: boolean; forced?: boolean } = {}
): ActivityTurnDisplay {
  const shown = turn.items.filter((item) => activityShown(item, settings))
  const items = forced ? turn.items : shown
  // A summary with nothing to list ("0 items") is noise: it shows only over what it lists.
  const showSummary = (settings.showActivities || forced) && items.length > 0
  const latest =
    turn.active && settings.previewLatestActivity && !(showSummary && expanded)
      ? shown[shown.length - 1]
      : undefined
  const empty = !showSummary && !latest && !turn.files.length && !turn.subAgents.length
  return { items, showSummary, latest, empty }
}

/**
 * What a client may ask the computer to leave out of history pages it never shows
 * (`ChatHistoryDisplay`): the payload is cut to what these settings display.
 */
export function chatHistoryDisplayFor(settings: ChatActivitySettings): ChatHistoryDisplay {
  // Messages outside the Activities all show: the computer's `hideActivities` /
  // `hideActivityMessages` would leave out the text of every message but the last.
  const messagesShown = settings.messagesOutsideActivities
  return {
    ...(!settings.showThinking ? { hideThinking: true as const } : {}),
    ...(!settings.showActivities && !messagesShown ? { hideActivities: true as const } : {}),
    ...(!settings.showActivityMessages && !messagesShown
      ? { hideActivityMessages: true as const }
      : {}),
    ...(!settings.showActivityTools ? { hideActivityTools: true as const } : {})
  }
}
