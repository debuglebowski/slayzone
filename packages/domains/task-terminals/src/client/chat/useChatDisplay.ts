import { useCallback, useEffect, useMemo, useRef, useState, type Key } from 'react'
import { toast, safeClipboardWriteText, useStableCallback } from '@slayzone/ui'
import type { ChatTextDetailReader } from '@slayzone/terminal/chat-tool-details'
import type { ChatScrollAnchor, ChatToolSearchResult } from '@slayzone/terminal-contracts'
import {
  selectFoldedIndexes,
  type ChatPaging,
  type TimelineItem,
  type TimelinePageSummary,
  type TimelineRows
} from '@slayzone/terminal/client'
import type { HistoryGap } from './HistoryGapRow'
import { historySummary } from './history-summary'
import type { RevealTimelineItem } from './timeline-reveal'
import { useChatSearch } from './useChatSearch'
import { itemKeyOf } from './timeline-item-key'
import { isRenderable, stableAnchorKey } from '@slayzone/terminal/chat-presentation'
import { useVirtualTimeline } from './useVirtualTimeline'
import type { TimelineFollow } from './virtual-timeline'
import type { FollowBottomApi } from './useFollowBottom'
import { activityView } from '@slayzone/terminal/chat-activity'
import { unifiedChangeRows } from '@slayzone/terminal/chat-turn-changes'

export interface UseChatDisplayOpts {
  /** The rows (`undefined`: not loaded here — not shown). */
  timeline: Readonly<TimelineRows>
  finalOnly: boolean
  showLastMessageTools: boolean
  groupToolCalls?: boolean
  groupActivity?: boolean
  /** Grouped: a turn's messages stay rows, only the work between them folds (`activityView`). */
  messagesOutsideActivities?: boolean
  inFlight?: boolean
  errorsOnly?: boolean
  showThinking?: boolean
  searchThinking?: boolean
  readTextDetail?: ChatTextDetailReader
  /** The timeline's follow-bottom lock (`useFollowBottom`). */
  follow: TimelineFollow & Pick<FollowBottomApi, 'restoreAnchor' | 'takeView' | 'onViewTaken'>
  /** Paged history (`useChatSession`): page summaries, and loading pages. */
  paging?: ChatPaging | null
  loadPages?: (pages: readonly number[]) => void
  /** Pages that may hold a search query (loaded, so the search sees their rows). */
  searchPages?: (query: string, caseSensitive?: boolean) => Promise<number[] | ChatToolSearchResult>
  /** The whole history's summary (`historySummary`), when the caller has it already. */
  summary?: TimelinePageSummary
  /** Drop pages' rows from memory (paged history: what is far from the view). */
  unloadPages?: (pages: readonly number[]) => void
  /** The agent's cwd: which turn captures show a card (`activityView`). */
  cwd?: string
}

/**
 * Rows of a paged history kept loaded besides the tail, at most — counted in
 * rows, so the budget is the same for 256-row pages and 8-row windowed ones.
 */
const MAX_LOADED_ROWS = 24 * 256

/** Typing settles this long before a search asks the hub for pages. */
const SEARCH_PAGES_DELAY_MS = 150
/** Copying the whole conversation gives up once the history opened again this often. */
const COPY_ALL_MAX_ASKS = 5

/** Pages a row run `from`..`to` touches. */
function pagesOf(from: number, to: number, pageRows: number): number[] {
  const out: number[] = []
  for (let p = Math.floor(from / pageRows); p * pageRows < to; p++) out.push(p)
  return out
}

/**
 * Every `conversation-branch` item of the conversation: the loaded ones, and
 * from the summaries those of pages not loaded (folds hide rows by index).
 */
export function knownBranches(
  timeline: Readonly<TimelineRows>,
  paging: ChatPaging | null | undefined
): Array<Extract<TimelineItem, { kind: 'conversation-branch' }>> {
  const out: Array<Extract<TimelineItem, { kind: 'conversation-branch' }>> = []
  const seen = new Set<number>()
  timeline.forEach((it, i) => {
    if (it?.kind !== 'conversation-branch') return
    out.push(it)
    seen.add(i)
  })
  for (const summary of paging?.summaries ?? []) {
    for (const b of summary.branches) {
      if (!seen.has(b.row) && timeline[b.row] === undefined) out.push(b.item)
    }
  }
  return out
}

/**
 * A hook row whose block its tool card shows (`foldedInto`) is not shown on
 * its own — when that card is shown. Where it is not (the final-only view, a
 * sub-agent's call), the row still explains the block.
 */
function withoutFoldedHooks(items: TimelineItem[]): TimelineItem[] {
  if (!items.some((it) => it.kind === 'hook' && it.foldedInto !== undefined)) return items
  const shown = new Set(items.flatMap((it) => (it.kind === 'tool' ? [it.invocation.id] : [])))
  return items.filter(
    (it) => !(it.kind === 'hook' && it.foldedInto !== undefined && shown.has(it.foldedInto))
  )
}

/** A gap unless every row of it is folded away (those never show). */
function visibleGap(gap: HistoryGap, folded: ReadonlySet<number>): boolean {
  for (let i = gap.from; i < gap.to; i++) if (!folded.has(i)) return true
  return false
}

/**
 * Owns the chat timeline's *display* concerns — everything that turns the raw
 * `timeline` into what the user actually sees:
 *
 *   - `displayedTimeline`: filtered view. When `finalOnly` is on, keeps user
 *     msgs + result + the last assistant text per turn (dropping thinking/tools/
 *     intermediate noise); `showLastMessageTools` preserves tools after the last
 *     user message. Always drops non-renderable items + sub-agent children
 *     (`parentToolUseId` set) so the virtualizer count matches visible DOM.
 *   - search: delegates to `useChatSearch(displayedTimeline)` (every row is
 *     searched, mounted or not), and reveals the active match.
 *   - the virtualizer (`virtual`, plan 4.1): the whole history is one scrollable
 *     list, only rows in view are mounted; reveal by key / anchor.
 *   - `itemKey`: stable per-item keys so streaming text re-renders the same node.
 *   - copy helpers for the context menu.
 */
export function useChatDisplay({
  timeline,
  finalOnly,
  showLastMessageTools,
  groupToolCalls = false,
  groupActivity = false,
  messagesOutsideActivities = false,
  inFlight = false,
  errorsOnly = false,
  showThinking,
  searchThinking = true,
  readTextDetail,
  follow,
  paging,
  loadPages,
  searchPages,
  summary: givenSummary,
  unloadPages,
  cwd
}: UseChatDisplayOpts) {
  // When `finalOnly` is on, keep user msgs + result + the last assistant
  // text per turn. Drop thinking/tools/intermediate text/noise.
  // Always filter non-renderable items so virtualizer count matches visible DOM.
  // Also drop items with `parentToolUseId` set — those are sub-agent children,
  // rendered nested inside their parent SubAgentRow, not at the chat root.
  // When `showLastMessageTools` is on, tools after the last user message are
  // preserved so the user sees what the agent is doing right now.
  // Folds: what a rewind / fork / switch left the conversation without stays in
  // the timeline, hidden behind its `conversation-branch` divider until opened.
  const [openBranches, setOpenBranches] = useState<ReadonlySet<string>>(() => new Set())
  const folded = useMemo(
    () => selectFoldedIndexes(knownBranches(timeline, paging), openBranches),
    [timeline, openBranches, paging]
  )

  // Rows not loaded here (paged history) show as one placeholder per run of
  // them, about as tall as the rows they stand for.
  const gapAt = useCallback(
    (from: number): HistoryGap => {
      let to = from
      while (to < timeline.length && timeline[to] === undefined) to++
      let rows = 0
      if (paging) {
        for (const p of pagesOf(from, to, paging.pageRows)) {
          const overlap =
            Math.min(to, (p + 1) * paging.pageRows) - Math.max(from, p * paging.pageRows)
          rows += ((paging.summaries[p]?.rootRows ?? paging.pageRows) * overlap) / paging.pageRows
        }
      } else {
        rows = to - from
      }
      return { kind: 'history-gap', from, to, rows, timestamp: 0 }
    },
    [timeline, paging]
  )
  const toggleBranch = useStableCallback((id: string): void => {
    setOpenBranches((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  })
  const branches = useMemo(
    () => ({ isOpen: (id: string) => openBranches.has(id), toggle: toggleBranch }),
    [openBranches, toggleBranch]
  )

  const baseTimeline = useMemo<TimelineItem[]>(() => {
    const isRoot = (item: TimelineItem): boolean => item.parentToolUseId == null
    if (!finalOnly) {
      const out: TimelineItem[] = []
      for (let i = 0; i < timeline.length; i++) {
        const item = timeline[i]
        if (item === undefined) {
          const gap = gapAt(i)
          if (visibleGap(gap, folded)) out.push(gap)
          i = gap.to - 1
          continue
        }
        if (item.kind === 'thinking' && showThinking === false) continue
        if (
          groupToolCalls &&
          item.kind === 'tool' &&
          item.invocation.name !== 'ExitPlanMode' &&
          item.invocation.name !== 'AskUserQuestion'
        )
          continue
        if (!folded.has(i) && isRoot(item) && isRenderable(item)) out.push(item)
      }
      // A grouped tool may be collapsed or hidden, so keep its hook warning visible.
      return groupActivity ? out : withoutFoldedHooks(out)
    }
    let lastUserIdx = -1
    if (showLastMessageTools) {
      for (let i = timeline.length - 1; i >= 0; i--) {
        const it = timeline[i]
        if (it && isRoot(it) && it.kind === 'user-text') {
          lastUserIdx = i
          break
        }
      }
    }
    const out: TimelineItem[] = []
    let pendingFinal: TimelineItem | null = null
    const flushPending = (): void => {
      if (pendingFinal) {
        out.push(pendingFinal)
        pendingFinal = null
      }
    }
    for (let i = 0; i < timeline.length; i++) {
      const item = timeline[i]
      if (item === undefined) {
        const gap = gapAt(i)
        if (visibleGap(gap, folded)) {
          flushPending()
          out.push(gap)
        }
        i = gap.to - 1
        continue
      }
      if (!isRoot(item) || folded.has(i)) continue
      if (item.kind === 'thinking' && showThinking === false) continue
      if (
        groupToolCalls &&
        item.kind === 'tool' &&
        item.invocation.name !== 'ExitPlanMode' &&
        item.invocation.name !== 'AskUserQuestion' &&
        !(errorsOnly && item.invocation.status === 'error')
      )
        continue
      if (item.kind === 'user-text') {
        flushPending()
        out.push(item)
      } else if (item.kind === 'text' && item.role === 'assistant') {
        pendingFinal = item
      } else if (item.kind === 'codex-plan') {
        flushPending()
        out.push(item)
      } else if (
        item.kind === 'tool' &&
        (item.invocation.name === 'ExitPlanMode' || item.invocation.name === 'AskUserQuestion')
      ) {
        flushPending()
        out.push(item)
      } else if (item.kind === 'tool' && errorsOnly && item.invocation.status === 'error') {
        flushPending()
        out.push(item)
      } else if (item.kind === 'tool' && showLastMessageTools && i > lastUserIdx) {
        flushPending()
        out.push(item)
      } else if (item.kind === 'sub-agent' && showLastMessageTools && i > lastUserIdx) {
        flushPending()
        out.push(item)
      } else if (
        item.kind === 'thinking' &&
        (showThinking === true || (showLastMessageTools && i > lastUserIdx))
      ) {
        flushPending()
        out.push(item)
      } else if (item.kind === 'result') {
        flushPending()
        out.push(item)
      } else if (
        item.kind === 'interrupted' ||
        item.kind === 'conversation-branch' ||
        item.kind === 'compaction' ||
        item.kind === 'command-output' ||
        // What the turn changed is part of its outcome.
        item.kind === 'files-changed' ||
        item.kind === 'workspace-changes' ||
        // Failures and notices stay visible in every view.
        item.kind === 'notice' ||
        item.kind === 'agent-problem' ||
        item.kind === 'turn-error' ||
        // A hook that blocked / failed something explains what happened; context it added doesn't.
        (item.kind === 'hook' && item.effect !== 'context')
      ) {
        flushPending()
        out.push(item)
      }
    }
    flushPending()
    return unifiedChangeRows(withoutFoldedHooks(out.filter(isRenderable)))
  }, [
    timeline,
    finalOnly,
    showLastMessageTools,
    groupToolCalls,
    groupActivity,
    errorsOnly,
    showThinking,
    folded,
    gapAt
  ])

  // Searching shows matching rows in their original positions, including activity.
  const searchTimeline = useMemo(
    () => (searchThinking ? baseTimeline : baseTimeline.filter((item) => item.kind !== 'thinking')),
    [baseTimeline, searchThinking]
  )
  const search = useChatSearch(searchTimeline)
  const activity = useMemo(
    () =>
      groupActivity && !search.query
        ? activityView(baseTimeline, inFlight, cwd, { messagesOutsideActivities })
        : null,
    [baseTimeline, groupActivity, messagesOutsideActivities, inFlight, search.query, cwd]
  )
  const displayedTimeline = activity?.rows ?? (search.query ? searchTimeline : baseTimeline)

  // Each displayed row's index in the timeline: keys stay the same when rows
  // load above them (a key by display position would shift).
  const rowOf = useMemo(() => {
    const out = new Map<TimelineItem, number>()
    timeline.forEach((it, i) => {
      if (it) out.set(it, i)
    })
    return out
  }, [timeline])

  // A placeholder is in view at `row`: load that page and its neighbours in it.
  // Rows a component needs (a sub-agent's children): their pages load.
  const loadRows = useStableCallback((rows: readonly number[]): void => {
    if (!paging || !loadPages) return
    loadPages([...new Set(rows.map((r) => Math.floor(r / paging.pageRows)))])
  })
  const onGapVisible = useStableCallback((gap: HistoryGap, row: number): void => {
    // `HistoryGapRow` only calls this with the placeholder in (or near) the
    // view — at the end too: a windowed open's tail is a few rows, often
    // shorter than the view, so the rows above it load there, followed or not.
    if (!paging || !loadPages) return
    const at = Math.floor(row / paging.pageRows)
    const inGap = new Set(pagesOf(gap.from, gap.to, paging.pageRows))
    loadPages([at, at - 1, at + 1].filter((p) => inGap.has(p)))
  })
  const history = useMemo(() => ({ onGapVisible, loadRows }), [onGapVisible, loadRows])

  // Pages a feature holds (search hits while searching, copy-all, the files
  // panel): never dropped while held.
  const [pins, setPins] = useState<ReadonlyMap<string, readonly number[]>>(() => new Map())
  const pinPages = useStableCallback((reason: string, pages: readonly number[] | null): void => {
    setPins((prev) => {
      if (pages === null && !prev.has(reason)) return prev
      const next = new Map(prev)
      if (pages === null) next.delete(reason)
      else next.set(reason, pages)
      return next
    })
  })
  // Paged history: the pages that may hold the query load, so the search
  // counts and reaches matches in the whole history, not just what is loaded.
  const { query: searchQuery, caseSensitive, setToolMatches } = search
  useEffect(() => {
    if (!paging || !loadPages || !searchPages || !searchQuery) return
    let stale = false
    const timer = setTimeout(() => {
      void searchPages(searchQuery, paging.toolPreviews ? caseSensitive : undefined).then(
        (result) => {
          if (stale) return
          const pages = Array.isArray(result) ? result : result.pages
          setToolMatches(
            Array.isArray(result)
              ? null
              : {
                  query: searchQuery,
                  caseSensitive,
                  ids: new Set(result.toolUseIds),
                  ...(result.textMatches
                    ? {
                        textMatches: {
                          epoch: result.textMatches.epoch,
                          rows: new Set(result.textMatches.rows)
                        }
                      }
                    : {})
                }
          )
          pinPages('search', pages)
          loadPages(pages)
        }
      )
    }, SEARCH_PAGES_DELAY_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [searchQuery, caseSensitive, paging, loadPages, searchPages, pinPages, setToolMatches])
  useEffect(() => {
    if (!searchQuery) pinPages('search', null)
  }, [searchQuery, pinPages])
  const virtual = useVirtualTimeline(follow)

  // A saved scroll anchor's row (restoring a position): scroll to it, mounted
  // or not; `restoreAnchor` then puts the exact offset back once it renders. Not
  // loaded (paged history): its page (`row`) loads, then it is revealed.
  // (A ref: set by the handler, read + cleared when rows come in.)
  const pendingAnchorRef = useRef<string | null>(null)
  const revealAnchor = useStableCallback((anchorKey: string, row?: number): void => {
    const target = baseTimeline.find((it) => stableAnchorKey(it) === anchorKey)
    const host = target && activity?.hosts.get(target)
    const at = displayedTimeline.findIndex((it) =>
      host ? it === host : stableAnchorKey(it) === anchorKey
    )
    if (at >= 0) {
      virtual.revealIndex(at, { align: 'start' })
      return
    }
    if (row === undefined || !paging || !loadPages) return
    pendingAnchorRef.current = anchorKey
    loadPages([Math.floor(row / paging.pageRows)])
  })
  useEffect(() => {
    const pending = pendingAnchorRef.current
    if (pending === null) return
    const target = baseTimeline.find((it) => stableAnchorKey(it) === pending)
    const host = target && activity?.hosts.get(target)
    const at = displayedTimeline.findIndex((it) =>
      host ? it === host : stableAnchorKey(it) === pending
    )
    if (at < 0) return
    pendingAnchorRef.current = null
    virtual.revealIndex(at, { align: 'start' })
  }, [displayedTimeline, baseTimeline, activity, virtual])
  const restoreAnchor = useStableCallback((anchor: ChatScrollAnchor): boolean => {
    const restored = follow.restoreAnchor(anchor)
    // The exact position is set: the reveal that brought the row in stops re-aiming.
    if (restored && !anchor.atBottom) virtual.cancelReveal()
    return restored
  })

  // Stable per-item keys so streaming text updates re-render the same DOM node.
  // A streamed row keeps its key when its saved block finalizes it (plan 3.2):
  // `text|thinking:<messageId>:<n>` (n-th block of the message — two text blocks
  // of one message no longer share a key), `tool:<id>`.
  const itemKey = useCallback(
    (item: TimelineItem, index: number): Key => itemKeyOf(item, rowOf.get(item) ?? index),
    [rowOf]
  )

  const { takeView, onViewTaken } = follow
  // Scroll to the active match — wherever it is in the history.
  useEffect(() => {
    if (search.activeItemIdx < 0) return
    takeView()
    virtual.revealIndex(search.activeItemIdx, { align: 'center' })
  }, [search.activeItemIdx, virtual, takeView])

  const copyController = useRef<AbortController | null>(null)
  useEffect(() => () => copyController.current?.abort(), [])
  const copyNow = useCallback(async () => {
    copyController.current?.abort()
    const controller = new AbortController()
    copyController.current = controller
    const loadedText = new Map<TimelineItem, string>()
    for (const item of baseTimeline) {
      if ((item.kind !== 'thinking' && item.kind !== 'text') || !item.textDetail) continue
      const value = readTextDetail
        ? await readTextDetail(item.textDetail, controller.signal).catch(() => null)
        : null
      if (value === null) {
        if (!controller.signal.aborted) toast.error('Could not load the whole conversation')
        return
      }
      loadedText.set(item, value)
    }
    if (controller.signal.aborted) return
    const text = baseTimeline
      .map((it) => {
        switch (it.kind) {
          case 'user-text': {
            const files = (it.attachments ?? []).map((a) => `[${a.kind}: ${a.name}]`)
            return [...files, it.text]
              .filter(Boolean)
              .map((l) => `> ${l}`)
              .join('\n')
          }
          case 'text':
            return loadedText.get(it) ?? it.text
          case 'codex-plan':
            return it.text
          case 'thinking':
            return `[thinking] ${loadedText.get(it) ?? it.text}`
          case 'result':
            return it.text ?? ''
          case 'tool':
            return `[tool: ${it.invocation.name}]`
          default:
            return ''
        }
      })
      .filter(Boolean)
      .join('\n\n')
    void safeClipboardWriteText(text)
    toast('Conversation copied')
  }, [baseTimeline, readTextDetail])
  // Paged history: the whole conversation loads first (held while it does).
  const hasUnloaded = useMemo(() => timeline.some((row) => row === undefined), [timeline])
  // The history as it was open when the pages were last asked for, and how often.
  const copyPendingRef = useRef<{ paging: typeof paging; asks: number } | null>(null)
  const askForWholeHistory = useStableCallback((): void => {
    if (!paging || !loadPages) return
    const all = Array.from({ length: paging.sealed }, (_, p) => p)
    pinPages('copy-all', all)
    loadPages(all)
  })
  const copyAllMessages = useStableCallback((): void => {
    if (!paging || !loadPages || !hasUnloaded) {
      void copyNow()
      return
    }
    copyPendingRef.current = { paging, asks: 1 }
    askForWholeHistory()
    toast('Loading the whole conversation to copy it…')
  })
  useEffect(() => {
    const pending = copyPendingRef.current
    if (!pending) return
    if (!hasUnloaded) {
      copyPendingRef.current = null
      pinPages('copy-all', null)
      void copyNow()
      return
    }
    if (pending.paging === paging) return
    // Opened again meanwhile (the connection switched, the pages expired): what was
    // loaded is gone with the old one.
    if (pending.asks >= COPY_ALL_MAX_ASKS) {
      copyPendingRef.current = null
      pinPages('copy-all', null)
      toast.error('Could not load the whole conversation')
      return
    }
    copyPendingRef.current = { paging, asks: pending.asks + 1 }
    askForWholeHistory()
  }, [hasUnloaded, paging, pinPages, copyNow, askForWholeHistory])

  const copyLastResponse = useCallback(async () => {
    const last = [...displayedTimeline]
      .reverse()
      .find((it) => it.kind === 'text' || it.kind === 'codex-plan')
    if (last && (last.kind === 'text' || last.kind === 'codex-plan')) {
      const text =
        last.kind === 'text' && last.textDetail
          ? await readTextDetail?.(last.textDetail, new AbortController().signal).catch(() => null)
          : last.text
      if (text == null) {
        toast.error('Could not load the last response')
        return
      }
      void safeClipboardWriteText(text)
      toast('Last response copied')
    } else {
      toast('No response to copy')
    }
  }, [displayedTimeline, readTextDetail])

  // (Stable per timeline: rows' `data-row`.)
  const rowOfItem = useCallback((item: TimelineItem) => rowOf.get(item), [rowOf])

  // The whole history's summary (rows here + the hub's for pages not loaded):
  // what the outline, rewind, files count and budget read.
  const ownSummary = useMemo(
    () => givenSummary ?? historySummary(timeline, paging),
    [givenSummary, timeline, paging]
  )
  const summary = ownSummary
  // What the conversation no longer holds — every fold, opened in the UI or not
  // (what edit / rewind / fork and the files count go by).
  const conversationFolded = useMemo(
    () => selectFoldedIndexes(summary.branches.map((branch) => branch.item)),
    [summary]
  )

  // Reveal a row by its key — not here (paged history): its page (`row`) loads,
  // then it is revealed.
  const pendingRevealRef = useRef<{
    key: Key
    align: 'start' | 'center'
    inner?: string
  } | null>(null)
  const revealItem = useStableCallback<Parameters<RevealTimelineItem>, void>((key, opts) => {
    takeView()
    const align = opts?.align ?? 'start'
    const inner = opts?.inner
    const target = baseTimeline.find((it, i) => itemKey(it, i) === key)
    const host = target && activity?.hosts.get(target)
    if (host) {
      const at = displayedTimeline.indexOf(host)
      if (at >= 0) virtual.revealIndex(at, { align, inner })
      return
    }
    if (displayedTimeline.some((it, i) => itemKey(it, i) === key)) {
      virtual.revealKey(key, { align, inner })
      return
    }
    if (opts?.row === undefined || !paging || !loadPages) return
    pendingRevealRef.current = { key, align, inner }
    loadPages([Math.floor(opts.row / paging.pageRows)])
  })
  // Memory holds what is near the view: past the budget, the loaded pages
  // farthest from it go (any the reducer or the view needs again load again).
  useEffect(() => {
    if (!paging || !unloadPages) return
    const loaded: number[] = []
    for (let p = 0; p < paging.sealed; p++) {
      if (timeline[p * paging.pageRows] !== undefined) loaded.push(p)
    }
    const maxPages = Math.ceil(MAX_LOADED_ROWS / paging.pageRows)
    if (loaded.length <= maxPages) return
    const held = new Set<number>()
    for (const pages of pins.values()) for (const p of pages) held.add(p)
    const top = displayedTimeline[Math.max(0, virtual.topIndex())]
    const topRow = top ? (rowOf.get(top) ?? (top.kind === 'history-gap' ? top.from : 0)) : 0
    const viewPage = Math.floor(topRow / paging.pageRows)
    const drop = loaded
      .filter((p) => !held.has(p))
      .sort((a, b) => Math.abs(b - viewPage) - Math.abs(a - viewPage))
      .slice(0, loaded.length - maxPages)
    if (drop.length > 0) unloadPages(drop)
  }, [timeline, paging, unloadPages, pins, displayedTimeline, rowOf, virtual])
  useEffect(() => {
    const pending = pendingRevealRef.current
    if (pending === null) return
    const target = baseTimeline.find((it, i) => itemKey(it, i) === pending.key)
    const host = target && activity?.hosts.get(target)
    if (host) {
      const at = displayedTimeline.indexOf(host)
      if (at >= 0) {
        pendingRevealRef.current = null
        virtual.revealIndex(at, { align: pending.align, inner: pending.inner })
      }
      return
    }
    if (!displayedTimeline.some((it, i) => itemKey(it, i) === pending.key)) return
    pendingRevealRef.current = null
    virtual.revealKey(pending.key, { align: pending.align, inner: pending.inner })
  }, [displayedTimeline, baseTimeline, activity, itemKey, virtual])

  // The view was sent elsewhere on purpose (the end, the top, another row): a saved
  // place or a reveal still on its way (its row loading) must not pull it back after.
  useEffect(
    () =>
      onViewTaken(() => {
        pendingAnchorRef.current = null
        pendingRevealRef.current = null
        virtual.cancelReveal()
      }),
    [onViewTaken, virtual]
  )

  return {
    displayedTimeline,
    activityTurns: activity?.turns,
    history,
    rowOf: rowOfItem,
    summary,
    folded,
    conversationFolded,
    revealItem,
    pinPages,
    virtual,
    revealAnchor,
    restoreAnchor,
    itemKey,
    search,
    copyAllMessages,
    copyLastResponse,
    branches
  }
}
